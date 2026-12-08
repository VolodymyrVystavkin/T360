from math import pi

import pytest
from fastapi.testclient import TestClient

from app.main import app
from app.solid_kernel import build_preview, replay
from app.solid_models import ModelRequest

pytestmark = pytest.mark.usefixtures('engineering_session')

client = TestClient(app)


def sketch(units='mm'):
    return {'drawing_id': 'solid-fixture', 'revision': 5, 'units': units, 'entities': [
        {'id': 'profile', 'type': 'polyline', 'closed': True, 'points': [[0, 0], [10, 0], [10, 5], [0, 5]]},
        {'id': 'drill', 'type': 'circle', 'points': [[4, 3]], 'radius': 1},
        {'id': 'overlap', 'type': 'polyline', 'closed': True, 'points': [[5, 0], [15, 0], [15, 5], [5, 5]]},
    ]}


def extrusion(id='plate', boundary='profile', **params):
    return {'id': id, 'kind': 'extrude', 'boundary_id': boundary, 'depth': 2, **params}


def test_exact_extrusion_and_separate_mesh_then_step_round_trip():
    request = {'sketch': sketch(), 'features': [extrusion(hole_ids=['drill'])]}
    response = client.post('/api/v1/solids/model', json=request)
    assert response.status_code == 200, response.text
    result = response.json()
    body = result['features'][0]
    assert body['id'] == 'plate' and body['entity_ids'] == ['profile', 'drill']
    assert body['volume'] == pytest.approx(100 - 2*pi)
    assert body['maximum'] == pytest.approx([10, 5, 2])
    assert result['revision'] == 5 and result['unit'] == 'mm'
    assert result['faces'] and result['faces'][0]['triangles']
    assert result['edges'] and all(edge['length'] > 0 for edge in result['edges'])
    step = client.post('/api/v1/solids/export-step', json=request)
    assert step.status_code == 200, step.text
    assert step.content.startswith(b'ISO-10303-21;')
    imported = client.post('/api/v1/solids/import-step', content=step.content)
    assert imported.status_code == 200, imported.text
    assert imported.json()['features'][0]['volume'] == pytest.approx(body['volume'], rel=1e-6)
    assert client.post('/api/v1/solids/import-step', content=b'drawing').status_code == 422


@pytest.mark.parametrize('kind,expected', [('union', 150), ('subtract', 50), ('intersect', 50)])
def test_boolean_operations_have_expected_exact_volume(kind, expected):
    request = ModelRequest(sketch=sketch(), features=[
        extrusion(), extrusion('tool', 'overlap'),
        {'id': 'result', 'kind': kind, 'base_id': 'plate', 'tool_id': 'tool'},
    ])
    solids, summary = replay(request)
    assert solids['result'].is_valid
    assert summary[-1].volume == pytest.approx(expected)
    assert summary[-1].parent_ids == ['plate', 'tool']


def test_revolve_hole_and_edge_finish_use_kernel_geometry():
    profile = sketch()
    cases = [
        ({'id': 'revolved', 'kind': 'revolve', 'boundary_id': 'profile',
          'axis': [[0, 0], [0, 1]], 'angle': 360}, pi*10**2*5),
        ({'id': 'cut', 'kind': 'hole', 'base_id': 'plate', 'circle_id': 'drill'}, 100-2*pi),
    ]
    for feature, volume in cases:
        request = ModelRequest(sketch=profile, features=[extrusion(), feature])
        assert replay(request)[1][-1].volume == pytest.approx(volume)
    base = build_preview(ModelRequest(sketch=profile, features=[extrusion()]))
    edge = next(edge for edge in base.edges if edge.length == pytest.approx(10))
    for kind in ('fillet', 'chamfer'):
        feature = {'id': kind, 'kind': kind, 'base_id': 'plate', 'edge_id': edge.id, 'size': .5}
        assert replay(ModelRequest(sketch=profile, features=[extrusion(), feature]))[1][-1].volume < 100


def test_kernel_converts_inches_and_rejects_profiles_crossing_revolve_axis():
    result = build_preview(ModelRequest(sketch=sketch('in'), features=[extrusion()]))
    assert result.features[0].volume == pytest.approx(100*25.4**3)
    request = {'sketch': sketch(), 'features': [
        {'id': 'bad', 'kind': 'revolve', 'boundary_id': 'profile', 'axis': [[2, 0], [2, 1]], 'angle': 360},
    ]}
    response = client.post('/api/v1/solids/model', json=request)
    assert response.status_code == 422 and response.json()['detail']['code'] == 'profile_crosses_axis'


def rectangle(drawing_id, low, high, scale=1):
    x0, y0 = low
    x1, y1 = high
    return {'drawing_id': drawing_id, 'revision': 1, 'units': 'mm', 'entities': [
        {'id': 'outline', 'type': 'polyline', 'closed': True,
         'points': [[x/scale, y/scale] for x, y in [(x0, y0), (x1, y0), (x1, y1), (x0, y1)]]},
    ]}


def part(sketches, features, **settings):
    return {'schema_version': 2, 'document_id': 'test-part', 'document_revision': 8, 'units': 'mm',
            'sketches': sketches, 'features': [{'sketch_id': owner, 'recipe': recipe} for owner, recipe in features],
            **settings}


def plate_request(width=100, diameter=20, center=(50, 30), scale=1):
    base = rectangle('base', (0, 0), (width, 60), scale)
    drill = {'drawing_id': 'drill', 'revision': 2, 'units': 'mm', 'entities': [
        {'id': 'outline', 'type': 'circle', 'points': [[value/scale for value in center]], 'radius': diameter/2/scale},
    ]}
    request = part([base, drill], [
        ('base', {**extrusion('pad', 'outline'), 'depth': 10/scale}),
        ('drill', {'id': 'cut', 'kind': 'hole', 'base_id': 'pad', 'circle_id': 'outline'}),
    ])
    if scale != 1:
        request['units'] = base['units'] = drill['units'] = 'in'
    return request


@pytest.mark.parametrize('endpoint', ['model', 'export-step'])
@pytest.mark.parametrize('plane,center,length', [('XZ', (50, 5), 60), ('YZ', (30, 5), 100)])
def test_part_worker_replays_and_exports_the_selected_non_xy_hole(plane, center, length, endpoint):
    request = plate_request(center=center, diameter=4)
    request['sketches'][1]['plane'] = plane
    request['display_id'] = 'cut'
    result = client.post(f'/api/v1/solids/{endpoint}', json=request)
    assert result.status_code == 200, result.text
    if endpoint == 'export-step':
        result = client.post('/api/v1/solids/import-step', content=result.content)
        assert result.status_code == 200, result.text
    else:
        model = result.json()
        assert model['display_id'] == 'cut'
        assert model['source_sketches'] == [{'drawing_id': 'base', 'revision': 1}, {'drawing_id': 'drill', 'revision': 2}]
        assert model['features'][-1]['sketch_id'] == 'drill'
    body = result.json()['features'][-1]
    assert body['volume'] == pytest.approx(60_000 - 4*pi*length, rel=1e-8, abs=1e-5)
    assert body['minimum'] == pytest.approx([0, 0, 0], rel=0, abs=1e-7)
    assert body['maximum'] == pytest.approx([100, 60, 10], rel=0, abs=1e-7)


@pytest.mark.parametrize('endpoint', ['model', 'export-step'])
@pytest.mark.parametrize('plane', ['XZ', 'YZ'])
def test_legacy_model_request_keeps_the_xy_wire_contract(plane, endpoint):
    request = {'sketch': {**sketch(), 'plane': plane}, 'features': [extrusion()]}
    response = client.post(f'/api/v1/solids/{endpoint}', json=request)
    assert response.status_code == 422, response.text
    assert any(issue['loc'][-1] == 'plane' and issue['type'] == 'literal_error' for issue in response.json()['detail'])


@pytest.mark.parametrize('width,diameter,volume', [
    (100, 20, 56858.407346), (120, 20, 68858.407346), (120, 30, 64931.416529),
])
def test_cross_sketch_hole_regenerates_after_either_source_changes(width, diameter, volume):
    response = client.post('/api/v1/solids/model', json=plate_request(width, diameter))
    assert response.status_code == 200, response.text
    result = response.json()
    assert result['schema_version'] == 2
    assert (result['document_id'], result['document_revision']) == ('test-part', 8)
    assert result['drawing_id'] is None and result['revision'] is None
    assert result['source_sketches'] == [{'drawing_id': 'base', 'revision': 1}, {'drawing_id': 'drill', 'revision': 2}]
    assert result['display_id'] == 'cut'
    pad, cut = result['features']
    assert pad['volume'] == pytest.approx(width * 60 * 10, rel=1e-8, abs=1e-5)
    assert cut['volume'] == pytest.approx(volume, rel=1e-8, abs=1e-5)
    assert cut['maximum'] == pytest.approx([width, 60, 10], abs=1e-7)
    assert cut['surface_area'] > 0 and result['faces'] and result['edges']
    assert (pad['sketch_id'], cut['sketch_id']) == ('base', 'drill')
    assert cut['parent_ids'] == ['pad'] and pad['entity_ids'] == cut['entity_ids'] == ['outline']


@pytest.mark.parametrize('kind,left,right,expected', [
    ('subtract', ((0, 0), (100, 60)), ((40, 20), (60, 40)), [60_000, 4_000, 56_000]),
    ('union', ((0, 0), (40, 30)), ((20, 0), (60, 30)), [12_000, 12_000, 18_000]),
    ('intersect', ((0, 0), (40, 30)), ((20, 0), (60, 30)), [12_000, 12_000, 6_000]),
])
def test_cross_sketch_booleans_follow_global_order(kind, left, right, expected):
    from app.solid_models import PartModelRequest
    request = part([rectangle('left', *left), rectangle('right', *right)], [
        ('left', {**extrusion('base', 'outline'), 'depth': 10}),
        ('right', {**extrusion('tool', 'outline'), 'depth': 10}),
        ('left', {'id': 'result', 'kind': kind, 'base_id': 'base', 'tool_id': 'tool'}),
    ])
    shapes, results = replay(PartModelRequest.model_validate(request))
    assert list(shapes) == ['base', 'tool', 'result']
    assert [result.sketch_id for result in results] == ['left', 'right', 'left']
    assert results[-1].parent_ids == ['base', 'tool']
    assert [result.volume for result in results] == pytest.approx(expected, rel=1e-8, abs=1e-5)


def test_part_step_export_uses_exact_selected_result_and_converts_units():
    from app.solid_models import PartModelRequest
    scaled = plate_request(scale=25.4)
    model = build_preview(PartModelRequest.model_validate(scaled))
    assert model.features[-1].volume == pytest.approx(56858.407346, rel=1e-8, abs=1e-5)
    scaled['display_id'] = 'pad'
    step = client.post('/api/v1/solids/export-step', json=scaled)
    assert step.status_code == 200, step.text
    imported = client.post('/api/v1/solids/import-step', content=step.content)
    assert imported.status_code == 200, imported.text
    result = imported.json()
    assert 'schema_version' not in result and result['drawing_id'] is None
    assert result['features'][0]['volume'] == pytest.approx(60000, rel=1e-8, abs=1e-5)


def test_legacy_and_part_requests_replay_identically():
    from app.solid_models import PartModelRequest
    native = sketch()
    recipes = [extrusion(hole_ids=['drill'])]
    canon = part([native], [(native['drawing_id'], recipe) for recipe in recipes])
    legacy = build_preview(ModelRequest(sketch=native, features=recipes)).model_dump()
    result = build_preview(PartModelRequest.model_validate(canon)).model_dump()
    assert all(result[key] == legacy[key] for key in ['display_id', 'faces', 'edges'])
    assert {key: value for key, value in result['features'][0].items() if key != 'sketch_id'} == legacy['features'][0]


@pytest.mark.parametrize('mutation', ['mixed', 'schema', 'duplicate-sketch', 'missing-owner', 'feature-order',
                                     'duplicate-feature', 'same-operands', 'missing-display', 'mismatched-units',
                                     'missing-sketch-id', 'too-many-sketches', 'too-many-entities'])
def test_part_model_rejects_invalid_requests_before_replay(mutation):
    request = plate_request()
    base, tool = request['features']
    if mutation == 'mixed':
        request['sketch'] = sketch()
    elif mutation == 'schema':
        request['schema_version'] = 3
    elif mutation == 'duplicate-sketch':
        request['sketches'][1]['drawing_id'] = 'base'
    elif mutation == 'missing-owner':
        tool['sketch_id'] = 'missing'
    elif mutation == 'feature-order':
        request['features'].reverse()
    elif mutation == 'duplicate-feature':
        tool['recipe']['id'] = base['recipe']['id']
    elif mutation == 'same-operands':
        tool['recipe'] = {'id': 'cut', 'kind': 'subtract', 'base_id': 'pad', 'tool_id': 'pad'}
    elif mutation == 'missing-display':
        request['display_id'] = 'missing'
    elif mutation == 'mismatched-units':
        request['sketches'][1]['units'] = 'in'
    elif mutation == 'missing-sketch-id':
        del request['sketches'][1]['drawing_id']
    elif mutation == 'too-many-sketches':
        request['sketches'] += [{'drawing_id': str(i), 'units': 'mm', 'entities': []} for i in range(31)]
    else:
        request['sketches'][0]['entities'] += [
            {'id': str(i), 'type': 'line', 'points': [[1, 1], [2, 2]]} for i in range(9999)
        ]
    assert client.post('/api/v1/solids/model', json=request).status_code == 422


@pytest.mark.parametrize('problem,code,owner,feature_id', [
    ('boundary', 'invalid_boundary', 'base', 'pad'),
    ('circle', 'invalid_hole_circle', 'drill', 'cut'),
    ('location', 'hole_misses_solid', 'drill', 'cut'),
    ('edge', 'unresolved_edge', 'base', 'finish'),
])
def test_part_regeneration_identifies_failed_feature_and_source(problem, code, owner, feature_id):
    request = plate_request()
    if problem == 'boundary':
        request['features'][0]['recipe']['boundary_id'] = 'missing'
    elif problem == 'circle':
        request['sketches'][1]['entities'] = []
    elif problem == 'location':
        request['sketches'][1]['entities'][0]['points'] = [[500, 500]]
    else:
        request['features'].append({'sketch_id': 'base', 'recipe': {
            'id': 'finish', 'kind': 'fillet', 'base_id': 'cut', 'edge_id': 'missing', 'size': 1,
        }})
    response = client.post('/api/v1/solids/model', json=request)
    assert response.status_code == 422, response.text
    detail = response.json()['detail']
    assert (detail['code'], detail['sketch_id'], detail['feature_id']) == (code, owner, feature_id)
    assert detail['message']


def test_model_and_export_bound_canonical_payload_before_worker():
    request = plate_request()
    request['sketches'][0]['warnings'] = ['x' * (5 * 1024 * 1024)]
    for operation in ('model', 'export-step'):
        response = client.post('/api/v1/solids/' + operation, json=request)
        assert response.status_code == 413
        assert response.json()['detail']['code'] == 'part_size_limit'
