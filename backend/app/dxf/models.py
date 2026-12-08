"""Native sketch validation; annotations are measurements, never constraints."""
import math
import uuid
from typing import Annotated, Literal
from pydantic import BaseModel, ConfigDict, Field, model_validator

from app.work_planes import WorkPlane

Coordinate = float
ANNOTATION_LAYER = 'ASME Y14.5'
UNITS = Literal['mm', 'cm', 'm', 'in', 'ft']
Point = tuple[float, float]
FeatureRole = Literal['hole', 'reference', 'boundary']

class PolylineSegment(BaseModel):
    model_config = ConfigDict(extra='forbid')
    type: Literal['line'] = 'line'
    start_index: int = Field(ge=0, strict=True)
    end_index: int = Field(ge=0, strict=True)

class Entity(BaseModel):
    model_config = ConfigDict(extra='forbid', allow_inf_nan=False)
    id: str = Field(min_length=1, max_length=100)
    type: Literal['line', 'circle', 'arc', 'polyline']
    layer: str = Field(default='0', min_length=1, max_length=100, pattern=r'^[\w .-]+$')
    source_handle: str | None = None
    source_type: str | None = Field(default=None, max_length=30)
    points: list[tuple[Coordinate, Coordinate]] = Field(min_length=1, max_length=10000)
    radius: float = Field(default=1, gt=0, le=1e9)
    start_angle: float = Field(default=0, ge=-360, le=360)
    end_angle: float = Field(default=90, ge=-360, le=360)
    closed: bool = False
    revision: int = Field(default=1, ge=1, strict=True)
    construction: bool = Field(default=False, strict=True)
    feature_role: FeatureRole | None = None
    segments: list[PolylineSegment] | None = Field(default=None, max_length=10000)

    @model_validator(mode='after')
    def geometry(self):
        if self.layer == ANNOTATION_LAYER:
            raise ValueError('ASME Y14.5 is reserved for annotations; use a geometry layer')
        expected = {'line': 2, 'circle': 1, 'arc': 1}
        if self.type in expected and len(self.points) != expected[self.type]:
            raise ValueError('Wrong point count')
        if self.type == 'polyline' and len(self.points) < 2:
            raise ValueError('Polyline needs two points')
        if self.feature_role == 'hole' and self.type != 'circle':
            raise ValueError('A confirmed hole requires a circle')
        if self.feature_role == 'boundary' and not (
            self.type == 'circle' or self.type == 'polyline' and self.closed
        ):
            raise ValueError('An explicit boundary requires a circle or a closed polyline')
        if self.type == 'polyline':
            expected_segments = [PolylineSegment(start_index=i, end_index=(i+1) % len(self.points))
                                 for i in range(len(self.points) - (0 if self.closed else 1))]
            if self.segments is not None and self.segments != expected_segments:
                raise ValueError('Polyline segments must match consecutive vertices and closure')
            self.segments = expected_segments
        elif self.segments is not None:
            raise ValueError('Segment records are only supported for polylines')
        if any(abs(value) > 1e9 for point in self.points for value in point):
            raise ValueError('Coordinates out of bounds')
        return self


class StrictModel(BaseModel):
    model_config = ConfigDict(extra='forbid', allow_inf_nan=False)


class AnnotationStyle(StrictModel):
    text_height: float = Field(default=3, gt=0, le=1e6)
    arrow_size: float = Field(default=2, gt=0, le=1e6)
    offset: float = Field(default=12, gt=0, le=1e6)
    color: str = Field(default='#f2cc7a', pattern=r'^#[0-9a-fA-F]{6}$')
    show_units: bool = False


class Placement(StrictModel):
    position: tuple[float, float] = (0, 0)
    manual: bool = False
    collision: bool = False

    @model_validator(mode='after')
    def finite_position(self):
        if any(abs(v) > 1e9 for v in self.position):
            raise ValueError('Annotation position out of bounds')
        return self


class Tolerance(StrictModel):
    plus: float = Field(ge=0, le=1e9)
    minus: float = Field(ge=0, le=1e9)


class Annotation(StrictModel):
    id: str = Field(min_length=1, max_length=100)
    type: Literal['horizontal', 'vertical', 'aligned', 'radius', 'diameter', 'angular']
    refs: list[str] = Field(min_length=1, max_length=4)
    layer: Literal['ASME Y14.5'] = ANNOTATION_LAYER
    measured_value: float = Field(ge=0, le=1e12)
    units: Literal['mm', 'cm', 'm', 'in', 'ft', 'deg'] | None = None
    precision: int = Field(default=2, ge=0, le=8, strict=True)
    style: AnnotationStyle = Field(default_factory=AnnotationStyle)
    placement: Placement = Field(default_factory=Placement)
    mode: Literal['automatic', 'manual'] = 'automatic'
    tolerance: Tolerance | None = None
    text_override: str | None = Field(default=None, max_length=200)
    revision: int = Field(default=1, ge=1, strict=True)
    updated_at: str = Field(default='', max_length=50)
    status: Literal['valid', 'orphan', 'invalid'] = 'valid'
    source_signature: str = Field(default='', max_length=100)


class ConstraintReference(StrictModel):
    entity_id: str = Field(min_length=1, max_length=100)
    vertex: int | None = Field(default=None, ge=0, strict=True)


class SketchConstraint(StrictModel):
    id: str = Field(min_length=1, max_length=100)
    kind: Literal['coincident', 'horizontal', 'vertical', 'parallel', 'perpendicular', 'tangent',
                  'concentric', 'equal_length', 'equal_radius', 'fixed', 'symmetric', 'collinear',
                  'distance', 'horizontal_distance', 'vertical_distance', 'radius', 'diameter', 'angle']
    refs: list[ConstraintReference] = Field(min_length=1, max_length=3)
    value: float | None = Field(default=None, ge=-2e9, le=2e9)
    anchor: list[float] | None = Field(default=None, min_length=1, max_length=24)
    label: str | None = Field(default=None, max_length=80)

    @model_validator(mode='after')
    def shape(self):
        dimensional = self.kind in ('distance', 'horizontal_distance', 'vertical_distance',
                                    'radius', 'diameter', 'angle')
        if dimensional != (self.value is not None):
            raise ValueError('Driving dimensional constraints require exactly one value')
        if self.kind in ('radius', 'diameter') and self.value <= 0:
            raise ValueError('A driving radius or diameter must be positive')
        if self.kind == 'distance' and self.value < 0:
            raise ValueError('Distance must be nonnegative')
        if self.kind == 'angle' and not 0 <= self.value <= 180:
            raise ValueError('Included angle must be between 0 and 180 degrees')
        if self.anchor is not None and (self.kind != 'fixed' or any(abs(v) > 1e9 for v in self.anchor)):
            raise ValueError('Anchor coordinates apply only to fixed constraints')
        allowed = {'fixed': (1,), 'radius': (1,), 'diameter': (1,), 'horizontal': (1, 2),
                   'vertical': (1, 2), 'symmetric': (3,)}.get(self.kind, (2,))
        if len(self.refs) not in allowed or len({(r.entity_id, r.vertex) for r in self.refs}) != len(self.refs):
            raise ValueError('Constraint requires the corresponding distinct geometry references')
        return self


GdtId = Annotated[str, Field(min_length=1, max_length=100)]


class DatumFeature(StrictModel):
    id: GdtId
    kind: Literal['datum']
    entity_id: GdtId
    label: str = Field(pattern=r'^[A-Z]{1,2}$')


class DatumFrame(StrictModel):
    id: GdtId
    kind: Literal['datum_frame']
    name: str = Field(min_length=1, max_length=80)
    datum_ids: list[GdtId] = Field(min_length=1, max_length=3)


class FeatureControl(StrictModel):
    id: GdtId
    kind: Literal['feature_control']
    entity_id: GdtId
    characteristic: Literal['position', 'flatness', 'straightness', 'parallelism', 'perpendicularity',
                            'circularity', 'line_profile', 'surface_profile']
    tolerance: float = Field(ge=0, le=1e9)
    zone: Literal['linear', 'diametrical'] = 'linear'
    modifier: Literal['MMC', 'LMC'] | None = None
    datum_frame_id: GdtId | None = None


class DimensionDesignation(StrictModel):
    id: GdtId
    kind: Literal['dimension_designation']
    annotation_id: GdtId
    designation: Literal['basic', 'reference']


GdtRecord = Annotated[DatumFeature | DatumFrame | FeatureControl | DimensionDesignation,
                      Field(discriminator='kind')]


class UnsupportedDxf(StrictModel):
    entity_or_reason: str
    count: int = Field(gt=0)


class DxfImportReport(StrictModel):
    version: str
    original_insunits: int
    editable_entity_count: int = Field(ge=0)
    flattened_insert_count: int = Field(ge=0)
    unsupported: list[UnsupportedDxf]


def validate_gdt(records, entities, annotations):
    eligible = {e.id: e for e in entities if not e.construction and e.feature_role != 'reference'}
    datums = {item.id: item for item in records if isinstance(item, DatumFeature)}
    frames = {item.id: item for item in records if isinstance(item, DatumFrame)}
    dimension_ids = {item.id for item in annotations}
    designations = set()
    if len({datum.label for datum in datums.values()}) != len(datums):
        raise ValueError('Datum labels must be unique in a sketch')
    for item in records:
        if isinstance(item, (DatumFeature, FeatureControl)) and item.entity_id not in eligible:
            raise ValueError('GD&T requires an existing engineering geometry entity')
        if isinstance(item, DatumFrame):
            if len(set(item.datum_ids)) != len(item.datum_ids) or any(id not in datums for id in item.datum_ids):
                raise ValueError('Datum frame references must be existing and distinct')
        if isinstance(item, FeatureControl):
            if item.datum_frame_id and item.datum_frame_id not in frames:
                raise ValueError('Feature control references a missing datum frame')
            if item.datum_frame_id and item.characteristic in ('flatness', 'straightness', 'circularity'):
                raise ValueError('Form controls do not reference a datum frame')
            circular = eligible[item.entity_id].type == 'circle'
            if item.modifier and not (circular and item.characteristic == 'position' and item.zone == 'diametrical'):
                raise ValueError('This workspace records MMC/LMC for diametrical position on circles')
            if item.zone == 'diametrical' and item.characteristic not in ('position', 'straightness', 'parallelism',
                                                                        'perpendicularity'):
                raise ValueError('The selected characteristic does not support the diametrical zone in this workspace')
        if isinstance(item, DimensionDesignation):
            if item.annotation_id not in dimension_ids or item.annotation_id in designations:
                raise ValueError('Choose an existing dimension with no other designation')
            designations.add(item.annotation_id)

def bounds(entities):
    points = []
    for e in entities:
        if e.type in ('circle', 'arc'):
            x, y = e.points[0]
            points.extend([(x-e.radius, y-e.radius), (x+e.radius, y+e.radius)])
        else:
            points.extend(e.points)
    return min(p[0] for p in points), min(p[1] for p in points), max(p[0] for p in points), max(p[1] for p in points)


def linear_points(annotation, entities):
    if len(entities) == 1 and entities[0].type == 'line':
        return entities[0].points
    x1, y1, x2, y2 = bounds(entities)
    return [(x2, y1), (x2, y2)] if annotation.type == 'vertical' else [(x1, y1), (x2, y1)]


def angle_geometry(entities):
    if len(entities) != 2 or any(e.type != 'line' for e in entities):
        raise ValueError('Angular dimension requires two lines')
    a, b = [e.points for e in entities]
    u = (a[1][0]-a[0][0], a[1][1]-a[0][1])
    v = (b[1][0]-b[0][0], b[1][1]-b[0][1])
    lengths = math.hypot(*u)*math.hypot(*v)
    cross = u[0]*v[1]-u[1]*v[0]
    if lengths < 1e-8 or abs(cross)/lengths < 1e-8:
        raise ValueError('Parallel, coincident or degenerate lines have no supported angular dimension')
    t = ((b[0][0]-a[0][0])*v[1]-(b[0][1]-a[0][1])*v[0])/cross
    center = (a[0][0]+t*u[0], a[0][1]+t*u[1])
    return center, math.degrees(math.atan2(cross, u[0]*v[0]+u[1]*v[1]))


def measured(annotation, entities):
    if len({e.id for e in entities}) != len(annotation.refs):
        raise ValueError('Missing or duplicate dimension references')
    if annotation.type in ('radius', 'diameter'):
        if len(entities) != 1 or entities[0].type not in ('circle', 'arc') or (annotation.type == 'diameter' and entities[0].type != 'circle'):
            raise ValueError('Radial dimension references incompatible geometry')
        return entities[0].radius * (2 if annotation.type == 'diameter' else 1)
    if annotation.type == 'angular':
        return abs(angle_geometry(entities)[1])
    if any(e.type not in ('line', 'polyline') for e in entities):
        raise ValueError('Linear dimension references incompatible geometry')
    p, q = linear_points(annotation, entities)
    return abs(q[0]-p[0]) if annotation.type == 'horizontal' else abs(q[1]-p[1]) if annotation.type == 'vertical' else math.dist(p, q)


class Sketch(StrictModel):
    drawing_id: str = Field(default_factory=lambda: str(uuid.uuid4()), min_length=1, max_length=100)
    revision: int = Field(default=1, ge=1, strict=True)
    schema_version: Literal[1] = 1
    plane: WorkPlane = 'XY'
    edit_state: Literal['editing', 'finished'] = 'editing'
    units: UNITS | None = None
    entities: list[Entity] = Field(max_length=10000)
    annotations: list[Annotation] = Field(default_factory=list, max_length=2000)
    constraints: list[SketchConstraint] = Field(default_factory=list, max_length=100)
    gdt: list[GdtRecord] = Field(default_factory=list, max_length=1000)
    layers: list[str] = Field(default_factory=list, max_length=1000)
    hidden_layers: list[str] = Field(default_factory=list, max_length=1000)
    warnings: list[str] = Field(default_factory=list, max_length=1000)
    import_report: DxfImportReport | None = None

    @model_validator(mode='after')
    def consistency(self):
        ids = ([e.id for e in self.entities] + [a.id for a in self.annotations]
               + [c.id for c in self.constraints] + [g.id for g in self.gdt])
        if len(set(ids)) != len(ids):
            raise ValueError('Sketch record IDs must be unique')
        self.layers = list(dict.fromkeys(['Geometry', ANNOTATION_LAYER, *self.layers, *(e.layer for e in self.entities)]))
        if any(not name or len(name) > 100 or any(c in name for c in '<>/\\":;?*|=\n\r') for name in self.layers + self.hidden_layers):
            raise ValueError('Invalid layer name')
        by_id = {e.id: e for e in self.entities}
        for constraint in self.constraints:
            for ref in constraint.refs:
                entity = by_id.get(ref.entity_id)
                if entity is None or (ref.vertex is not None and ref.vertex >= len(entity.points)):
                    raise ValueError('Constraint references missing geometry or vertex')
        for a in self.annotations:
            if a.status != 'valid':
                continue  # Flagged native state can be saved; DXF export rejects it explicitly.
            value = measured(a, [by_id[i] for i in a.refs if i in by_id])
            if value <= 1e-8 or not math.isclose(value, a.measured_value, rel_tol=1e-9, abs_tol=1e-8):
                raise ValueError('Annotation measured value does not match referenced geometry')
            if a.units != ('deg' if a.type == 'angular' else self.units):
                raise ValueError('Annotation units do not match drawing units')
        validate_gdt(self.gdt, self.entities, self.annotations)
        return self


class XYSketch(Sketch):
    """Sketch payload for contracts that operate only on the original XY plane."""

    plane: Literal['XY'] = 'XY'
