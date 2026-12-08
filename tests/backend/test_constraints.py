from copy import deepcopy
from math import atan2, degrees

import pytest
from fastapi.testclient import TestClient

from app.main import app

pytestmark = pytest.mark.usefixtures('engineering_session')

client = TestClient(app)


def solve(sketch, constraints=(), **options):
    response = client.post('/api/v1/sketches/solve', json={
        'sketch': sketch, 'constraints': list(constraints), **options,
    })
    assert response.status_code == 200, response.text
    return response.json()


def line(id, points):
    return {'id': id, 'type': 'line', 'points': points}


@pytest.mark.parametrize('plane', ['XY', 'XZ', 'YZ'])
def test_driving_rectangle_updates_width_without_moving_unrelated_geometry(plane):
    profile = {'id': 'rectangle', 'type': 'polyline', 'closed': True,
               'points': [[20, 30], [140, 30], [140, 110], [20, 110]], 'revision': 2}
    center = {'id': 'unrelated-circle', 'type': 'circle', 'points': [[80, 70]], 'radius': 20}
    sketch = {'entities': [profile, center], 'units': 'mm', 'plane': plane}
    initial = solve(sketch, rectangle_id='rectangle')
    assert initial['status'] == 'underconstrained'
    assert initial['degrees_of_freedom'] == 3
    assert initial['changed_entities'] == []
    assert solve({**sketch, 'entities': [profile]}, rectangle_id='rectangle')['status'] == 'fully_constrained'
    sketch['constraints'] = deepcopy(initial['constraints'])
    width = next(c for c in initial['constraints'] if c['label'] == 'Width')
    width['value'] = 155
    solved = solve(sketch, initial['constraints'])
    assert solved['status'] == 'underconstrained' and solved['residual'] < 1e-7
    shape, = solved['changed_entities']
    assert shape['id'] == profile['id'] and shape['revision'] == 3
    for actual, expected in zip(shape['points'], [(20, 30), (175, 30), (175, 110), (20, 110)]):
        assert actual == pytest.approx(expected, abs=1e-7)
    replay = solve({**sketch, 'entities': [shape, center], 'constraints': solved['constraints']}, solved['constraints'])
    assert replay['changed_entities'] == []


def test_redundant_conflicting_and_unsatisfiable_constraints_do_not_move_other_geometry():
    sketch = {'entities': [line('a', [[0, 0], [10, 2]])], 'units': 'mm'}
    a, b = {'entity_id': 'a', 'vertex': 0}, {'entity_id': 'a', 'vertex': 1}
    dim = {'id': 'drive', 'kind': 'horizontal_distance', 'refs': [a, b], 'value': 10}
    report = solve(sketch, [dim, {**dim, 'id': 'duplicate'}])
    assert report['status'] == 'overconstrained'
    assert report['redundant_ids'] == ['duplicate']
    conflict = solve(sketch, [dim, {**dim, 'id': 'different', 'value': 12}])
    assert conflict['status'] == 'conflicting'
    assert conflict['conflicting_ids'] == ['drive', 'different'] and not conflict['changed_entities']
    fixed = {'id': 'lock', 'kind': 'fixed', 'refs': [{'entity_id': 'a'}]}
    failed = solve(sketch, [fixed, {**dim, 'value': 12}])
    assert failed['status'] == 'unsatisfiable' and not failed['changed_entities']


@pytest.mark.parametrize('plane', ['XY', 'XZ', 'YZ'])
def test_perpendicular_concentric_and_radius_use_supported_subgeometry(plane):
    sketch = {'units': 'mm', 'plane': plane, 'entities': [
        line('axis', [[0, 0], [10, 0]]), line('leg', [[5, 0], [7, 8]]),
        {'id': 'outer', 'type': 'circle', 'points': [[20, 20]], 'radius': 4},
        {'id': 'inner', 'type': 'circle', 'points': [[21, 20]], 'radius': 2},
    ]}
    constraints = [
        {'id': 'axis-fixed', 'kind': 'fixed', 'refs': [{'entity_id': 'axis'}]},
        {'id': 'leg-square', 'kind': 'perpendicular', 'refs': [{'entity_id': 'axis'}, {'entity_id': 'leg'}]},
        {'id': 'outer-fixed', 'kind': 'fixed', 'refs': [{'entity_id': 'outer'}]},
        {'id': 'same-axis', 'kind': 'concentric', 'refs': [{'entity_id': 'inner'}, {'entity_id': 'outer'}]},
        {'id': 'size', 'kind': 'radius', 'refs': [{'entity_id': 'inner'}], 'value': 3},
    ]
    result = solve(sketch, constraints)
    assert result['status'] == 'underconstrained'
    changed = {e['id']: e for e in result['changed_entities']}
    assert changed.keys() == {'leg', 'inner'}
    assert changed['leg']['points'][1][0] == pytest.approx(changed['leg']['points'][0][0], abs=1e-7)
    assert changed['inner']['points'][0] == pytest.approx([20, 20])
    assert changed['inner']['radius'] == pytest.approx(3)


@pytest.mark.parametrize('plane', ['XY', 'XZ', 'YZ'])
def test_parallel_angular_and_tangent_constraints_use_sketch_coordinates(plane):
    sketch = {'units': 'mm', 'plane': plane, 'entities': [
        line('axis', [[0, 0], [15, 0]]), line('rail', [[0, 12], [15, 13]]),
        line('slope', [[0, 0], [8, 4]]),
        {'id': 'circle', 'type': 'circle', 'points': [[10, 5]], 'radius': 3},
    ]}
    axis = {'entity_id': 'axis'}
    circle = {'entity_id': 'circle'}
    result = solve(sketch, [
        {'id': 'fixed-axis', 'kind': 'fixed', 'refs': [axis]},
        {'id': 'rail-parallel', 'kind': 'parallel', 'refs': [axis, {'entity_id': 'rail'}]},
        {'id': 'slope-angle', 'kind': 'angle', 'refs': [axis, {'entity_id': 'slope'}], 'value': 45},
        {'id': 'circle-tangent', 'kind': 'tangent', 'refs': [axis, circle]},
        {'id': 'circle-radius', 'kind': 'radius', 'refs': [circle], 'value': 3},
    ])
    assert result['status'] == 'underconstrained' and result['residual'] < 1e-7
    changed = {entity['id']: entity for entity in result['changed_entities']}
    assert changed.keys() == {'rail', 'slope', 'circle'}
    rail_start, rail_end = changed['rail']['points']
    assert rail_start[1] == pytest.approx(rail_end[1], abs=1e-7)
    (u1, v1), (u2, v2) = changed['slope']['points']
    assert degrees(atan2(v2 - v1, u2 - u1)) == pytest.approx(45, abs=1e-7)
    assert changed['circle']['points'][0][1] == pytest.approx(3, abs=1e-7)
    assert changed['circle']['radius'] == pytest.approx(3, abs=1e-7)


@pytest.mark.parametrize('plane', ['XY', 'XZ', 'YZ'])
@pytest.mark.parametrize('kind,constraint,target', [('circle', 'diameter', 30), ('arc', 'radius', 15)])
def test_a_radial_size_edit_preserves_free_center_and_arc_angles(plane, kind, constraint, target):
    profile = {'id': 'hole', 'type': kind, 'points': [[50, 30]], 'radius': 10, 'start_angle': 17, 'end_angle': 147}
    result = solve({'units': 'mm', 'plane': plane, 'entities': [profile]}, [
        {'id': 'size', 'kind': constraint, 'refs': [{'entity_id': 'hole'}], 'value': target},
    ])
    changed, = result['changed_entities']
    assert changed['radius'] == pytest.approx(15, abs=1e-8)
    assert changed['points'] == [[50, 30]]
    assert (changed['start_angle'], changed['end_angle']) == (17, 147)
