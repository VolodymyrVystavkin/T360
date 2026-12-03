"""Derived sketch measurements and their model-space witnesses."""
from math import atan2, cos, degrees, radians, sin
from typing import Literal
from uuid import NAMESPACE_URL, uuid5

import numpy as np
from pydantic import BaseModel, Field, model_validator

from app.dxf.models import Entity, Point, Sketch, StrictModel, UNITS
from app.profiles import Boundary, EPSILON, boundaries, segment_witness, segments_intersect

Side = Literal['left', 'right', 'bottom', 'top']
Kind = Literal[
    'diameter', 'radius', 'point_distance', 'horizontal', 'vertical', 'center_distance',
    'circle_clearance', 'boundary_clearance', 'line_clearance', 'circle_to_line',
    'position_offset', 'angle', 'bounding_width', 'bounding_height',
]
RADIAL_KINDS = {'diameter', 'radius', 'center_distance', 'circle_clearance', 'boundary_clearance',
                'circle_to_line', 'position_offset'}
CLEARANCE_KINDS = {'circle_clearance', 'boundary_clearance', 'line_clearance', 'circle_to_line'}


class GeometryError(ValueError):
    def __init__(self, code: str, message: str):
        super().__init__(message)
        self.code = code


class Feature(BaseModel):
    id: str
    kind: Literal['plate_boundary', 'hole_candidate', 'confirmed_hole', 'circle_geometry',
                  'construction_circle', 'reference', 'unknown']
    entity_ids: tuple[str, ...]
    boundary_ids: list[str] = Field(default_factory=list)
    center: Point | None = None
    diameter: float | None = None
    layer: str
    note: str | None = None
    axis_aligned: bool = False


class Inspection(BaseModel):
    drawing_id: str
    drawing_revision: int
    features: list[Feature]
    warnings: list[str]


def inspect_geometry(sketch: Sketch):
    profiles, warnings = boundaries(sketch)
    by_id = {e.id: e for e in sketch.entities}
    features = [Feature(id=p.id, kind='plate_boundary', entity_ids=p.entity_ids,
                        axis_aligned=p.rectangle is not None, layer=by_id[p.entity_ids[0]].layer)
                for p in profiles.values()]
    source_ids = {eid for profile in profiles.values() for eid in profile.entity_ids}
    eligible_circles = [e for e in sketch.entities if e.type == 'circle' and not e.construction
                        and e.feature_role not in ('reference', 'boundary')]
    work = len(eligible_circles) * sum(max(1, len(p.vertices)) for p in profiles.values())
    associate = work <= 100_000
    if not associate:
        warnings.append('Automatic containment matching exceeded its work limit. Select the circle and profile explicitly.')
    for e in sketch.entities:
        if e.id in source_ids:
            continue
        matches, note = [], None
        if e.construction and e.type == 'circle':
            kind = 'construction_circle'
        elif e.feature_role == 'reference':
            kind = 'reference'
        elif e.type == 'circle':
            if associate and e.feature_role != 'boundary':
                matches = [p.id for p in profiles.values()
                           if p.signed_distance(e.points[0])[0] > e.radius + EPSILON]
            kind = 'confirmed_hole' if e.feature_role == 'hole' else 'circle_geometry'
            if len(matches) > 1:
                note = 'Multiple containing profiles. Choose the intended boundary.'
            elif kind == 'confirmed_hole' and not matches and associate:
                note = 'No recognized boundary strictly contains this confirmed hole.'
            elif len(matches) == 1 and kind != 'confirmed_hole':
                kind = 'hole_candidate'
                note = 'Circle lies inside a closed profile. Confirm its engineering role.'
        else:
            kind = 'unknown'
        features.append(Feature(id=e.id, kind=kind, entity_ids=(e.id,), boundary_ids=matches,
                                center=e.points[0] if e.type == 'circle' else None,
                                diameter=2*e.radius if e.type == 'circle' else None,
                                layer=e.layer, note=note))
    return Inspection(drawing_id=sketch.drawing_id, drawing_revision=sketch.revision,
                      features=features, warnings=warnings)


class Recipe(StrictModel):
    kind: Kind
    entity_ids: list[str] = Field(min_length=1, max_length=100)
    boundary_id: str | None = Field(default=None, max_length=100)
    side: Side | None = None
    point_indices: tuple[int, int] | None = None
    datum_offset: Point | None = None

    @model_validator(mode='after')
    def matching_parameters(self):
        if self.kind not in ('bounding_width', 'bounding_height'):
            single = self.kind in ('diameter', 'radius', 'boundary_clearance')
            if len(self.entity_ids) != (1 if single else 2):
                raise ValueError('Wrong number of source references for this measurement')
        if len(set(self.entity_ids)) != len(self.entity_ids) and self.kind not in (
            'point_distance', 'horizontal', 'vertical',
        ):
            raise ValueError('Select distinct geometry references')
        if (self.boundary_id is not None) != (self.kind == 'boundary_clearance'):
            raise ValueError('Boundary clearance requires one explicit boundary')
        if self.side is not None and self.kind != 'boundary_clearance':
            raise ValueError('A side only applies to boundary clearance')
        if self.point_indices is not None and (self.kind not in ('point_distance', 'horizontal', 'vertical')
                                                or min(self.point_indices) < 0):
            raise ValueError('Point indices apply only to distances between vertices or centers')
        if (self.datum_offset is not None) != (self.kind == 'position_offset'):
            raise ValueError('Position offset requires expected X and Y relative to the second center')
        if self.datum_offset is not None and any(abs(value) > 1e9 for value in self.datum_offset):
            raise ValueError('Datum offsets must be within the drawing coordinate limits')
        return self


class MeasurementRequest(StrictModel):
    sketch: Sketch
    recipe: Recipe


class Measurement(BaseModel):
    id: str
    recipe: Recipe
    drawing_id: str
    drawing_revision: int
    entity_ids: list[str]
    algorithm: str
    units: UNITS | Literal['deg']
    value: float
    path: list[Point]
    containment: Literal['contained', 'touching', 'violated'] | None = None


def _norm(vector):
    return np.linalg.norm(vector, axis=-1)


def _direction(delta):
    length = _norm(delta)[..., None]
    return np.divide(delta, length, out=np.broadcast_to([1.0, 0.0], delta.shape).copy(),
                     where=length > 0)


def _perpendicular_rectangle_side(boundary, centers, side):
    xmin, ymin, xmax, ymax = boundary.rectangle
    axis, limit, sign = {'left': (0, xmin, 1), 'right': (0, xmax, -1),
                         'bottom': (1, ymin, 1), 'top': (1, ymax, -1)}[side]
    point = np.array(centers, copy=True)
    point[..., axis] = limit
    point[..., 1-axis] = np.clip(point[..., 1-axis], (xmin, ymin)[1-axis], (xmax, ymax)[1-axis])
    outward = np.zeros_like(centers)
    outward[..., axis] = -sign
    return sign * (centers[..., axis] - limit), point, outward


class MeasurementGeometry:
    """Validate a recipe once, then evaluate it for nominal or batched geometry."""

    def __init__(self, sketch: Sketch, recipe: Recipe):
        self.recipe = recipe
        self.boundary: Boundary | None = None
        index = {e.id: e for e in sketch.entities}
        try:
            self.entities = [index[eid] for eid in recipe.entity_ids]
        except KeyError as exc:
            raise GeometryError('missing_geometry', f'Measurement source {exc.args[0]} is missing.') from exc
        if recipe.kind != 'angle' and sketch.units is None:
            raise GeometryError('missing_units', 'Assign drawing units before measuring.')
        self.units = 'deg' if recipe.kind == 'angle' else sketch.units
        self.sketch = sketch
        if recipe.kind == 'boundary_clearance':
            self.boundary = boundaries(sketch)[0].get(recipe.boundary_id)
            if self.boundary is None:
                raise GeometryError('invalid_boundary', 'Select a recognized simple closed boundary.')
            if recipe.entity_ids[0] in self.boundary.entity_ids:
                raise GeometryError('same_geometry', 'Select a circle distinct from the boundary.')
            if recipe.side is not None and self.boundary.rectangle is None:
                raise GeometryError('invalid_side', 'Side clearances require an axis-aligned rectangle.')
        needed = {
            'diameter': [('circle',)], 'radius': [('circle', 'arc')],
            'center_distance': [('circle', 'arc')]*2, 'position_offset': [('circle', 'arc')]*2,
            'circle_clearance': [('circle',)]*2, 'boundary_clearance': [('circle',)],
            'circle_to_line': [('circle',), ('line',)], 'line_clearance': [('line',)]*2,
            'angle': [('line',)]*2,
        }.get(recipe.kind)
        if needed and any(e.type not in types for e, types in zip(self.entities, needed)):
            raise GeometryError('incompatible_geometry', 'Selected entities do not support this measurement.')
        if needed and any(e.type == 'line' and _norm(np.subtract(*e.points)) <= EPSILON for e in self.entities):
            raise GeometryError('degenerate_geometry', 'The measurement uses a zero-length line.')
        if needed and any(e.type == 'arc' and (e.end_angle - e.start_angle) % 360 <= EPSILON
                          for e in self.entities):
            raise GeometryError('degenerate_geometry', 'The measurement uses a zero-sweep arc.')

    def radial(self, centers, radii):
        """Evaluate quantities using array inputs with a shared leading sample shape."""
        kind = self.recipe.kind
        c, r = centers[0], radii[0]
        if kind in ('diameter', 'radius'):
            delta = np.stack((r, np.zeros_like(r)), axis=-1)
            entity = self.entities[0]
            if entity.type == 'arc':
                angle = radians(entity.start_angle)
                delta = delta[..., :1] * np.array([cos(angle), sin(angle)])
            return (2*r, [c-delta, c+delta], None) if kind == 'diameter' else (r, [c, c+delta], None)
        if kind == 'boundary_clearance':
            signed, witness = self.boundary.signed_distance(c)
            margin = signed - r
            if self.recipe.side:
                distance, witness, direction = _perpendicular_rectangle_side(self.boundary, c, self.recipe.side)
                return distance - r, [c + r[..., None]*direction, witness], margin
            outward = _direction(witness - c)
            return margin, [c + r[..., None]*outward, witness], margin
        if kind == 'circle_to_line':
            witness = segment_witness(c, *self.entities[1].points)
            radial = witness - c
            return _norm(radial) - r, [c + r[..., None]*_direction(radial), witness], None
        second = centers[1]
        if kind == 'position_offset':
            expected = second + self.recipe.datum_offset
            return _norm(c - expected), [expected, c], None
        delta = second - c
        if kind == 'circle_clearance':
            direction = _direction(delta)
            return _norm(delta) - r - radii[1], [
                c + r[..., None]*direction, second - radii[1][..., None]*direction,
            ], None
        return _norm(delta), [c, second], None

    def measure(self):
        kind = self.recipe.kind
        ids = list(self.recipe.entity_ids)
        margin = None
        if kind in RADIAL_KINDS:
            radial = [e for e in self.entities if e.type in ('circle', 'arc')]
            value, path, margin = self.radial([np.asarray(e.points[0]) for e in radial],
                                              [np.asarray(e.radius) for e in radial])
            if self.boundary:
                ids.extend(self.boundary.entity_ids)
        else:
            value, path = self._linear()
        algorithm = {
            'diameter': 'circle-diameter', 'radius': 'radial-parameter',
            'center_distance': 'euclidean-center-distance', 'circle_clearance': 'signed-circle-gap',
            'boundary_clearance': 'axis-aligned-side-clearance' if self.recipe.side else (
                'signed-circular-containment' if self.boundary and self.boundary.circle
                else 'polygon-ray-test-and-finite-edge-distance'),
            'circle_to_line': 'center-to-finite-segment-minus-radius',
            'line_clearance': 'minimum-finite-segment-distance', 'position_offset': 'radial-offset-from-datum-center',
            'point_distance': 'euclidean-vertex-distance', 'horizontal': 'absolute-x-projection',
            'vertical': 'absolute-y-projection', 'angle': 'atan2-cross-dot',
            'bounding_width': 'analytic-x-extents', 'bounding_height': 'analytic-y-extents',
        }[kind]
        identity = uuid5(NAMESPACE_URL, f'{self.sketch.drawing_id}/{self.recipe.model_dump_json()}')
        return Measurement(id=str(identity), recipe=self.recipe, drawing_id=self.sketch.drawing_id,
                           drawing_revision=self.sketch.revision, entity_ids=list(dict.fromkeys(ids)),
                           algorithm=algorithm, units=self.units, value=float(value),
                           path=[tuple(p) for p in path], containment=None if margin is None else (
                               'contained' if margin > EPSILON else 'violated' if margin < -EPSILON else 'touching'))

    def _linear(self):
        kind = self.recipe.kind
        if kind in ('bounding_width', 'bounding_height'):
            axis = 0 if kind == 'bounding_width' else 1
            points = [point for e in self.entities for point in _extent_points(e)]
            return _projected(min(points, key=lambda p: p[axis]), max(points, key=lambda p: p[axis]), axis)
        if kind == 'angle':
            first, second = (np.subtract(e.points[1], e.points[0]) for e in self.entities)
            cross = first[0]*second[1] - first[1]*second[0]
            return abs(degrees(atan2(cross, np.dot(first, second)))), []
        if kind == 'line_clearance':
            return _line_gap(*[e.points for e in self.entities])
        indices = self.recipe.point_indices or (0, 0)
        try:
            a, b = [e.points[i] for e, i in zip(self.entities, indices)]
        except IndexError as exc:
            raise GeometryError('missing_point', 'A referenced vertex is missing.') from exc
        if kind == 'point_distance':
            return _norm(np.subtract(a, b)), [a, b]
        return _projected(a, b, 0 if kind == 'horizontal' else 1)


def _extent_points(entity: Entity):
    if entity.type not in ('circle', 'arc'):
        return entity.points
    x, y = entity.points[0]
    r = entity.radius
    sweep = (entity.end_angle - entity.start_angle) % 360
    angles = [0, 90, 180, 270]
    if entity.type == 'arc':
        if sweep <= EPSILON:
            raise GeometryError('degenerate_geometry', 'Bounding extents require a nonzero arc sweep.')
        angles = [a for a in angles if (a - entity.start_angle) % 360 <= sweep]
        angles.extend([entity.start_angle, entity.end_angle])
    return [(x + r*cos(radians(a)), y + r*sin(radians(a))) for a in angles]


def _projected(a, b, axis):
    projected = list(a)
    projected[axis] = b[axis]
    return abs(b[axis] - a[axis]), [a, projected]


def _line_gap(first, second):
    candidates = [(p, segment_witness(np.asarray(p), *other))
                  for own, other in ((first, second), (second, first)) for p in own]
    a, b = min(candidates, key=lambda pair: _norm(np.subtract(*pair)))
    distance = _norm(np.subtract(a, b))
    if distance > EPSILON and segments_intersect(*first, *second):
        u = np.subtract(first[1], first[0])
        v = np.subtract(second[1], second[0])
        d = np.subtract(second[0], first[0])
        denominator = u[0]*v[1] - u[1]*v[0]
        if abs(denominator) > 1e-15*_norm(u)*_norm(v):
            t = (d[0]*v[1] - d[1]*v[0]) / denominator
            s = (d[0]*u[1] - d[1]*u[0]) / denominator
            if 0 <= t <= 1 and 0 <= s <= 1:
                point = first[0] + t*u
                return 0, [point, point]
    return distance, [a, b]
