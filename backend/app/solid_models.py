"""Validated feature recipes and separate 3D display data."""
from typing import Annotated, Literal

from pydantic import BaseModel, Field, TypeAdapter, model_validator

from app.dxf.models import Point, Sketch, StrictModel, UNITS, XYSketch

Identifier = Annotated[str, Field(min_length=1, max_length=100)]
Vector = tuple[float, float, float]
MAX_PART_SKETCHES = 32
MAX_PART_ENTITIES = 10_000
MAX_PART_FEATURES = 30
MAX_PART_BYTES = 5 * 1024 * 1024


class FeatureBase(StrictModel):
    id: Identifier


class Extrusion(FeatureBase):
    kind: Literal['extrude']
    boundary_id: Identifier
    depth: float = Field(gt=0, le=1e8)
    hole_ids: list[Identifier] = Field(default_factory=list, max_length=24)


class Revolution(FeatureBase):
    kind: Literal['revolve']
    boundary_id: Identifier
    axis: tuple[Point, Point]
    angle: float = Field(gt=0, le=360)

    @model_validator(mode='after')
    def finite_axis(self):
        if self.axis[0] == self.axis[1] or any(abs(v) > 1e9 for p in self.axis for v in p):
            raise ValueError('Choose two distinct sketch-local points within the drawing limits for the revolve axis')
        return self


class Hole(FeatureBase):
    kind: Literal['hole']
    base_id: Identifier
    circle_id: Identifier


class Boolean(FeatureBase):
    kind: Literal['union', 'subtract', 'intersect']
    base_id: Identifier
    tool_id: Identifier


class EdgeFinish(FeatureBase):
    kind: Literal['fillet', 'chamfer']
    base_id: Identifier
    edge_id: Identifier
    size: float = Field(gt=0, le=1e8)


SolidFeature = Annotated[Extrusion | Revolution | Hole | Boolean | EdgeFinish, Field(discriminator='kind')]


class PartSketch(Sketch):
    drawing_id: Identifier


class OwnedFeature(StrictModel):
    sketch_id: Identifier
    recipe: SolidFeature


def validate_part_sketches(sketches, units):
    ids = {sketch.drawing_id for sketch in sketches}
    if len(ids) != len(sketches):
        raise ValueError('Sketch IDs must be unique in the part')
    if any(sketch.units != units for sketch in sketches):
        raise ValueError('The part and its sketches must use the same units')
    if sum(len(sketch.entities) for sketch in sketches) > MAX_PART_ENTITIES:
        raise ValueError('The part exceeds 10,000 sketch entities')
    return ids


def validate_feature_order(features, display_id=None):
    known = set()
    for feature in features:
        if feature.id in known:
            raise ValueError('Solid feature IDs must be unique')
        if isinstance(feature, (Hole, Boolean, EdgeFinish)) and feature.base_id not in known:
            raise ValueError('A solid modification needs an earlier base feature')
        if isinstance(feature, Boolean) and (feature.tool_id not in known or feature.tool_id == feature.base_id):
            raise ValueError('Boolean operations require two distinct earlier solid features')
        known.add(feature.id)
    if display_id is not None and display_id not in known:
        raise ValueError('The requested display feature is missing')


def validate_owned_features(features, sketch_ids, display_id=None):
    if any(feature.sketch_id not in sketch_ids for feature in features):
        raise ValueError('Each feature must reference a sketch in this part')
    validate_feature_order((feature.recipe for feature in features), display_id)


class ModelRequest(StrictModel):
    sketch: XYSketch
    features: list[SolidFeature] = Field(min_length=1, max_length=MAX_PART_FEATURES)
    display_id: Identifier | None = None

    @model_validator(mode='after')
    def dependencies(self):
        validate_feature_order(self.features, self.display_id)
        return self


class PartModelRequest(StrictModel):
    schema_version: Literal[2]
    document_id: Identifier
    document_revision: int = Field(ge=1, strict=True)
    units: UNITS
    sketches: list[PartSketch] = Field(min_length=1, max_length=MAX_PART_SKETCHES)
    features: list[OwnedFeature] = Field(min_length=1, max_length=MAX_PART_FEATURES)
    display_id: Identifier | None = None

    @model_validator(mode='after')
    def dependencies(self):
        ids = validate_part_sketches(self.sketches, self.units)
        validate_owned_features(self.features, ids, self.display_id)
        return self


SolidModelRequest = ModelRequest | PartModelRequest
solid_request = TypeAdapter(SolidModelRequest)


class FaceMesh(BaseModel):
    id: str
    area: float
    points: list[Vector]
    triangles: list[tuple[int, int, int]]


class DisplayEdge(BaseModel):
    id: str
    length: float
    points: list[Vector]


class SolidSummary(BaseModel):
    id: str
    kind: str
    parent_ids: list[str]
    entity_ids: list[str]
    volumes: int
    volume: float
    surface_area: float
    minimum: Vector
    maximum: Vector


class ModelResult(BaseModel):
    drawing_id: str | None
    revision: int | None
    kernel: str
    unit: Literal['mm'] = 'mm'
    features: list[SolidSummary]
    display_id: str
    tessellation_tolerance: float
    faces: list[FaceMesh]
    edges: list[DisplayEdge]


class PartSolidSummary(SolidSummary):
    sketch_id: str


class SourceSketch(BaseModel):
    drawing_id: str
    revision: int


class PartModelResult(ModelResult):
    schema_version: Literal[2] = 2
    document_id: str
    document_revision: int
    source_sketches: list[SourceSketch]
    features: list[PartSolidSummary]
