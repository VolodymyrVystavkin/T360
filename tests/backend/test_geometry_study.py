import pytest

from test_geometry import client, plate

pytestmark = pytest.mark.usefixtures('engineering_session')


def variation(parameter, minimum, maximum):
    return {'entity_id': 'circle', 'parameter': parameter, 'distribution': {
        'kind': 'uniform', 'minimum': minimum, 'maximum': maximum,
    }}


def test_2d_clearance_seeded_yield_matches_uniform_analytic_probability():
    request = {
        'sketch': plate(center=(50, 40)),
        'recipe': {'kind': 'boundary_clearance', 'entity_ids': ['circle'], 'boundary_id': 'plate', 'side': 'left'},
        'variations': [variation('center_x', -2, 2), variation('center_y', -9, 9)],
        'lower_spec': 29, 'upper_spec': 31, 'samples': 80000, 'seed': 17,
    }
    response = client.post('/api/v1/geometry/study', json=request)
    assert response.status_code == 200, response.text
    result = response.json()
    assert result == client.post('/api/v1/geometry/study', json=request).json()
    assert result['measurement']['value'] == 30
    assert result['valid'] == 80000 and result['invalid'] == 0
    assert result['yield_percent'] == pytest.approx(50, abs=0.6)
    assert result['accepted'] + result['out_of_spec'] == result['valid']


def test_geometry_validity_and_interference_are_separate():
    request = {
        'sketch': plate(width=38, center=(19, 40), radius=20.5),
        'recipe': {'kind': 'boundary_clearance', 'entity_ids': ['circle'], 'boundary_id': 'plate', 'side': 'top'},
        'variations': [variation('diameter', -82, 0)],
        'lower_spec': 0, 'samples': 40000, 'seed': 4,
    }
    response = client.post('/api/v1/geometry/study', json=request)
    assert response.status_code == 200, response.text
    result = response.json()
    assert result['invalid']/result['samples'] == pytest.approx(.5, abs=.01)
    assert result['interfering']/result['valid'] == pytest.approx(3/41, abs=.01)
    assert result['out_of_spec'] == 0
    assert result['yield_percent'] == pytest.approx(100 * 38/41, abs=1)
    request['variations'] = [variation('diameter', -90, -82)]
    all_invalid = client.post('/api/v1/geometry/study', json=request).json()
    assert all_invalid['valid'] == 0 and all_invalid['yield_percent'] is None


def test_correlated_2d_datum_study_recomputes_radial_displacement():
    sketch = plate()
    sketch['entities'].append({'id': 'datum', 'type': 'circle', 'points': [[20, 20]], 'radius': 5})
    request = {
        'sketch': sketch,
        'recipe': {'kind': 'position_offset', 'entity_ids': ['circle', 'datum'], 'datum_offset': [40, 20]},
        'variations': [{'entity_id': 'circle', 'parameter': p, 'distribution': {
            'kind': 'normal', 'mean': 0, 'standard_deviation': 1}}
            for p in ('center_x', 'center_y')],
        'correlation': [[1, 1], [1, 1]], 'upper_spec': 2**.5, 'seed': 17, 'samples': 75000,
    }
    response = client.post('/api/v1/geometry/study', json=request)
    assert response.status_code == 200, response.text
    assert response.json()['yield_percent'] == pytest.approx(68.27, abs=.6)
    request['correlation'][0][1] = -.5
    assert client.post('/api/v1/geometry/study', json=request).status_code == 422
