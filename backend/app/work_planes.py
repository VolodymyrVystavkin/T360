"""Right-handed principal sketch frames in a Z-up engineering world."""
from __future__ import annotations

from dataclasses import dataclass
from math import isfinite
from typing import Literal, TYPE_CHECKING, TypeGuard

if TYPE_CHECKING:
    from build123d import Plane

WorkPlane = Literal['XY', 'XZ', 'YZ']
PlaneVector = tuple[float, float, float]
LocalPlanePoint = tuple[float, float] | PlaneVector


@dataclass(frozen=True, slots=True)
class WorkPlaneFrame:
    id: WorkPlane
    origin: PlaneVector
    u: PlaneVector
    v: PlaneVector
    normal: PlaneVector


_ORIGIN = (0, 0, 0)
_FRAMES: dict[WorkPlane, WorkPlaneFrame] = {
    'XY': WorkPlaneFrame('XY', _ORIGIN, (1, 0, 0), (0, 1, 0), (0, 0, 1)),
    'XZ': WorkPlaneFrame('XZ', _ORIGIN, (1, 0, 0), (0, 0, 1), (0, -1, 0)),
    'YZ': WorkPlaneFrame('YZ', _ORIGIN, (0, 1, 0), (0, 0, 1), (1, 0, 0)),
}


def is_work_plane(value: object) -> TypeGuard[WorkPlane]:
    return isinstance(value, str) and value in _FRAMES


def get_work_plane_frame(plane: WorkPlane) -> WorkPlaneFrame:
    if not is_work_plane(plane):
        raise ValueError('Unsupported principal work plane.')
    return _FRAMES[plane]


def _dot(a: PlaneVector, b: PlaneVector) -> float:
    return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]


def _rotate_to_world(frame: WorkPlaneFrame, direction: PlaneVector) -> PlaneVector:
    a, b, c = direction
    u, v, normal = frame.u, frame.v, frame.normal
    return (
        a * u[0] + b * v[0] + c * normal[0],
        a * u[1] + b * v[1] + c * normal[1],
        a * u[2] + b * v[2] + c * normal[2],
    )


def _rotate_to_local(frame: WorkPlaneFrame, direction: PlaneVector) -> PlaneVector:
    return _dot(direction, frame.u), _dot(direction, frame.v), _dot(direction, frame.normal)


def _check_scale(scale: float) -> None:
    if not isfinite(scale) or scale <= 0:
        raise ValueError('Millimeters per unit must be finite and positive.')


def local_to_world(plane: WorkPlane, point: LocalPlanePoint, scale: float = 1) -> PlaneVector:
    """Place a point in world millimeters, with a default normal offset of zero."""
    _check_scale(scale)
    frame = get_work_plane_frame(plane)
    w = point[2] if len(point) == 3 else 0
    x, y, z = _rotate_to_world(frame, (point[0], point[1], w))
    ox, oy, oz = frame.origin
    return ox + x * scale, oy + y * scale, oz + z * scale


def world_to_local(plane: WorkPlane, point: PlaneVector, scale: float = 1) -> PlaneVector:
    """Return all three frame components in document units."""
    _check_scale(scale)
    frame = get_work_plane_frame(plane)
    x, y, z = point
    ox, oy, oz = frame.origin
    u, v, w = _rotate_to_local(frame, (x - ox, y - oy, z - oz))
    return u / scale, v / scale, w / scale


def local_to_world_direction(plane: WorkPlane, direction: PlaneVector) -> PlaneVector:
    return _rotate_to_world(get_work_plane_frame(plane), direction)


def world_to_local_direction(plane: WorkPlane, direction: PlaneVector) -> PlaneVector:
    return _rotate_to_local(get_work_plane_frame(plane), direction)


def create_kernel_plane(plane: WorkPlane, world_origin_mm: PlaneVector | None = None) -> Plane:
    """Create an exact kernel plane at the frame origin or a feature's world-space center."""
    frame = get_work_plane_frame(plane)
    from build123d import Plane

    origin = frame.origin if world_origin_mm is None else world_origin_mm
    return Plane(origin=origin, x_dir=frame.u, z_dir=frame.normal)
