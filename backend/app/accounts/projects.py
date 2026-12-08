"""Owner-scoped engineering documents and reproducible study snapshots."""
from datetime import datetime
import json
from typing import Annotated, Literal
from uuid import NAMESPACE_URL, UUID, uuid5

from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel, ConfigDict, Field, StringConstraints, ValidationError, model_validator
from sqlalchemy import select

from app.cad_analysis import Calculation, calculate
from app.dxf.models import StrictModel, UNITS, XYSketch
from app.geometry_api import study
from app.geometry_study import GeometryStudyRequest
from app.solid_models import (
    Identifier, MAX_PART_BYTES, MAX_PART_FEATURES, MAX_PART_SKETCHES, ModelRequest, OwnedFeature,
    PartSketch, SolidFeature, validate_owned_features, validate_part_sketches,
)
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


class LegacyProjectData(StrictModel):
    drawing_name: Title = 'Untitled drawing'
    sketch: XYSketch | None = None
    features: list[SolidFeature] = Field(default_factory=list, max_length=MAX_PART_FEATURES)

    @model_validator(mode='after')
    def feature_history(self):
        if self.features:
            ModelRequest(sketch=self.sketch, features=self.features)
        return self


class DocumentSketch(StrictModel):
    name: Title
    visible: bool = Field(strict=True)
    sketch: PartSketch


class ParameterMetadata(StrictModel):
    name: str
    value: float
    unit: str | None
    description: str | None = None


class CadDocument(StrictModel):
    schema_version: Literal[2]
    document_id: Identifier
    name: Title
    revision: int = Field(ge=1, strict=True)
    units: UNITS | None
    sketches: list[DocumentSketch] = Field(max_length=MAX_PART_SKETCHES)
    active_sketch_id: Identifier | None
    features: list[OwnedFeature] = Field(max_length=MAX_PART_FEATURES)
    parameters: dict[str, ParameterMetadata]

    @model_validator(mode='after')
    def references(self):
        ids = validate_part_sketches([entry.sketch for entry in self.sketches], self.units)
        if self.units is None and len(self.sketches) > 1:
            raise ValueError('Assign part units before adding another sketch')
        if (ids and self.active_sketch_id not in ids) or (not ids and self.active_sketch_id is not None):
            raise ValueError('The active sketch must belong to the part')
        validate_owned_features(self.features, ids)
        return self


class PartProjectData(StrictModel):
    schema_version: Literal[2, 3]
    document: CadDocument

    @model_validator(mode='after')
    def work_plane_version(self):
        if self.schema_version == 2 and any(entry.sketch.plane != 'XY' for entry in self.document.sketches):
            raise ValueError('XZ and YZ sketches require project payload version 3')
        return self


ProjectData = LegacyProjectData | PartProjectData


class CreateProject(StrictModel):
    name: Title
    description: str = Field(default='', max_length=2000)
    project_data: ProjectData = Field(default_factory=LegacyProjectData)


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


class DrawingSource(StrictModel):
    document_id: Identifier
    sketch_id: Identifier
    sketch_revision: int = Field(ge=1, strict=True)


class DrawingStudy(StartStudy):
    source: DrawingSource | None = None


class GeometryStudy(DrawingStudy):
    kind: Literal['geometry']
    input: GeometryStudyRequest


class CadStackStudy(DrawingStudy):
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
    if len(encoded) > MAX_PART_BYTES:
        raise error(413, 'project_too_large', 'Project documents must be under 5 MiB.')
    return data


def project_payload_conflict():
    return error(409, 'project_payload_version_conflict',
                 'Open this project in a T360 version that supports its saved format.')


def project_payload_version(data: ProjectData) -> int:
    return data.schema_version if isinstance(data, PartProjectData) else 1


def project_sketch_planes(data: ProjectData):
    if isinstance(data, PartProjectData):
        return {entry.sketch.drawing_id: entry.sketch.plane for entry in data.document.sketches}
    return {data.sketch.drawing_id: data.sketch.plane} if data.sketch is not None else {}


def stored_project_data(project):
    data = project.project_data
    if isinstance(data, dict) and 'schema_version' not in data:
        sketch = data.get('sketch')
        if isinstance(sketch, dict) and 'drawing_id' not in sketch:
            drawing_id = str(uuid5(NAMESPACE_URL, f't360:project:{project.id}:sketch'))
            data = {**data, 'sketch': {**sketch, 'drawing_id': drawing_id}}
    try:
        return (PartProjectData if isinstance(data, dict) and 'schema_version' in data
                else LegacyProjectData).model_validate(data)
    except ValidationError:
        raise error(422, 'invalid_document', 'This saved project could not be read. Its stored data is unchanged.') from None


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
def read_project(project_id: UUID, db: Database, current: CurrentUser, payload_version: Literal['1', '2', '3'] = '1'):
    project = owned_project(db, current.user.id, project_id)
    data = stored_project_data(project)
    if int(payload_version) < project_payload_version(data):
        raise project_payload_conflict()
    return SavedProject(**ProjectSummary.model_validate(project).model_dump(), project_data=data)


@router.put('/{project_id}', response_model=SavedProject, dependencies=CSRF)
def save_project(project_id: UUID, body: SaveProject, db: Database, current: CurrentUser):
    project = owned_project(db, current.user.id, project_id, lock=True)
    require_revision(project, body.revision)
    previous = stored_project_data(project)
    if project_payload_version(body.project_data) < project_payload_version(previous):
        raise project_payload_conflict()
    saved_planes = project_sketch_planes(previous)
    for sketch_id, plane in project_sketch_planes(body.project_data).items():
        if sketch_id in saved_planes and plane != saved_planes[sketch_id]:
            raise error(422, 'sketch_plane_changed', 'Create a new sketch to use a different work plane.')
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
    source = body.input.model_dump(mode='json')
    if body.kind != 'stack':
        data = stored_project_data(project)
        saved_sketch = None
        if isinstance(data, PartProjectData):
            ref = body.source
            if ref and ref.document_id == data.document.document_id:
                saved_sketch = next((entry.sketch for entry in data.document.sketches
                                     if entry.sketch.drawing_id == ref.sketch_id
                                     and entry.sketch.revision == ref.sketch_revision), None)
            if ref:
                source['source'] = ref.model_dump(mode='json')
        elif body.source is None:
            saved_sketch = data.sketch
        if saved_sketch is None or source.get('sketch') != saved_sketch.model_dump(mode='json'):
            raise error(409, 'drawing_changed', 'Save this exact source sketch to the project before saving its study.')
    source = bounded_document(source)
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
