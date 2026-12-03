from math import cos, pi, sin

import pytest
from fastapi.testclient import TestClient

from app.main import app

pytestmark = pytest.mark.usefixtures('engineering_session')

client = TestClient(app)


def plate(width=120, center=(60, 40), radius=20, *, vertices=None):
    return {
        'drawing_id': 'engineering-fixture', 'revision': 8, 'units': 'mm',
        'entities': [
            {'id': 'plate', 'type': 'polyline', 'closed': True, 'layer': 'Outline',
             'points': vertices or [(0, 0), (width, 0), (width, 80), (0, 80)]},
            {'id': 'circle', 'type': 'circle', 'layer': 'Drill', 'points': [center], 'radius': radius},
        ],
    }


def measure(sketch, kind, ids, **parameters):
    return client.post('/api/v1/geometry/measure', json={
        'sketch': sketch, 'recipe': {'kind': kind, 'entity_ids': ids, **parameters},
    })


@pytest.mark.parametrize('center,expected', [
    ((60, 40), (40, 40, 20, 20)),
    ((50, 40), (30, 50, 20, 20)),
])
def test_centered_and_offset_hole_clearances_and_provenance(center, expected):
    sketch = plate(center=center)
    for side, nominal in zip(('left', 'right', 'bottom', 'top'), expected):
        response = measure(sketch, 'boundary_clearance', ['circle'], boundary_id='plate', side=side)
        assert response.status_code == 200, response.text
        result = response.json()
        assert result['value'] == pytest.approx(nominal)
        assert result['containment'] == 'contained'
        assert result['drawing_id'] == sketch['drawing_id'] and result['drawing_revision'] == 8
        assert result['entity_ids'] == ['circle', 'plate']
        assert result['algorithm'] == 'axis-aligned-side-clearance'
        assert result['units'] == 'mm'
        assert len(result['path']) == 2
        assert result['id'] == measure(sketch, 'boundary_clearance', ['circle'],
                                      boundary_id='plate', side=side).json()['id']


def test_oversized_and_partly_outside_holes_are_reported_even_for_a_positive_selected_side():
    sketch = plate(width=38, center=(19, 40), radius=20.5)
    result = measure(sketch, 'boundary_clearance', ['circle'], boundary_id='plate').json()
    assert result['value'] == pytest.approx(-1.5)
    assert result['containment'] == 'violated'
    top = measure(sketch, 'boundary_clearance', ['circle'], boundary_id='plate', side='top').json()
    assert top['value'] == pytest.approx(19.5)
    assert top['containment'] == 'violated'


def test_recognition_keeps_circle_roles_and_reports_multiple_possible_profiles():
    sketch = plate()
    sketch['entities'].extend([
        {'id': 'axis', 'type': 'circle', 'construction': True, 'points': [(10, 10)], 'radius': 1},
        {'id': 'mark', 'type': 'circle', 'feature_role': 'reference', 'points': [(10, 10)], 'radius': 1},
        {'id': 'outside', 'type': 'circle', 'points': [(130, 0)], 'radius': 1},
    ])

    def features():
        response = client.post('/api/v1/geometry/inspect', json=sketch)
        assert response.status_code == 200, response.text
        return {record['id']: record for record in response.json()['features']}

    result = features()
    assert result['plate']['kind'] == 'plate_boundary'
    assert result['circle']['kind'] == 'hole_candidate'
    assert result['circle']['boundary_ids'] == ['plate']
    assert result['circle']['diameter'] == 40
    assert result['axis']['kind'] == 'construction_circle'
    assert result['mark']['kind'] == 'reference'
    assert result['outside']['kind'] == 'circle_geometry'
    sketch['entities'].append({**sketch['entities'][0], 'id': 'nested',
                               'points': [(10, 10), (110, 10), (110, 70), (10, 70)]})
    assert features()['circle']['kind'] == 'circle_geometry'
    sketch['entities'][1]['feature_role'] = 'hole'
    assert features()['circle']['kind'] == 'confirmed_hole'
    assert features()['circle']['id'] == result['circle']['id']


def test_rotated_and_concave_boundary_distances_use_actual_edges():
    angle = pi/4

    def rot(point):
        x, y = point
        return x*cos(angle) - y*sin(angle), x*sin(angle) + y*cos(angle)

    sketch = plate(center=rot((50, 40)), vertices=[rot(p) for p in [(0, 0), (120, 0), (120, 80), (0, 80)]])
    result = measure(sketch, 'boundary_clearance', ['circle'], boundary_id='plate').json()
    assert result['containment'] == 'contained'
    assert result['value'] == pytest.approx(20)
    assert result['algorithm'] == 'polygon-ray-test-and-finite-edge-distance'
    response = measure(sketch, 'boundary_clearance', ['circle'], boundary_id='plate', side='left')
    assert response.json()['detail']['code'] == 'invalid_side'
    concave = plate(center=(80, 80), radius=5, vertices=[(0, 0), (100, 0), (100, 40), (40, 40), (40, 100), (0, 100)])
    result = measure(concave, 'boundary_clearance', ['circle'], boundary_id='plate').json()
    assert result['containment'] == 'violated'
    assert result['value'] == pytest.approx(-45)


def test_four_line_rectangle_and_explicit_circular_boundary():
    sketch = plate()
    points = sketch['entities'].pop(0)['points']
    sketch['entities'].extend({'id': f'edge-{i}', 'type': 'line', 'points': [p, points[(i+1) % 4]]}
                              for i, p in enumerate(points))
    first = client.post('/api/v1/geometry/inspect', json=sketch).json()['features'][0]
    assert first['kind'] == 'plate_boundary' and first['axis_aligned']
    sketch['entities'].reverse()
    assert client.post('/api/v1/geometry/inspect', json=sketch).json()['features'][0]['id'] == first['id']
    result = measure(sketch, 'boundary_clearance', ['circle'], boundary_id=first['id']).json()
    assert len(result['entity_ids']) == 5
    assert result['value'] == pytest.approx(20)
    circular = plate(center=(55, 60), radius=5)
    circular['entities'][0] = {'id': 'plate', 'type': 'circle', 'feature_role': 'boundary',
                               'points': [(50, 60)], 'radius': 30}
    assert measure(circular, 'boundary_clearance', ['circle'], boundary_id='plate').json()['value'] == 20


def test_projections_minimum_segment_gap_and_analytic_arc_bounds():
    sketch = plate()
    sketch['entities'].extend([
        {'id': 'a', 'type': 'line', 'points': [[0, 0], [6, 6]]},
        {'id': 'b', 'type': 'line', 'points': [[0, 6], [6, 0]]},
        {'id': 'arc', 'type': 'arc', 'points': [[0, 0]], 'radius': 5, 'start_angle': 0, 'end_angle': 90},
    ])
    assert measure(sketch, 'point_distance', ['a', 'a'], point_indices=[0, 1]).json()['value'] == pytest.approx(6*2**0.5)
    assert measure(sketch, 'horizontal', ['a', 'b'], point_indices=[0, 1]).json()['value'] == 6
    result = measure(sketch, 'line_clearance', ['a', 'b']).json()
    assert result['value'] == 0 and result['path'] == [[3, 3], [3, 3]]
    assert measure(sketch, 'angle', ['a', 'b']).json()['value'] == 90
    assert measure(sketch, 'bounding_width', ['arc']).json()['value'] == pytest.approx(5)
    assert measure(sketch, 'radius', ['missing']).json()['detail']['code'] == 'missing_geometry'
