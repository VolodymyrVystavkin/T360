"""Persistable GD&T links with explicit structural validation results."""
from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field

from app.dxf.models import ANNOTATION_LAYER, GdtRecord, Sketch, StrictModel, validate_gdt

router = APIRouter(prefix='/api/v1/annotations', tags=['Engineering annotations'])


class AnnotationRequest(StrictModel):
    sketch: Sketch
    gdt: list[GdtRecord] = Field(max_length=1000)


class AnnotationReport(BaseModel):
    drawing_id: str
    revision: int
    layer: str
    annotations: list[GdtRecord]
    checks: list[str]
    unsupported_checks: list[str]


@router.post('/validate', response_model=AnnotationReport)
def review(request: AnnotationRequest):
    sketch = request.sketch
    existing_ids = {record.id for record in [*sketch.entities, *sketch.annotations, *sketch.constraints]}
    proposed_ids = {item.id for item in request.gdt}
    try:
        if existing_ids & proposed_ids or len(proposed_ids) != len(request.gdt):
            raise ValueError('Engineering annotation IDs must be unique in the sketch')
        if not sketch.units and any(item.kind == 'feature_control' for item in request.gdt):
            raise ValueError('Assign drawing units before adding feature control frames')
        validate_gdt(request.gdt, sketch.entities, sketch.annotations)
    except ValueError as exc:
        raise HTTPException(422, detail={'code': 'annotation_validation', 'message': str(exc)}) from exc
    return AnnotationReport(
        drawing_id=sketch.drawing_id, revision=sketch.revision, layer=ANNOTATION_LAYER, annotations=request.gdt,
        checks=['Entity and dimension links', 'Datum labels and ordered frame links', 'Supported record combinations'],
        unsupported_checks=[
            'Datum simulation and material boundaries', 'Bonus tolerance and envelope evaluation',
            'Surface and profile conformance', 'DXF and STEP semantic PMI exchange',
        ],
    )
