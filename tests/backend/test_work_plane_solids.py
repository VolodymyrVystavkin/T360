"""Exact principal-plane geometry, signed witnesses and world-space feature operands."""
from itertools import product
from math import cos, pi, sin

from build123d import Axis, GeomType, Vector
from pydantic import ValidationError
import pytest

from app.dxf.models import Sketch
from app.profiles import boundaries
from app.solid_kernel import FeatureReplayError, build_preview, replay, step_export, step_import
from app.solid_models import ModelRequest, PartModelRequest
from test_solids import extrusion, part, rectangle


def measure(expected):
    return pytest.approx(expected, rel=1e-8, abs=1e-5)


def point_mm(expected):
    return pytest.approx(expected, rel=0, abs=1e-7)


def circle(center, radius, **attributes):
    return {'id': 'profile', 'type': 'circle', 'points': [center], 'radius': radius, **attributes}


def one_feature(sketch, recipe):
    return PartModelRequest.model_validate(part([sketch], [(sketch['drawing_id'], recipe)], units=sketch['units']))


def assert_cylindrical_wall(shape, radius, start, end):
    """Locate the analytic wall and both circular rims along the expected directed span."""
    direction = (Vector(end) - Vector(start)).normalized()
    wall, = [face for face in shape.faces() if face.geom_type == GeomType.CYLINDER]
    assert wall.radius == point_mm(radius)
    # The supporting surface admits either axial parameterization. The rims give the signed extent.
    assert 1 - abs(wall.axis_of_rotation.direction.dot(direction)) <= 1e-12
    rims = sorted((edge for edge in wall.edges() if edge.geom_type == GeomType.CIRCLE),
                  key=lambda edge: edge.arc_center.dot(direction))
    assert len(rims) == 2
    for rim, center in zip(rims, (start, end)):
        assert rim.radius == point_mm(radius)
        assert tuple(rim.arc_center) == point_mm(center)


@pytest.mark.parametrize('plane,minimum,maximum', [
    ('XY', (0, 0, 0), (100, 60, 10)),
    ('XZ', (0, -10, 0), (100, 0, 60)),
    ('YZ', (0, 0, 0), (10, 100, 60)),
])
@pytest.mark.parametrize('units,scale', [('mm', 1), ('in', 25.4)])
def test_rectangular_pad_and_display_mesh_use_signed_world_bounds(plane, minimum, maximum, units, scale):
    sketch = dict(rectangle('base', (0, 0), (100, 60), scale), plane=plane, units=units)
    model = build_preview(one_feature(sketch, extrusion('pad', 'outline', depth=10/scale)))
    body, = model.features
    assert (model.display_id, body.sketch_id, body.entity_ids, body.volumes) == ('pad', 'base', ['outline'], 1)
    assert body.volume == measure(60_000)
    assert body.surface_area == measure(15_200)
    assert body.minimum == point_mm(minimum) and body.maximum == point_mm(maximum)
    corners = list(product(*zip(minimum, maximum)))
    for elements in (model.faces, model.edges):
        points = [point for element in elements for point in element.points]
        assert all(any(point == point_mm(corner) for point in points) for corner in corners)
        assert all(any(point == point_mm(corner) for corner in corners) for point in points)


@pytest.mark.parametrize('plane,minimum,maximum,start,end', [
    ('XY', (10, 20, 0), (30, 40, 15), (20, 30, 0), (20, 30, 15)),
    ('XZ', (10, -15, 20), (30, 0, 40), (20, 0, 30), (20, -15, 30)),
    ('YZ', (0, 10, 20), (15, 30, 40), (0, 20, 30), (15, 20, 30)),
])
def test_exact_circular_pad_has_two_oriented_rims(plane, minimum, maximum, start, end):
    sketch = {'drawing_id': 'disc', 'units': 'in', 'plane': plane,
              'entities': [circle((20/25.4, 30/25.4), 10/25.4, feature_role='boundary')]}
    shapes, (body,) = replay(one_feature(sketch, extrusion('pad', 'profile', depth=15/25.4)))
    assert body.minimum == point_mm(minimum) and body.maximum == point_mm(maximum)
    assert body.volume == measure(1500*pi) and body.surface_area == measure(500*pi)
    assert_cylindrical_wall(shapes['pad'], 10, start, end)


@pytest.mark.parametrize('plane', ['XY', 'XZ', 'YZ'])
def test_pad_with_local_inner_circle_keeps_the_exact_bore(plane):
    sketch = dict(rectangle('base', (0, 0), (100, 60)), plane=plane)
    sketch['entities'].append(circle((23, 37), 5))
    shapes, (body,) = replay(one_feature(sketch, extrusion('pad', 'outline', depth=10, hole_ids=['profile'])))
    assert body.entity_ids == ['outline', 'profile']
    assert body.volume == measure(60_000 - 250*pi)
    rims = {'XY': ((23, 37, 0), (23, 37, 10)), 'XZ': ((23, 0, 37), (23, -10, 37)),
            'YZ': ((0, 23, 37), (10, 23, 37))}
    assert_cylindrical_wall(shapes['pad'], 5, *rims[plane])


@pytest.mark.parametrize('plane,minimum,maximum,axis', [
    ('XY', (-20, 0, -20), (20, 30, 20), (0, 1, 0)),
    ('XZ', (-20, -20, 0), (20, 20, 30), (0, 0, 1)),
    ('YZ', (-20, -20, 0), (20, 20, 30), (0, 0, 1)),
])
def test_full_revolution_preserves_hollow_cylinder_geometry(plane, minimum, maximum, axis):
    sketch = dict(rectangle('section', (10, 0), (20, 30)), plane=plane)
    recipe = {'id': 'turn', 'kind': 'revolve', 'axis': [(0, 0), (0, 30)], 'angle': 360, 'boundary_id': 'outline'}
    shapes, (body,) = replay(one_feature(sketch, recipe))
    assert body.volume == measure(9000*pi) and body.surface_area == measure(2400*pi)
    assert body.minimum == point_mm(minimum) and body.maximum == point_mm(maximum)
    walls = [face for face in shapes['turn'].faces() if face.geom_type == GeomType.CYLINDER]
    assert sorted(wall.radius for wall in walls) == point_mm([10, 20])
    assert all(1 - abs(wall.axis_of_rotation.direction.dot(Vector(axis))) <= 1e-12 for wall in walls)


@pytest.mark.parametrize('plane,rotation,degrees', [
    ('XY', Axis.X, 0), ('XZ', Axis.X, 90), ('YZ', Axis((0, 0, 0), (1, 1, 1)), 120),
])
@pytest.mark.parametrize('reverse', [False, True], ids=['forward-axis', 'reversed-axis'])
def test_asymmetric_partial_revolution_matches_rigid_xy_and_sweeps_the_directed_side(plane, rotation, degrees, reverse):
    # The oblique axis has unit direction (0.6, 0.8). This tapered profile is entirely on its right.
    sketch = {'drawing_id': 'taper', 'units': 'in', 'entities': [
        {'type': 'polyline', 'id': 'outline', 'closed': True,
         'points': [(u/25.4, v/25.4) for u, v in [(7, -7), (15.8, -13.6), (23.6, 1.8), (11.8, -0.6)]]},
    ]}
    axis = [(3/25.4, -4/25.4), (9/25.4, 4/25.4)]
    recipe = {'id': 'turn', 'kind': 'revolve', 'axis': axis[::-1] if reverse else axis,
              'angle': 65, 'boundary_id': 'outline'}
    legacy = replay(ModelRequest(sketch=sketch, features=[recipe]))[0]['turn']
    expected = legacy.rotate(rotation, degrees)
    shapes, (body,) = replay(one_feature(dict(sketch, plane=plane), recipe))
    actual = shapes['turn']
    box = expected.bounding_box()
    assert body.minimum == point_mm(tuple(box.min)) and body.maximum == point_mm(tuple(box.max))
    assert body.surface_area == measure(expected.area) and body.volume == measure(expected.volume)
    assert actual.cut(expected).volume <= 1e-5 and expected.cut(actual).volume <= 1e-5
    # A point 8 mm from the axis and 3 mm along it sweeps toward -W for the forward axis.
    u, v = 4.8 + 6.4*cos(pi/6), -1.6 - 4.8*cos(pi/6)
    w = (8 if reverse else -8) * sin(pi/6)
    assert actual.is_inside(Vector(u, v, w).rotate(rotation, degrees))
    assert not actual.is_inside(Vector(u, v, -w).rotate(rotation, degrees))


def drilled_block(base_plane, low, high, depth, drill_plane, center, units='mm'):
    scale = {'mm': 1, 'in': 25.4}[units]
    base = dict(rectangle('block', low, high, scale), units=units, plane=base_plane)
    drill = {'drawing_id': 'drill', 'units': units, 'plane': drill_plane,
             'entities': [circle(tuple(value/scale for value in center), 5/scale)]}
    return PartModelRequest.model_validate(part([base, drill], [
        ('block', extrusion('pad', 'outline', depth=depth/scale)),
        ('drill', {'id': 'bore', 'kind': 'hole', 'base_id': 'pad', 'circle_id': 'profile'}),
    ], units=units))


@pytest.mark.parametrize('plane,center,start,end,length', [
    ('XY', (50, -30), (50, -30, 0), (50, -30, 40), 40),
    ('XZ', (50, 20), (50, 0, 20), (50, -60, 20), 60),
    ('YZ', (-30, 20), (0, -30, 20), (100, -30, 20), 100),
])
def test_through_hole_uses_the_circle_owner_and_opens_both_faces(plane, center, start, end, length):
    request = drilled_block('XY', (0, -60), (100, 0), 40, plane, center)
    shapes, (pad, bore) = replay(request)
    assert pad.volume == measure(240_000)
    assert bore.volume == measure(240_000 - 25*pi*length)
    assert bore.surface_area == measure(pad.surface_area - 50*pi + 10*pi*length)
    assert bore.minimum == point_mm((0, -60, 0)) and bore.maximum == point_mm((100, 0, 40))
    assert (bore.sketch_id, bore.parent_ids, bore.entity_ids, bore.volumes) == ('drill', ['pad'], ['profile'], 1)
    assert_cylindrical_wall(shapes['bore'], 5, start, end)
    assert not shapes['bore'].is_inside((Vector(start) + Vector(end)) * .5)


@pytest.mark.parametrize('base_plane,low,high,plane,center,start,end', [
    ('XZ', (-10, -25), (10, 35), 'XY', (0, -10), (0, -10, -25), (0, -10, 35)),
    ('XY', (-10, -35), (10, 25), 'XZ', (0, 10), (0, 25, 10), (0, -35, 10)),
    ('XY', (-25, 0), (35, 20), 'YZ', (10, 10), (-25, 10, 10), (35, 10, 10)),
])
def test_inch_hole_spans_material_on_both_sides_of_its_sketch(base_plane, low, high, plane, center, start, end):
    shapes, (pad, bore) = replay(drilled_block(base_plane, low, high, 20, plane, center, units='in'))
    assert pad.volume == measure(24_000) and bore.volume == measure(24_000 - 1500*pi)
    assert_cylindrical_wall(shapes['bore'], 5, start, end)


@pytest.mark.parametrize('kind,base,tool,expected', [
    ('union', 'base', 'upright', 90_000), ('intersect', 'base', 'upright', 10_000),
    ('subtract', 'base', 'upright', 50_000), ('subtract', 'upright', 'base', 30_000),
])
def test_boolean_modifier_consumes_world_shapes_from_both_other_planes(kind, base, tool, expected):
    sketches = [rectangle('plate', (0, -60), (100, 0)), dict(rectangle('wall', (0, 0), (100, 40)), plane='XZ'),
                {'drawing_id': 'owner', 'units': 'mm', 'plane': 'YZ', 'entities': []}]
    request = PartModelRequest.model_validate(part(sketches, [
        ('plate', extrusion('base', 'outline', depth=10)), ('wall', extrusion('upright', 'outline', depth=10)),
        ('owner', {'id': 'operation', 'kind': kind, 'base_id': base, 'tool_id': tool}),
    ]))
    shapes, (plate, wall, operation) = replay(request)
    assert [plate.volume, wall.volume, operation.volume] == measure([60_000, 40_000, expected])
    assert operation.parent_ids == [base, tool] and shapes['operation'].is_valid and operation.volumes == 1


def test_ordered_bracket_replay_keeps_owners_and_regenerates_the_yz_hole():
    history = [
        ('plate', extrusion('base', 'outline', depth=10)),
        ('wall', extrusion('upright', 'outline', depth=10)),
        ('plate', {'id': 'overlap', 'kind': 'intersect', 'base_id': 'base', 'tool_id': 'upright'}),
        ('plate', {'id': 'bracket', 'kind': 'union', 'base_id': 'base', 'tool_id': 'upright'}),
        ('drill', {'id': 'bore', 'kind': 'hole', 'base_id': 'bracket', 'circle_id': 'profile'}),
    ]
    drill = {'drawing_id': 'drill', 'units': 'mm', 'plane': 'YZ',
             'entities': [circle((-30, 5), 3)]}

    def request(depth, height, **settings):
        # Storage order and global history are deliberately different. Both pads use the
        # same local entity ID, so only the feature's owner disambiguates it.
        wall = dict(rectangle('wall', (0, 0), (100, height)), plane='XZ')
        plate = rectangle('plate', (0, -depth), (100, 0))
        return PartModelRequest.model_validate(part([drill, wall, plate], history, **settings))

    for depth, height, union_volume in [(60, 40, 90_000), (80, 40, 110_000), (80, 50, 120_000)]:
        shapes, summaries = replay(request(depth, height))
        assert [(feature.sketch_id, feature.id) for feature in summaries] == [
            (owner, recipe['id']) for owner, recipe in history
        ]
        assert [body.volume for body in summaries] == measure(
            [1_000*depth, 1_000*height, 10_000, union_volume, union_volume - 900*pi]
        )
        bracket, bore = summaries[-2:]
        assert bracket.minimum == point_mm((0, -depth, 0))
        assert bracket.maximum == point_mm((100, 0, height))
        assert bore.parent_ids == ['bracket'] and bore.entity_ids == ['profile'] and bore.volumes == 1
        assert_cylindrical_wall(shapes['bore'], 3, (0, -30, 5), (100, -30, 5))

    preview = build_preview(request(80, 50, display_id='overlap'))
    assert preview.display_id == 'overlap'
    assert [source.drawing_id for source in preview.source_sketches] == ['plate', 'wall', 'drill']
    with pytest.raises(FeatureReplayError) as error:
        replay(request(15, 50))
    assert (error.value.code, error.value.sketch_id, error.value.feature_id) == ('hole_misses_solid', 'drill', 'bore')


@pytest.mark.parametrize('display,minimum,maximum,volume,area', [
    ('upright-pad', (0, -10, 0), (100, 0, 40), 40_000, 10_800),
    ('side-pad', (0, 20, 10), (15, 40, 30), 1500*pi, 500*pi),
])
def test_step_round_trip_uses_the_exact_selected_world_feature(display, minimum, maximum, volume, area):
    wall = dict(rectangle('wall', (0, 0), (100, 40)), plane='XZ')
    disc = {'drawing_id': 'side', 'plane': 'YZ', 'units': 'mm',
            'entities': [circle((30, 20), 10, feature_role='boundary')]}
    features = [
        ('wall', extrusion('upright-pad', 'outline', depth=10)),
        ('side', extrusion('side-pad', 'profile', depth=15)),
        ('wall', extrusion('last-pad', 'outline', depth=12)),
    ]
    request = PartModelRequest.model_validate(part([disc, wall], features, display_id=display))
    exchange = step_export(request)
    assert exchange.startswith(b'ISO-10303-21;')
    imported, = step_import(exchange).features  # Import validates the exact reconstructed solid.
    assert imported.volumes == 1
    assert imported.minimum == point_mm(minimum) and imported.maximum == point_mm(maximum)
    assert imported.surface_area == measure(area) and imported.volume == measure(volume)


@pytest.mark.parametrize('kind,removed', [('fillet', 100*(1-pi/4)), ('chamfer', 50)])
def test_edge_finish_consumes_the_world_edge_of_an_earlier_xz_pad(kind, removed):
    base = dict(rectangle('wall', (0, 0), (100, 60)), plane='XZ')
    pad = extrusion('pad', 'outline', depth=10)
    edge_id = next(edge.id for edge in build_preview(one_feature(base, pad)).edges if abs(edge.length - 100) < 1e-7)
    finish = {'id': 'finish', 'kind': kind, 'base_id': 'pad', 'edge_id': edge_id, 'size': 1}
    owner = {'drawing_id': 'finish-owner', 'units': 'mm', 'plane': 'YZ', 'entities': []}
    request = PartModelRequest.model_validate(part([base, owner], [('wall', pad), ('finish-owner', finish)]))
    _, (plate, finished) = replay(request)
    assert finished.volume == measure(60_000 - removed)
    assert finished.minimum == point_mm(plate.minimum) and finished.maximum == point_mm(plate.maximum)
    request.features[-1].recipe.edge_id = 'stale-world-edge'
    with pytest.raises(FeatureReplayError) as error:
        replay(request)
    assert (error.value.code, error.value.sketch_id, error.value.feature_id) == ('unresolved_edge', 'finish-owner', 'finish')


@pytest.mark.parametrize('plane', ['XZ', 'YZ'])
def test_closed_line_loop_keeps_its_xy_boundary_and_entity_ids(plane):
    corners = [(4, -3), (14, -3), (14, 2), (4, 2)]
    edges = [{'id': f'line-{i}', 'type': 'line', 'points': [a, b]}
             for i, (a, b) in enumerate(zip(corners, corners[1:] + corners[:1]))]
    sketch = {'drawing_id': 'loop', 'units': 'mm', 'entities': edges}
    (boundary,) = boundaries(Sketch.model_validate(sketch))[0].values()
    _, (pad,) = replay(one_feature(dict(sketch, plane=plane), extrusion('pad', boundary.id, depth=2)))
    assert pad.volume == measure(100)
    assert pad.entity_ids == list(boundary.entity_ids)


@pytest.mark.parametrize('attributes', [{'closed': False}, {'construction': True}, {'feature_role': 'reference'}])
def test_non_xy_pads_require_an_eligible_closed_profile(attributes):
    sketch = dict(rectangle('wall', (0, 0), (100, 60)), plane='XZ')
    sketch['entities'][0].update(attributes)
    with pytest.raises(FeatureReplayError) as error:
        replay(one_feature(sketch, extrusion('pad', 'outline')))
    assert (error.value.code, error.value.sketch_id, error.value.feature_id) == ('invalid_boundary', 'wall', 'pad')


@pytest.mark.parametrize('holes,code', [
    ([circle((5, 30), 5)], 'hole_outside_profile'),
    ([circle((20, 30), 5), circle((24, 30), 5, id='second')], 'overlapping_holes'),
    ([circle((20, 30), 5, construction=True)], 'invalid_hole_circle'),
    ([circle((20, 30), 5, feature_role='reference')], 'invalid_hole_circle'),
])
def test_pad_hole_restrictions_are_checked_in_the_source_plane(holes, code):
    sketch = dict(rectangle('side', (0, 0), (100, 60)), plane='YZ')
    sketch['entities'].extend(holes)
    recipe = extrusion('pad', 'outline', hole_ids=[hole['id'] for hole in holes])
    with pytest.raises(FeatureReplayError) as error:
        replay(one_feature(sketch, recipe))
    assert (error.value.code, error.value.sketch_id, error.value.feature_id) == (code, 'side', 'pad')


@pytest.mark.parametrize('boundary_id,axis,code', [
    ('outline', [(15, 0), (15, 30)], 'profile_crosses_axis'),
    ('profile', [(7, 0), (7, 30)], 'profile_crosses_axis'),
    ('outline', [(0, 0), (0, 1e-11)], 'invalid_axis'),
])
def test_revolve_rejects_invalid_local_axes_before_construction(boundary_id, axis, code):
    sketch = dict(rectangle('section', (10, 0), (20, 30)), plane='YZ', units='in')
    sketch['entities'].append(circle((5, 7), 3, feature_role='boundary'))
    recipe = {'id': 'turn', 'kind': 'revolve', 'boundary_id': boundary_id, 'angle': 60, 'axis': axis}
    with pytest.raises(FeatureReplayError) as error:
        replay(one_feature(sketch, recipe))
    assert (error.value.code, error.value.sketch_id, error.value.feature_id) == (code, 'section', 'turn')


@pytest.mark.parametrize('low,high,center,code', [
    ((0, -60), (100, 0), (150, 20), 'hole_misses_solid'),
    ((-1, -60), (1, 0), (0, 1), 'invalid_solid'),
])
def test_invalid_through_holes_report_the_drill_feature(low, high, center, code):
    request = drilled_block('XY', low, high, 2, 'XZ', center)
    with pytest.raises(FeatureReplayError) as error:
        replay(request)
    assert (error.value.code, error.value.sketch_id, error.value.feature_id) == (code, 'drill', 'bore')


@pytest.mark.parametrize('depth', [0, -1, 1e8 + 1])
def test_non_xy_extrusion_keeps_positive_bounded_depth(depth):
    sketch = dict(rectangle('wall', (0, 0), (10, 20)), plane='XZ')
    with pytest.raises(ValidationError):
        one_feature(sketch, extrusion('pad', 'outline', depth=depth))


@pytest.mark.parametrize('angle,axis', [(0, [(0, 0), (0, 1)]), (361, [(0, 0), (0, 1)]),
                                       (60, [(0, 1), (0, 1)]), (60, [(1e9 + 1, 0), (0, 1)])])
def test_non_xy_revolution_keeps_angle_and_axis_limits(angle, axis):
    sketch = dict(rectangle('wall', (0, 0), (10, 20)), plane='YZ')
    with pytest.raises(ValidationError):
        one_feature(sketch, {'id': 'turn', 'kind': 'revolve', 'boundary_id': 'outline', 'angle': angle, 'axis': axis})
