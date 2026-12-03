"""Versioned sketch inspection and measurement endpoints."""
from fastapi import APIRouter, HTTPException

from app.constraints import ConstraintResult, SolveRequest, solve_constraints
from app.dxf.models import Sketch
from app.geometry_study import GeometryStudyRequest, GeometryStudyResult, study_geometry
from app.measurements import GeometryError, Inspection, Measurement, MeasurementGeometry, MeasurementRequest, inspect_geometry

router = APIRouter(prefix='/api/v1/geometry', tags=['Sketch geometry'])
constraints_router = APIRouter(prefix='/api/v1/sketches', tags=['Sketch constraints'])


def geometry_http_error(exc: GeometryError):
    return HTTPException(422, detail={'code': exc.code, 'message': str(exc)})


@router.post('/inspect', response_model=Inspection)
def inspect(sketch: Sketch):
    return inspect_geometry(sketch)


@router.post('/measure', response_model=Measurement)
def measure(request: MeasurementRequest):
    try:
        return MeasurementGeometry(request.sketch, request.recipe).measure()
    except GeometryError as exc:
        raise geometry_http_error(exc) from exc


@router.post('/study', response_model=GeometryStudyResult)
def study(request: GeometryStudyRequest):
    try:
        return study_geometry(request)
    except GeometryError as exc:
        raise geometry_http_error(exc) from exc


@constraints_router.post('/solve', response_model=ConstraintResult)
def solve(request: SolveRequest):
    try:
        return solve_constraints(request)
    except GeometryError as exc:
        raise geometry_http_error(exc) from exc
