import { Entity } from './model';

/** Model-space tolerances, in the explicitly assigned drawing units. */
export const GEOMETRY_EPSILON = 1e-8;

/** Validation for new/edited geometry; imported invalid state can still be inspected. */
export function geometryError(entity: Entity): string | null {
  if (
    !entity.points.length ||
    entity.points.some(
      (p) => p.length !== 2 || p.some((v) => !Number.isFinite(v) || Math.abs(v) > 1e9),
    )
  )
    return 'Coordinates must be finite and within ±1e9.';
  const expected = { line: 2, circle: 1, arc: 1, polyline: null }[entity.type];
  if (expected && entity.points.length !== expected) return 'Wrong number of geometry points.';
  if (entity.type === 'circle' || entity.type === 'arc') {
    if (!Number.isFinite(entity.radius) || entity.radius <= GEOMETRY_EPSILON || entity.radius > 1e9)
      return 'Radius must be greater than 1e-8 and at most 1e9.';
    if (entity.type === 'arc') {
      if (
        ![entity.start_angle, entity.end_angle].every(
          (a) => Number.isFinite(a) && Math.abs(a) <= 360,
        )
      )
        return 'Arc angles must be finite degrees within ±360.';
      if (Math.abs((entity.end_angle - entity.start_angle) % 360) <= GEOMETRY_EPSILON)
        return 'An arc must have a nonzero sweep smaller than a full circle.';
    }
    return null;
  }
  const points = entity.points;
  if (points.length < (entity.closed ? 3 : 2) || points.length > 10000)
    return 'Not enough vertices, or more than 10,000 vertices.';
  const count = points.length - (entity.closed ? 0 : 1);
  for (let i = 0; i < count; i++) {
    const a = points[i],
      b = points[(i + 1) % points.length];
    if (Math.hypot(a[0] - b[0], a[1] - b[1]) <= GEOMETRY_EPSILON)
      return 'Zero-length segments are not allowed.';
  }
  return null;
}
