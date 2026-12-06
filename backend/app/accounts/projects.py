"""Owner-scoped engineering documents and reproducible study snapshots."""
from datetime import datetime
import json
from typing import Annotated, Literal
from uuid import UUID

from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel, ConfigDict, Field, StringConstraints, model_validator
from sqlalchemy import select

from app.cad_analysis import Calculation, calculate
from app.dxf.models import Sketch, StrictModel
from app.geometry_api import study
from app.geometry_study import GeometryStudyRequest
from app.solid_models import ModelRequest, SolidFeature
from app.tolerance import AnalysisRequest, analyze
from .database import Database
from .models import Project, ProjectStudy
from .security import CurrentUser, error, now, require_csrf

router = APIRouter(prefix='/api/v1/projects', tags=['Personal engineering projects'])
CSRF = [Depends(require_csrf)]
Title = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=120)]
PageSize = Annotated[int, Query(ge=1, le=100)]
PageOffset = Annotated[int, Query(ge=0)]
Kind = Literal['geometry', 'cad_stack', 'stack']


class ProjectData(StrictModel):
    drawing_name: Title = 'Untitled drawing'
    sketch: Sketch | None = None
    features: list[SolidFeature] = Field(default_factory=list, max_length=30)

    @model_validator(mode='after')
    def feature_history(self):
        if self.features:
            ModelRequest(sketch=self.sketch, features=self.features)
        return self


class CreateProject(StrictModel):
    name: Title
    description: str = Field(default='', max_length=2000)
    project_data: ProjectData = Field(default_factory=ProjectData)


class SaveProject(CreateProject):
    revision: int = Field(ge=1, strict=True)
    project_data: ProjectData


class ProjectSummary(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: UUID
    name: str
    description: str
    revision: int
    created_at: datetime
    updated_at: datetime


class SavedProject(ProjectSummary):
    project_data: ProjectData


class StartStudy(StrictModel):
    name: Title
    project_revision: int = Field(ge=1, strict=True)


class GeometryStudy(StartStudy):
    kind: Literal['geometry']
    input: GeometryStudyRequest


class CadStackStudy(StartStudy):
    kind: Literal['cad_stack']
    input: Calculation


class StackStudy(StartStudy):
    kind: Literal['stack']
    input: AnalysisRequest


StudyRequest = Annotated[GeometryStudy | CadStackStudy | StackStudy, Field(discriminator='kind')]


class StudySummary(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: UUID
    project_revision: int
    name: str
    kind: Kind
    created_at: datetime


class SavedStudy(StudySummary):
    input: dict
    result: dict


def owned_project(db, user_id, project_id, *, lock=False):
    query = select(Project).where(Project.id == project_id, Project.owner_id == user_id)
    if lock:
        query = query.with_for_update().execution_options(populate_existing=True)
    project = db.scalar(query)
    if project is None:
        raise error(404, 'project_not_found', 'Project not found.')
    return project


def require_revision(project, revision):
    if project.revision != revision:
        raise error(409, 'project_revision_conflict', 'This project has changed. Reload the saved version before updating it.')


def bounded_document(data):
    try:
        encoded = json.dumps(data, allow_nan=False, separators=(',', ':'), ensure_ascii=False).encode()
    except (ValueError, UnicodeError):
        raise error(422, 'invalid_document', 'The project contains invalid values.') from None
    if len(encoded) > 5 * 1024 * 1024:
        raise error(413, 'project_too_large', 'Project documents must be under 5 MiB.')
    return data


@router.get('', response_model=list[ProjectSummary])
def list_projects(db: Database, current: CurrentUser, limit: PageSize = 50, offset: PageOffset = 0):
    return db.scalars(select(Project).where(Project.owner_id == current.user.id)
                      .order_by(Project.updated_at.desc(), Project.id).offset(offset).limit(limit)).all()


@router.post('', response_model=SavedProject, status_code=201, dependencies=CSRF)
def create_project(body: CreateProject, db: Database, current: CurrentUser):
    instant = now()
    data = bounded_document(body.project_data.model_dump(mode='json'))
    project = Project(owner_id=current.user.id, name=body.name, description=body.description,
                      created_at=instant, updated_at=instant, project_data=data)
    db.add(project)
    db.commit()
    return project


@router.get('/{project_id}', response_model=SavedProject)
def read_project(project_id: UUID, db: Database, current: CurrentUser):
    return owned_project(db, current.user.id, project_id)


@router.put('/{project_id}', response_model=SavedProject, dependencies=CSRF)
def save_project(project_id: UUID, body: SaveProject, db: Database, current: CurrentUser):
    project = owned_project(db, current.user.id, project_id, lock=True)
    require_revision(project, body.revision)
    data = bounded_document(body.project_data.model_dump(mode='json'))
    if (project.project_data, project.name, project.description) != (data, body.name, body.description):
        project.name, project.description, project.project_data = body.name, body.description, data
        project.revision += 1
        project.updated_at = now()
    db.commit()
    return project


@router.delete('/{project_id}', status_code=204, dependencies=CSRF)
def delete_project(project_id: UUID, db: Database, current: CurrentUser):
    db.delete(owned_project(db, current.user.id, project_id, lock=True))
    db.commit()


@router.get('/{project_id}/studies', response_model=list[StudySummary])
def list_studies(project_id: UUID, db: Database, current: CurrentUser,
                 limit: PageSize = 50, offset: PageOffset = 0):
    owned_project(db, current.user.id, project_id)
    return db.scalars(select(ProjectStudy).where(ProjectStudy.project_id == project_id)
                      .order_by(ProjectStudy.created_at.desc(), ProjectStudy.id).offset(offset).limit(limit)).all()


@router.get('/{project_id}/studies/{study_id}', response_model=SavedStudy)
def read_study(project_id: UUID, study_id: UUID, db: Database, current: CurrentUser):
    result = db.scalar(select(ProjectStudy).join(Project, Project.id == ProjectStudy.project_id).where(
        Project.id == project_id, Project.owner_id == current.user.id, ProjectStudy.id == study_id,
    ))
    if result is None:
        raise error(404, 'study_not_found', 'Study not found.')
    return result


@router.post('/{project_id}/studies', response_model=SavedStudy, status_code=201, dependencies=CSRF)
def create_study(project_id: UUID, body: StudyRequest, db: Database, current: CurrentUser):
    user_id = current.user.id
    project = owned_project(db, user_id, project_id)
    require_revision(project, body.project_revision)
    source = bounded_document(body.input.model_dump(mode='json'))
    if body.kind != 'stack' and source.get('sketch') != project.project_data.get('sketch'):
        raise error(409, 'drawing_changed', 'Save this drawing to the project before saving its study.')
    db.commit()
    if body.kind == 'geometry':
        result = study(body.input).model_dump(mode='json')
    elif body.kind == 'cad_stack':
        result = calculate(body.input)
    else:
        result = analyze(body.input).model_dump(mode='json')
    project = owned_project(db, user_id, project_id, lock=True)
    require_revision(project, body.project_revision)
    saved = ProjectStudy(project_id=project.id, project_revision=project.revision, kind=body.kind,
                         name=body.name, input=source, result=bounded_document(result), created_at=now())
    db.add(saved)
    db.commit()
    return saved
