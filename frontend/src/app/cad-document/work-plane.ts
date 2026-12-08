export const xyWorkPlane = 'XY' as const;
export const principalWorkPlanes = [xyWorkPlane, 'XZ', 'YZ'] as const;
export type WorkPlane = (typeof principalWorkPlanes)[number];
export type PlaneVector = readonly [number, number, number];
export type LocalPlanePoint = readonly [u: number, v: number, w?: number];

export interface WorkPlaneFrame {
  readonly id: WorkPlane;
  readonly origin: PlaneVector;
  readonly u: PlaneVector;
  readonly v: PlaneVector;
  readonly normal: PlaneVector;
}

const origin: PlaneVector = Object.freeze([0, 0, 0]);

function frame(id: WorkPlane, u: PlaneVector, v: PlaneVector, normal: PlaneVector): WorkPlaneFrame {
  return Object.freeze({ id, origin, u: Object.freeze(u), v: Object.freeze(v), normal: Object.freeze(normal) });
}

const frames: Readonly<Record<WorkPlane, WorkPlaneFrame>> = {
  XY: frame('XY', [1, 0, 0], [0, 1, 0], [0, 0, 1]),
  XZ: frame('XZ', [1, 0, 0], [0, 0, 1], [0, -1, 0]),
  YZ: frame('YZ', [0, 1, 0], [0, 0, 1], [1, 0, 0]),
};

// Compare against a unit ray direction so the threshold does not depend on input magnitude.
export const parallelRayTolerance = 1e-12;

export function isWorkPlane(value: unknown): value is WorkPlane {
  return typeof value === 'string' && Object.hasOwn(frames, value);
}

export function getWorkPlaneFrame(plane: WorkPlane): WorkPlaneFrame {
  if (!isWorkPlane(plane)) throw new RangeError('Unsupported principal work plane.');
  return frames[plane];
}

function dot(a: PlaneVector, b: PlaneVector): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function rotateToWorld({ u, v, normal }: WorkPlaneFrame, [a, b, c]: PlaneVector): PlaneVector {
  return [
    a * u[0] + b * v[0] + c * normal[0],
    a * u[1] + b * v[1] + c * normal[1],
    a * u[2] + b * v[2] + c * normal[2],
  ];
}

function rotateToLocal({ u, v, normal }: WorkPlaneFrame, direction: PlaneVector): PlaneVector {
  return [dot(direction, u), dot(direction, v), dot(direction, normal)];
}

function relativeToOrigin([x, y, z]: PlaneVector, origin: PlaneVector): PlaneVector {
  return [x - origin[0], y - origin[1], z - origin[2]];
}

function validScale(scale: number): boolean {
  return Number.isFinite(scale) && scale > 0;
}

/** Place a point in world millimeters. An omitted normal coordinate lies on the plane. */
export function localToWorld(plane: WorkPlane, [u, v, w = 0]: LocalPlanePoint, scale = 1): PlaneVector {
  if (!validScale(scale)) throw new RangeError('Millimeters per unit must be finite and positive.');
  const frame = getWorkPlaneFrame(plane);
  const [x, y, z] = rotateToWorld(frame, [u, v, w]);
  return [frame.origin[0] + x * scale, frame.origin[1] + y * scale, frame.origin[2] + z * scale];
}

/** Return coordinates in document units, including the signed normal offset. */
export function worldToLocal(plane: WorkPlane, point: PlaneVector, scale = 1): PlaneVector {
  if (!validScale(scale)) throw new RangeError('Millimeters per unit must be finite and positive.');
  const frame = getWorkPlaneFrame(plane);
  const [u, v, w] = rotateToLocal(frame, relativeToOrigin(point, frame.origin));
  return [u / scale, v / scale, w / scale];
}

export function localToWorldDirection(plane: WorkPlane, direction: PlaneVector): PlaneVector {
  return rotateToWorld(getWorkPlaneFrame(plane), direction);
}

export function worldToLocalDirection(plane: WorkPlane, direction: PlaneVector): PlaneVector {
  return rotateToLocal(getWorkPlaneFrame(plane), direction);
}

export function signedDistanceToPlane(plane: WorkPlane, point: PlaneVector): number {
  const { origin, normal } = getWorkPlaneFrame(plane);
  return dot(relativeToOrigin(point, origin), normal);
}

export function projectWorldPointToPlane(plane: WorkPlane, point: PlaneVector): PlaneVector {
  const { normal } = getWorkPlaneFrame(plane);
  const distance = signedDistanceToPlane(plane, point);
  return [point[0] - distance * normal[0], point[1] - distance * normal[1], point[2] - distance * normal[2]];
}

function finiteVector([x, y, z]: PlaneVector): boolean {
  return Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z);
}

/** Intersect a world-space ray and return its local document point, or null for an invalid hit. */
export function intersectRayWithPlane(
  plane: unknown, start: PlaneVector, direction: PlaneVector, scale = 1,
): readonly [number, number] | null {
  if (!isWorkPlane(plane) || !validScale(scale) || !finiteVector(start) || !finiteVector(direction)) return null;
  const [x, y, z] = direction;
  const largest = Math.max(Math.abs(x), Math.abs(y), Math.abs(z));
  if (largest === 0) return null;
  const scaledDirection: PlaneVector = [x / largest, y / largest, z / largest];
  const length = Math.hypot(...scaledDirection);
  const unit: PlaneVector = [scaledDirection[0] / length, scaledDirection[1] / length, scaledDirection[2] / length];
  const denominator = dot(unit, getWorkPlaneFrame(plane).normal);
  if (Math.abs(denominator) <= parallelRayTolerance) return null;
  const distance = -signedDistanceToPlane(plane, start) / denominator;
  if (!Number.isFinite(distance) || distance < 0) return null;
  const [u, v] = worldToLocal(plane, [
    start[0] + distance * unit[0], start[1] + distance * unit[1], start[2] + distance * unit[2],
  ], scale);
  return Number.isFinite(u) && Number.isFinite(v) ? [u, v] : null;
}
