import pytest

from test_geometry import client, plate

pytestmark = pytest.mark.usefixtures('engineering_session')


def records():
    return [
        {'id': 'datum-record', 'kind': 'datum', 'entity_id': 'plate', 'label': 'A'},
        {'id': 'datum-frame', 'kind': 'datum_frame', 'name': 'Mounting', 'datum_ids': ['datum-record']},
        {'id': 'fcf', 'kind': 'feature_control', 'entity_id': 'circle', 'characteristic': 'position',
         'tolerance': .25, 'zone': 'diametrical', 'modifier': 'MMC', 'datum_frame_id': 'datum-frame'},
        {'id': 'reference-diameter', 'kind': 'dimension_designation', 'annotation_id': 'diameter',
         'designation': 'basic'},
    ]


def sketch_with_dimension():
    sketch = plate()
    sketch['annotations'] = [{'id': 'diameter', 'type': 'diameter', 'refs': ['circle'],
                              'measured_value': 40, 'units': 'mm'}]
    return sketch


def test_gdt_report_preserves_links_and_describes_validation_scope():
    sketch = sketch_with_dimension()
    proposed = records()
    response = client.post('/api/v1/annotations/validate', json={'sketch': sketch, 'gdt': proposed})
    assert response.status_code == 200, response.text
    report = response.json()
    assert report['layer'] == 'ASME Y14.5' and report['revision'] == 8
    assert report['annotations'] == proposed
    assert 'Bonus tolerance and envelope evaluation' in report['unsupported_checks']
    native = client.post('/api/v1/drawings/validate-native', json={**sketch, 'gdt': proposed})
    assert native.status_code == 200 and native.json()['gdt'] == proposed
    proposed[2]['characteristic'] = 'flatness'
    failure = client.post('/api/v1/annotations/validate', json={'sketch': sketch, 'gdt': proposed})
    assert failure.status_code == 422 and failure.json()['detail']['code'] == 'annotation_validation'
    missing = client.post('/api/v1/annotations/validate', json={'sketch': sketch, 'gdt': proposed[1:]})
    assert missing.status_code == 422


def test_dxf_round_trip_preserves_confirmed_feature_role_and_import_report():
    sketch = plate()
    sketch['entities'][1]['feature_role'] = 'hole'
    export = client.post('/api/v1/drawings/export-dxf', json=sketch)
    assert export.status_code == 200, export.text
    imported = client.post('/api/v1/drawings/import-dxf', content=export.content)
    assert imported.status_code == 200, imported.text
    result = imported.json()
    assert result['entities'][1]['id'] == 'circle' and result['entities'][1]['feature_role'] == 'hole'
    assert result['entities'][1]['layer'] == 'Drill'
    assert result['import_report'] == {'version': 'AC1024', 'original_insunits': 4, 'editable_entity_count': 2,
                                       'flattened_insert_count': 0, 'unsupported': []}
