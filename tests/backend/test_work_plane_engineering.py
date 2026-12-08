"""Local engineering measurements stay equivalent in each principal frame."""
from math import sqrt
import pytest

from app.cad_analysis import Calculation, calculate, extract
from app.dxf.models import Sketch
from app.measurements import MeasurementGeometry, MeasurementRequest


def test_intrinsic_cad_stack_signatures_and_seeded_tolerance_results_are_plane_independent():
    entities = [{'id': 'gage', 'type': 'circle', 'layer': 'Geometry', 'points': [[8, 11]], 'radius': 10}]
    for id, length in [('housing', 50), ('shaft', 30), ('spacer', 19.5)]:
        entities.append({'id': id, 'type': 'line', 'layer': 'Geometry', 'points': [[0, 0], [length, 0]]})
    signatures, measurements, results = [], [], []
    for plane in ['XY', 'XZ', 'YZ']:
        sketch = Sketch.model_validate({'drawing_id': plane.lower(), 'revision': 7, 'plane': plane,
                                        'units': 'mm', 'entities': entities})
        source = extract(sketch)
        assert (source.drawing_id, source.revision) == (plane.lower(), 7)
        features = {feature.id: feature for feature in source.features}
        measurements.append(features['gage:diameter'].nominal)
        signatures.append({id: feature.signature for id, feature in features.items()})
        recipe = MeasurementRequest.model_validate({'sketch': sketch,
                 'recipe': {'kind': 'diameter', 'entity_ids': ['gage']}}).recipe
        assert MeasurementGeometry(sketch, recipe).measure().value == 20

        terms = [{'feature_id': id + ':length', 'signature': features[id + ':length'].signature,
                  'name': id.title(), 'plus': tolerance, 'minus': tolerance, 'coefficient': sign}
                 for id, tolerance, sign in [('housing', .20, 1), ('shaft', .10, -1), ('spacer', .05, -1)]]
        calculation = Calculation(sketch=sketch, revision=7, terms=terms, units='mm',
                                  automatic_relationship=True, statistics=True,
                                  lower_spec=.30, upper_spec=.70, samples=10_000, seed=42)
        result = calculate(calculation)
        assert result['drawing_id'] == sketch.drawing_id and result['revision'] == 7
        assert calculate(calculation) == result
        results.append(result['result'])

    assert measurements == [20, 20, 20]
    assert signatures[0] == signatures[1] == signatures[2]
    assert results[0] == results[1] == results[2]
    result = results[0]
    assert result['nominal'] == pytest.approx(.50)
    assert result['worst_case']['lower'] == pytest.approx(.15)
    assert result['worst_case']['upper'] == pytest.approx(.85)
    assert result['rss']['half_width'] == pytest.approx(sqrt(.0525))
    monte_carlo = result['monte_carlo']
    assert (monte_carlo['samples'], monte_carlo['seed'], monte_carlo['invalid_samples']) == (10_000, 42, 0)
    assert monte_carlo['accepted_samples'] == 8653 and monte_carlo['yield_percent'] == 86.53
    assert any('independent uniform' in line for line in result['insights'])
