"""Exact OCCT feature replay and conversion to an independent display mesh."""
from hashlib import sha256
from io import BytesIO
from math import dist

from build123d import Axis, Face, GeomType, Part, Plane, Shape, Solid, Wire, export_step, extrude, revolve
from OCP.STEPControl import STEPControl_Reader
from OCP.IFSelect import IFSelect_RetDone
from pint import UnitRegistry

from app.dxf.models import Entity
from app.measurements import GeometryError
from app.profiles import Boundary, EPSILON, boundaries
from app.solid_models import (
    Boolean, DisplayEdge, Extrusion, FaceMesh, Hole, ModelRequest, ModelResult, OwnedFeature,
    PartModelResult, PartSolidSummary, Revolution, SolidModelRequest, SolidSummary,
)

KERNEL = 'build123d 0.13.0 / Open CASCADE 8.0.1'
UNITS = UnitRegistry()


def _point(p, scale, z=0):
    return p[0]*scale, p[1]*scale, z


def _valid(shape):
    if shape is None or not shape.is_valid or not shape.solids() or shape.volume <= EPSILON**3:
        raise GeometryError('invalid_solid', 'The operation did not produce a valid nonempty solid.')
    return shape


def _circular_wire(entity: Entity, scale):
    return Wire.make_circle(entity.radius*scale, Plane(_point(entity.points[0], scale)))


def _face(boundary: Boundary, holes: list[Entity], scale):
    outer = (_circular_wire(boundary.circle, scale) if boundary.circle else
             Wire.make_polygon([_point(p, scale) for p in boundary.vertices]))
    validated = []
    for hole in holes:
        center, radius = hole.points[0], hole.radius
        if boundary.signed_distance(center)[0] <= radius + EPSILON:
            raise GeometryError('hole_outside_profile', f'Circle {hole.id} must lie strictly inside the profile.')
        if any(dist(center, old.points[0]) <= radius + old.radius + EPSILON for old in validated):
            raise GeometryError('overlapping_holes', 'Extrusion holes must be disjoint circles.')
        validated.append(hole)
    face = Face(outer, [_circular_wire(h, scale) for h in validated])
    if not face.is_valid:
        raise GeometryError('invalid_face', 'The selected profile does not form a valid planar CAD face.')
    return face


def _key(shape, measure):
    box = shape.bounding_box()
    signature = (shape.geom_type.name, round(measure, 7),
                 tuple(round(v, 7) for point in (shape.center(), box.min, box.max) for v in point))
    return sha256(repr(signature).encode()).hexdigest()[:24]


def _edge(shape, edge_id):
    edges = [e for e in shape.edges() if _key(e, e.length) == edge_id]
    if len(edges) != 1:
        raise GeometryError('unresolved_edge', 'Choose the edge again on the current base feature.')
    return edges[0]


def _single_solid(shape):
    solids = shape.solids()
    if len(solids) != 1:
        raise GeometryError('single_solid_required', 'Edge finishing requires a base with one solid.')
    return solids[0]


class FeatureReplayError(GeometryError):
    def __init__(self, code, message, owned):
        super().__init__(code, message)
        self.sketch_id = owned.sketch_id
        self.feature_id = owned.recipe.id


def _history(request):
    if isinstance(request, ModelRequest):
        sketch = request.sketch
        if sketch.units is None:
            raise GeometryError('missing_units', 'Assign sketch units before building solids.')
        return [sketch], [OwnedFeature(sketch_id=sketch.drawing_id, recipe=feature) for feature in request.features]
    return request.sketches, request.features


def _circle(entities, entity_id):
    entity = entities.get(entity_id)
    if entity is None or entity.type != 'circle' or entity.construction or entity.feature_role == 'reference':
        raise GeometryError('invalid_hole_circle', 'Choose a nonconstruction circle from the source sketch.')
    return entity


def _revolve_profile(feature, boundary, scale):
    a, b = (_point(p, scale) for p in feature.axis)
    direction = (b[0]-a[0], b[1]-a[1], 0)
    dx, dy, _ = direction
    axis_length = dist(a, b)
    if axis_length <= EPSILON:
        raise GeometryError('invalid_axis', 'The revolution axis is too short.')

    def offset(point):
        x, y, _ = _point(point, scale)
        return (dx*(y-a[1]) - dy*(x-a[0])) / axis_length

    offsets = ([offset(boundary.circle.points[0]) - boundary.circle.radius*scale,
                offset(boundary.circle.points[0]) + boundary.circle.radius*scale] if boundary.circle
               else [offset(p) for p in boundary.vertices])
    if min(offsets) < -EPSILON and max(offsets) > EPSILON:
        raise GeometryError('profile_crosses_axis', 'The revolve profile must stay on one side of the axis.')
    return revolve(_face(boundary, [], scale), axis=Axis(a, direction), revolution_arc=feature.angle)


def _apply_feature(feature, shapes, profiles, entities, scale):
    if isinstance(feature, (Extrusion, Revolution)):
        boundary = profiles.get(feature.boundary_id)
        if boundary is None:
            raise GeometryError('invalid_boundary', 'Choose a recognized closed profile from the source sketch.')
        sources = list(boundary.entity_ids)
        if isinstance(feature, Extrusion):
            holes = [_circle(entities, eid) for eid in feature.hole_ids]
            shape = extrude(_face(boundary, holes, scale), amount=feature.depth*scale, dir=(0, 0, 1))
            return shape, [], [*sources, *feature.hole_ids]
        return _revolve_profile(feature, boundary, scale), [], sources

    base = shapes[feature.base_id]
    if isinstance(feature, Hole):
        circle = _circle(entities, feature.circle_id)
        bounds = base.bounding_box()
        height = bounds.max.Z - bounds.min.Z
        margin = max(.01, 1e-6*height)
        tool = Solid.make_cylinder(circle.radius*scale, height+2*margin,
                                   Plane(_point(circle.points[0], scale, bounds.min.Z-margin)))
        shape = base.cut(tool)
        if shape is not None and base.volume-shape.volume <= EPSILON:
            raise GeometryError('hole_misses_solid', 'Move the source circle so the through hole cuts the base solid.')
        return shape, [feature.base_id], [circle.id]
    if isinstance(feature, Boolean):
        tool = shapes[feature.tool_id]
        shape = {'union': base.fuse, 'subtract': base.cut, 'intersect': base.intersect}[feature.kind](tool)
        return shape, [feature.base_id, feature.tool_id], []

    solid = _single_solid(base)
    edge = _edge(solid, feature.edge_id)
    shape = (solid.fillet(feature.size*scale, [edge]) if feature.kind == 'fillet'
             else solid.chamfer(feature.size*scale, None, [edge]))
    return shape, [feature.base_id], []


def replay(request: SolidModelRequest):
    sketches, history = _history(request)
    by_id = {sketch.drawing_id: sketch for sketch in sketches}
    scale = UNITS.Quantity(1, sketches[0].units).to('mm').magnitude
    profiles, entities = {}, {}
    shapes, summaries = {}, []
    legacy = isinstance(request, ModelRequest)
    for owned in history:
        sketch_id, feature = owned.sketch_id, owned.recipe
        try:
            if isinstance(feature, (Extrusion, Revolution)) and sketch_id not in profiles:
                profiles[sketch_id] = boundaries(by_id[sketch_id])[0]
            if isinstance(feature, (Extrusion, Hole)) and sketch_id not in entities:
                entities[sketch_id] = {entity.id: entity for entity in by_id[sketch_id].entities}
            shape, parents, sources = _apply_feature(feature, shapes, profiles.get(sketch_id),
                                                      entities.get(sketch_id), scale)
            if isinstance(shape, (list, tuple)):
                shape = Part(children=shape)
            shapes[feature.id] = _valid(shape)
            summaries.append(_summary(feature.id, feature.kind, shape, parents, sources, None if legacy else sketch_id))
        except GeometryError as exc:
            if legacy:
                raise
            raise FeatureReplayError(exc.code, str(exc), owned) from exc
        except (ArithmeticError, RuntimeError, ValueError, TypeError) as exc:
            if legacy:
                raise
            raise FeatureReplayError('kernel_rejected_geometry',
                                     'Review the source geometry and feature settings.', owned) from exc
    return shapes, summaries


def _summary(id, kind, shape, parents, sources, sketch_id=None):
    box = shape.bounding_box()
    data = dict(id=id, kind=kind, parent_ids=parents, entity_ids=sources, volumes=len(shape.solids()),
                volume=shape.volume, surface_area=shape.area, minimum=tuple(box.min), maximum=tuple(box.max))
    return SolidSummary(**data) if sketch_id is None else PartSolidSummary(**data, sketch_id=sketch_id)


def _preview(shape, display_id, summaries, drawing_id=None, revision=None, **part):
    faces, edges, triangles_total = [], [], 0
    box = shape.bounding_box()
    tolerance = max(.001, dist(tuple(box.min), tuple(box.max)) / 1800)
    topology_faces, topology_edges = shape.faces(), shape.edges()
    if len(topology_faces) > 250 or len(topology_edges) > 600:
        raise GeometryError('mesh_work_limit', 'This model exceeds the supported preview face or edge count.')
    for face in topology_faces:
        vertices, triangles = face.tessellate(tolerance, angular_tolerance=.25)
        triangles_total += len(triangles)
        if triangles_total > 160000:
            raise GeometryError('mesh_work_limit', 'This model exceeds the supported preview triangle count.')
        faces.append(FaceMesh(id=_key(face, face.area), area=face.area,
                              points=[tuple(p) for p in vertices], triangles=triangles))
    for edge in topology_edges:
        count = 1 if edge.geom_type == GeomType.LINE else 48
        edges.append(DisplayEdge(id=_key(edge, edge.length), length=edge.length,
                                 points=[tuple(edge.position_at(i/count)) for i in range(count+1)]))
    result = PartModelResult if part else ModelResult
    return result(drawing_id=drawing_id, revision=revision, kernel=KERNEL, features=summaries,
                  display_id=display_id, tessellation_tolerance=tolerance, faces=faces, edges=edges, **part)


def build_preview(request: SolidModelRequest):
    shapes, summaries = replay(request)
    display = request.display_id or summaries[-1].id
    if isinstance(request, ModelRequest):
        return _preview(shapes[display], display, summaries, request.sketch.drawing_id, request.sketch.revision)
    by_id = {sketch.drawing_id: sketch for sketch in request.sketches}
    sources = [dict(drawing_id=sketch_id, revision=by_id[sketch_id].revision)
               for sketch_id in dict.fromkeys(feature.sketch_id for feature in request.features)]
    try:
        return _preview(shapes[display], display, summaries, document_id=request.document_id,
                        document_revision=request.document_revision, source_sketches=sources)
    except GeometryError as exc:
        owned = next(feature for feature in request.features if feature.recipe.id == display)
        raise FeatureReplayError(exc.code, str(exc), owned) from exc


def step_export(request: SolidModelRequest):
    shapes, summaries = replay(request)
    model = shapes[request.display_id or summaries[-1].id]
    output = BytesIO()
    if not export_step(model, output) or not output.getvalue():
        raise GeometryError('step_export_failed', 'The CAD kernel could not write this STEP model.')
    return output.getvalue()


def step_import(data):
    reader = STEPControl_Reader()
    if reader.ReadStream('uploaded.step', BytesIO(data)) != IFSelect_RetDone or not reader.TransferRoots():
        raise GeometryError('invalid_step', 'STEP file did not contain readable solid geometry.')
    shape = _valid(Shape.cast(reader.OneShape()))
    summary = _summary('step', 'step', shape, [], [])
    return _preview(shape, 'step', [summary])
