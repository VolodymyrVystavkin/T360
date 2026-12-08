import json
from pathlib import Path

import numpy as np
from pint import UnitRegistry
from pydantic import ValidationError
import pytest

from app.dxf.models import Sketch
from app.work_planes import (
    create_kernel_plane, get_work_plane_frame, is_work_plane, local_to_world, local_to_world_direction,
    world_to_local, world_to_local_direction,
)

REFERENCE = json.loads((Path(__file__).resolve().parents[1] / 'fixtures' / 'step-08-work-planes.json').read_text())
PLANES = tuple(REFERENCE['frames'])
UNITS = UnitRegistry()


def assert_point(actual, expected, scale=1):
    for value, target in zip(actual, expected, strict=True):
        assert abs(value - target) * scale <= 1e-9 + 1e-12 * abs(target * scale)


@pytest.mark.parametrize('plane', PLANES)
def test_basis_matches_shared_right_handed_orthonormal_fixture(plane):
    frame = get_work_plane_frame(plane)
    expected = REFERENCE['frames'][plane]
    assert is_work_plane(plane)
    assert frame.id == plane
    assert frame.origin == tuple(expected['origin_mm'])
    assert (frame.u, frame.v, frame.normal) == tuple(tuple(expected[key]) for key in ('u', 'v', 'normal'))
    matrix = np.column_stack((frame.u, frame.v, frame.normal))
    assert np.array_equal(matrix.T @ matrix, np.eye(3))
    assert np.linalg.det(matrix) == 1
    assert tuple(np.cross(frame.u, frame.v)) == frame.normal
    assert local_to_world_direction(plane, (0, 0, 1)) == tuple(expected['positive_extrusion_direction'])


@pytest.mark.parametrize('plane', PLANES)
@pytest.mark.parametrize('sample', REFERENCE['points'], ids=lambda sample: sample['name'])
def test_forward_inverse_and_round_trip_match_shared_fixture(plane, sample):
    scale = UNITS.Quantity(1, sample['unit']).to('mm').magnitude
    local = tuple(sample['local'])
    expected_local = local if len(local) == 3 else (*local, 0)
    expected_world = tuple(sample['world_mm'][plane])
    world = local_to_world(plane, local, scale)
    assert_point(world, expected_world)
    assert_point(world_to_local(plane, expected_world, scale), expected_local, scale)
    assert_point(world_to_local(plane, world, scale), expected_local, scale)


@pytest.mark.parametrize('plane', PLANES)
def test_equivalent_document_units_produce_equal_world_points(plane):
    points = REFERENCE['equivalent_points']
    expected_world = tuple(points['world_mm'][plane])
    for unit, point in points['local'].items():
        scale = UNITS.Quantity(1, unit).to('mm').magnitude
        assert scale == pytest.approx(points['millimeters_per_unit'][unit], rel=1e-12)
        assert_point(local_to_world(plane, tuple(point), scale), expected_world)
        assert_point(world_to_local(plane, expected_world, scale), point, scale)


@pytest.mark.parametrize('plane', PLANES)
def test_direction_transforms_preserve_lengths_distances_and_angles(plane):
    a, b = (-3.25, 5.5, 2), (6, -4.5, 9.75)
    world_a, world_b = [local_to_world_direction(plane, direction) for direction in (a, b)]
    assert_point(world_to_local_direction(plane, world_a), a)
    assert np.linalg.norm(world_a) == pytest.approx(np.linalg.norm(a), rel=1e-12)
    assert np.linalg.norm(np.subtract(world_a, world_b)) == pytest.approx(
        np.linalg.norm(np.subtract(a, b)), rel=1e-12,
    )
    cosine = np.dot(a, b) / (np.linalg.norm(a) * np.linalg.norm(b))
    world_cosine = np.dot(world_a, world_b) / (np.linalg.norm(world_a) * np.linalg.norm(world_b))
    assert world_cosine == pytest.approx(cosine, abs=1e-12)


@pytest.mark.parametrize('plane', PLANES)
def test_kernel_plane_uses_the_signed_basis_and_feature_origin(plane):
    expected = REFERENCE['frames'][plane]
    assert_point(create_kernel_plane(plane).origin, expected['origin_mm'])
    center = tuple(REFERENCE['points'][1]['world_mm'][plane])
    kernel = create_kernel_plane(plane, center)
    assert_point(kernel.origin, center)
    assert_point(kernel.x_dir, expected['u'])
    assert_point(kernel.y_dir, expected['v'])
    assert_point(kernel.z_dir, expected['positive_extrusion_direction'])


@pytest.mark.parametrize('plane', ['ZX', 'xy', '', None, 1])
def test_invalid_principal_identifiers_are_rejected(plane):
    assert not is_work_plane(plane)
    with pytest.raises(ValueError, match='Unsupported principal work plane'):
        get_work_plane_frame(plane)


@pytest.mark.parametrize('scale', [0, -1, float('nan'), float('inf')])
def test_invalid_unit_scales_are_rejected(scale):
    with pytest.raises(ValueError, match='Millimeters per unit'):
        local_to_world('XY', (3, 4), scale)
    with pytest.raises(ValueError, match='Millimeters per unit'):
        world_to_local('XY', (3, 4, 0), scale)


def test_native_sketch_validation_defaults_missing_plane_and_keeps_explicit_planes():
    assert Sketch(entities=[]).plane == 'XY'
    for plane in PLANES:
        assert Sketch.model_validate({'entities': [], 'plane': plane}).plane == plane


@pytest.mark.parametrize('plane', ['ZX', 'xy', '', None, 1, {'id': 'XY'}])
def test_native_sketch_rejects_explicit_invalid_plane(plane):
    with pytest.raises(ValidationError, match='plane'):
        Sketch.model_validate({'entities': [], 'plane': plane})
