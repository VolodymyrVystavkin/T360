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
    Boolean, DisplayEdge, EdgeFinish, Extrusion, FaceMesh, Hole, ModelRequest, ModelResult, Revolution, SolidSummary,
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


def replay(request: ModelRequest):
    sketch = request.sketch
    if sketch.units is None:
        raise GeometryError('missing_units', 'Assign sketch units before building solids.')
    scale = UNITS.Quantity(1, sketch.units).to('mm').magnitude
    profiles = boundaries(sketch)[0]
    entities = {e.id: e for e in sketch.entities}
    shapes, summaries = {}, []

    def circular(eid):
        entity = entities.get(eid)
        if entity is None or entity.type != 'circle' or entity.construction or entity.feature_role == 'reference':
            raise GeometryError('invalid_hole_circle', 'Choose a nonconstruction circle for the hole.')
        return entity

    for feature in request.features:
        parents, sources = [], []
        if isinstance(feature, (Extrusion, Revolution)):
            boundary = profiles.get(feature.boundary_id)
            if boundary is None:
                raise GeometryError('invalid_boundary', 'Choose a recognized closed sketch profile.')
            sources = list(boundary.entity_ids)
            if isinstance(feature, Extrusion):
                circles = [circular(eid) for eid in feature.hole_ids]
                sources.extend(feature.hole_ids)
                shape = extrude(_face(boundary, circles, scale), amount=feature.depth*scale, dir=(0, 0, 1))
            else:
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
                shape = revolve(_face(boundary, [], scale), axis=Axis(a, direction), revolution_arc=feature.angle)
        else:
            parents = [feature.base_id]
            base = shapes[feature.base_id]
            if isinstance(feature, Hole):
                circle = circular(feature.circle_id)
                sources = [circle.id]
                bounds = base.bounding_box()
                margin = max(.01, 1e-6*(bounds.max.Z-bounds.min.Z))
                tool = Solid.make_cylinder(circle.radius*scale, bounds.max.Z-bounds.min.Z+2*margin,
                                           Plane(_point(circle.points[0], scale, bounds.min.Z-margin)))
                shape = base.cut(tool)
                if shape is not None and base.volume-shape.volume <= EPSILON:
                    raise GeometryError('hole_misses_solid', 'The through hole does not remove material from the base solid.')
            elif isinstance(feature, Boolean):
                parents.append(feature.tool_id)
                tool = shapes[feature.tool_id]
                shape = {'union': base.fuse, 'subtract': base.cut, 'intersect': base.intersect}[feature.kind](tool)
            elif isinstance(feature, EdgeFinish):
                solid = _single_solid(base)
                edge = _edge(solid, feature.edge_id)
                shape = (solid.fillet(feature.size*scale, [edge]) if feature.kind == 'fillet'
                         else solid.chamfer(feature.size*scale, None, [edge]))
        if isinstance(shape, (list, tuple)):
            shape = Part(children=shape)
        shapes[feature.id] = _valid(shape)
        summaries.append(_summary(feature.id, feature.kind, shape, parents, sources))
    return shapes, summaries


def _summary(id, kind, shape, parents, sources):
    box = shape.bounding_box()
    return SolidSummary(id=id, kind=kind, parent_ids=parents, entity_ids=sources,
                        volumes=len(shape.solids()), volume=shape.volume, surface_area=shape.area,
                        minimum=tuple(box.min), maximum=tuple(box.max))


def _preview(shape, display_id, summaries, drawing_id=None, revision=None):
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
    return ModelResult(drawing_id=drawing_id, revision=revision, kernel=KERNEL, features=summaries,
                       display_id=display_id, tessellation_tolerance=tolerance, faces=faces, edges=edges)


def build_preview(request: ModelRequest):
    shapes, summaries = replay(request)
    display = request.display_id or request.features[-1].id
    return _preview(shapes[display], display, summaries, request.sketch.drawing_id, request.sketch.revision)


def step_export(request: ModelRequest):
    shapes, _ = replay(request)
    model = shapes[request.display_id or request.features[-1].id]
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
