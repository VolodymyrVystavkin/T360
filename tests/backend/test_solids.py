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
