"""Validated feature recipes and separate 3D display data."""
from typing import Annotated, Literal

from pydantic import BaseModel, Field, model_validator

from app.dxf.models import Point, Sketch, StrictModel

Identifier = Annotated[str, Field(min_length=1, max_length=100)]
Vector = tuple[float, float, float]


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
            raise ValueError('Choose two distinct XY points within the drawing limits for the revolve axis')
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


class ModelRequest(StrictModel):
    sketch: Sketch
    features: list[SolidFeature] = Field(min_length=1, max_length=30)
    display_id: Identifier | None = None

    @model_validator(mode='after')
    def dependencies(self):
        known = set()
        for feature in self.features:
            if feature.id in known:
                raise ValueError('Solid feature IDs must be unique')
            if isinstance(feature, (Hole, Boolean, EdgeFinish)) and feature.base_id not in known:
                raise ValueError('A solid modification needs an earlier base feature')
            if isinstance(feature, Boolean) and (feature.tool_id not in known or feature.tool_id == feature.base_id):
                raise ValueError('Boolean operations require two distinct earlier solid features')
            known.add(feature.id)
        if self.display_id is not None and self.display_id not in known:
            raise ValueError('The requested display feature is missing')
        return self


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
