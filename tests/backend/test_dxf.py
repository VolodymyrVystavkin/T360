import io
import ezdxf
import pytest
from fastapi.testclient import TestClient
from app.main import app

pytestmark = pytest.mark.usefixtures('engineering_session')

client = TestClient(app)


def dxf_text(units=4):
    doc = ezdxf.new()
    doc.units = units
    space = doc.modelspace()
    space.add_line((0, 0), (100, 25))
    space.add_circle((50, 30), 10)
    space.add_arc((5, 5), 3, 30, 160)
    space.add_lwpolyline([(0, 0), (4, 0), (4, 4)], close=True)
    space.add_text('Unsupported annotation')
    output = io.StringIO()
    doc.write(output)
    return output.getvalue()


def test_import_export_geometry_and_warning():
    response = client.post('/api/v1/drawings/import-dxf', content=dxf_text())
    assert response.status_code == 200
    sketch = response.json()
    assert sketch['units'] == 'mm'
    assert len(sketch['entities']) == 4
    assert any('TEXT' in warning for warning in sketch['warnings'])
    exported = client.post('/api/v1/drawings/export-dxf', json=sketch)
    assert exported.status_code == 200
    model = ezdxf.read(io.StringIO(exported.text)).modelspace()
    assert model.query('LINE')[0].dxf.end == (100, 25, 0)
    assert model.query('CIRCLE')[0].dxf.radius == 10
    assert model.query('ARC')[0].dxf.end_angle == 160
    assert model.query('LWPOLYLINE')[0].closed


def test_unspecified_units_require_choice():
    sketch = client.post('/api/v1/drawings/import-dxf', content=dxf_text(0)).json()
    assert sketch['units'] is None
    assert client.post('/api/v1/drawings/export-dxf', json=sketch).status_code == 422


def test_bad_files_and_geometry():
    assert client.post('/api/v1/drawings/import-dxf', content='not dxf').status_code == 422
    assert client.post('/api/v1/drawings/import-dxf', content=b'x' * (5*1024*1024+1)).status_code == 413
    sketch = {'units': 'mm', 'entities': [{'id': 'a', 'type': 'circle', 'points': [[0, 0]], 'radius': -1}]}
    assert client.post('/api/v1/drawings/export-dxf', json=sketch).status_code == 422


def test_bulges_are_reported_not_flattened():
    doc = ezdxf.new()
    doc.modelspace().add_lwpolyline([(0, 0, 0, 0, 1), (10, 0, 0, 0, 0)])
    output = io.StringIO(); doc.write(output)
    result = client.post('/api/v1/drawings/import-dxf', content=output.getvalue()).json()
    assert result['entities'] == []
    assert any('bulges' in warning for warning in result['warnings'])


def test_empty_dxf_reports_no_drawing_entities():
    doc = ezdxf.new('R2010')
    doc.units = 6
    output = io.StringIO()
    doc.write(output)
    response = client.post('/api/v1/drawings/import-dxf', content=output.getvalue())
    assert response.status_code == 200
    result = response.json()
    assert result['entities'] == []
    assert result['units'] == 'm'
    assert 'no drawing entities' in result['warnings'][0]


def test_legacy_defaults_and_construction_round_trip():
    legacy = {'units': 'mm', 'entities': [
        {'id': 'construction-axis', 'type': 'line', 'points': [[0, 0], [25, 0]],
         'layer': 'Geometry', 'construction': True},
    ]}
    exported = client.post('/api/v1/drawings/export-dxf', json=legacy)
    assert exported.status_code == 200
    doc = ezdxf.read(io.StringIO(exported.text))
    assert not doc.audit().has_errors
    assert tuple(doc.modelspace().query('LINE')[0].dxf.end) == (25, 0, 0)
    restored = client.post('/api/v1/drawings/import-dxf', content=exported.text).json()
    assert restored['plane'] == 'XY'
    assert restored['entities'][0]['construction'] is True
    assert restored['entities'][0]['id'] == 'construction-axis'
    assert restored['entities'][0]['revision'] == 1
    legacy['plane'] = 'offset'
    assert client.post('/api/v1/drawings/export-dxf', json=legacy).status_code == 422


@pytest.mark.parametrize('plane', ['XY', 'XZ', 'YZ'])
def test_principal_plane_dxf_exports_local_geometry_dimensions_and_units(plane):
    from app.dxf.models import Sketch
    sketch = Sketch.model_validate({'plane': plane, 'units': 'mm', 'drawing_id': 'native-sheet',
        'entities': [
            {'id': 'shape', 'type': 'polyline', 'closed': True,
             'points': [[0, 0], [100, 0], [100, 40], [0, 40]]},
            {'id': 'gage', 'type': 'circle', 'points': [[28, 18]], 'radius': 10, 'revision': 6},
        ], 'annotations': [{
            'id': 'gage-dim', 'type': 'diameter', 'refs': ['gage'], 'units': 'mm', 'measured_value': 20,
            'placement': {'position': [52, 22], 'manual': True}, 'tolerance': {'plus': .10, 'minus': .05},
            'updated_at': '2026-01-01T00:00:00Z',
        }]})
    exported = client.post('/api/v1/drawings/export-dxf', json=sketch.model_dump(mode='json'))
    assert exported.status_code == 200, exported.text[:300]
    document = ezdxf.read(io.StringIO(exported.text))
    assert document.units == 4
    assert not document.audit().has_errors
    model = document.modelspace()
    assert tuple(model.query('CIRCLE')[0].dxf.center) == (28, 18, 0)
    assert tuple(model.query('LWPOLYLINE')[0].dxf.extrusion) == (0, 0, 1)
    assert list(model.query('LWPOLYLINE')[0].vertices()) == [(0, 0), (100, 0), (100, 40), (0, 40)]
    restored = client.post('/api/v1/drawings/import-dxf', content=exported.text).json()
    assert restored['plane'] == 'XY' and restored['units'] == 'mm'
    assert restored['drawing_id'] != sketch.drawing_id
    assert [(e['id'], e['revision']) for e in restored['entities']] == [('shape', 1), ('gage', 6)]
    annotation, = restored['annotations']
    assert annotation['id'] == 'gage-dim' and annotation['refs'] == ['gage']
    assert annotation['placement'] == {'position': [52, 22], 'manual': True, 'collision': False}
    assert annotation['measured_value'] == 20 and annotation['tolerance'] == {'plus': .10, 'minus': .05}


def test_nonplanar_geometry_is_reported_and_never_flattened_into_local_coordinates():
    doc = ezdxf.new()
    doc.units = 0
    model = doc.modelspace()
    model.add_line((0, 0), (5, 3))
    model.add_line((0, 0, 4), (8, 8, 4))
    model.add_circle((30, 40), 5, dxfattribs={'extrusion': (0, 1, 0)})
    model.add_line((5, 5), (8, 8), dxfattribs={'thickness': 1})
    model.add_circle((30, 40), 5, dxfattribs={'thickness': 2})
    model.add_lwpolyline([(0, 0), (4, 5)], dxfattribs={'const_width': 2})
    model.add_polyline2d([(0, 0), (3, 5)], dxfattribs={'default_start_width': 1})
    output = io.StringIO()
    doc.write(output)
    result = client.post('/api/v1/drawings/import-dxf', content=output.getvalue()).json()
    assert result['units'] is None
    assert [entity['points'] for entity in result['entities']] == [[[0, 0], [5, 3]]]
    assert {entry['entity_or_reason']: entry['count'] for entry in result['import_report']['unsupported']} == {
        'LINE non-XY plane': 1, 'CIRCLE non-XY plane': 1,
        'LINE nonzero thickness': 1, 'CIRCLE nonzero thickness': 1,
        'LWPOLYLINE bulges/widths': 1, 'POLYLINE nonplanar/bulges/widths': 1,
    }


def test_export_rejects_degenerate_lines_and_zero_sweep_arcs():
    for entity in [
        {'id': 'bad-line', 'type': 'line', 'points': [[2, 3], [2, 3]]},
        {'id': 'bad-arc', 'type': 'arc', 'points': [[0, 0]], 'radius': 10,
         'start_angle': 30, 'end_angle': 30},
    ]:
        response = client.post('/api/v1/drawings/export-dxf', json={'units': 'mm', 'entities': [entity]})
        assert response.status_code == 422


def test_finished_native_sketch_still_exports_and_invalid_lifecycle_is_rejected():
    from app.dxf.models import Sketch
    payload = {'units': 'mm', 'entities': [
        {'id': 'finished-circle', 'type': 'circle', 'points': [[10, 20]], 'radius': 25},
    ], 'edit_state': 'finished'}
    assert Sketch.model_validate(payload).edit_state == 'finished'
    assert Sketch.model_validate({'entities': []}).edit_state == 'editing'
    exported = client.post('/api/v1/drawings/export-dxf', json=payload)
    assert exported.status_code == 200
    doc = ezdxf.read(io.StringIO(exported.text))
    assert doc.modelspace().query('CIRCLE')[0].dxf.radius == 25
    payload['edit_state'] = 'invalid'
    assert client.post('/api/v1/drawings/export-dxf', json=payload).status_code == 422



def test_created_polyline_and_arc_round_trip_native_ids_revisions_and_units():
    sketch = {'units': 'in', 'entities': [
        {'id': 'outline-native', 'type': 'polyline', 'points': [[1.25, 2.5], [4.25, 2.5], [4.25, 6.5]],
         'closed': True, 'layer': 'Outline', 'revision': 4},
        {'id': 'arc-native', 'type': 'arc', 'points': [[20, 30]], 'radius': 5,
         'start_angle': 270, 'end_angle': 90, 'layer': 'Outline', 'revision': 2},
    ]}
    exported = client.post('/api/v1/drawings/export-dxf', json=sketch)
    assert exported.status_code == 200
    doc = ezdxf.read(io.StringIO(exported.text))
    assert not doc.audit().has_errors
    assert len(doc.modelspace().query('LWPOLYLINE')) == 1
    assert len(doc.modelspace().query('ARC')) == 1
    restored = client.post('/api/v1/drawings/import-dxf', content=exported.text)
    assert restored.status_code == 200
    result = restored.json()
    assert result['units'] == 'in'
    polyline, arc = result['entities']
    assert polyline['id'] == 'outline-native' and polyline['revision'] == 4
    assert polyline['closed'] is True and polyline['points'] == sketch['entities'][0]['points']
    assert polyline['segments'] == [dict(type='line', start_index=i, end_index=(i+1) % 3) for i in range(3)]
    assert arc['id'] == 'arc-native' and arc['revision'] == 2
    assert arc['radius'] == 5 and arc['points'] == [[20, 30]]
    assert arc['start_angle'] == 270 and arc['end_angle'] == 90
    assert all(e['layer'] == 'Outline' for e in result['entities'])


def test_open_polyline_export_and_repeated_dxf_closing_vertex():
    sketch = {'units': 'mm', 'entities': [{'id': 'p', 'type': 'polyline', 'points': [[0, 0], [10, 0], [10, 10]]}]}
    response = client.post('/api/v1/drawings/export-dxf', json=sketch)
    assert response.status_code == 200
    assert not ezdxf.read(io.StringIO(response.text)).modelspace().query('LWPOLYLINE')[0].closed
    doc = ezdxf.new(); doc.units = 4
    doc.modelspace().add_lwpolyline([(0, 0), (10, 0), (10, 10), (0, 0)], close=True)
    output = io.StringIO(); doc.write(output)
    response = client.post('/api/v1/drawings/import-dxf', content=output.getvalue())
    assert response.status_code == 200
    assert len(response.json()['entities'][0]['points']) == 3


def test_polyline_export_rejects_degenerate_segments_and_inconsistent_segment_metadata():
    for points, closed in [([[0, 0], [0, 0]], False), ([[0, 0], [1, 0]], True),
                           ([[0, 0], [1, 0], [0, 0]], True)]:
        response = client.post('/api/v1/drawings/export-dxf', json={'units': 'mm', 'entities': [
            {'id': 'p', 'type': 'polyline', 'points': points, 'closed': closed}]})
        assert response.status_code == 422
    response = client.post('/api/v1/drawings/export-dxf', json={'units': 'mm', 'entities': [
        {'id': 'p', 'type': 'polyline', 'points': [[0, 0], [10, 0]],
         'segments': [{'type': 'line', 'start_index': 1, 'end_index': 0}]}]})
    assert response.status_code == 422
