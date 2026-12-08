import reference from '../../../../tests/fixtures/step-08-work-planes.json';
import { millimetersPerUnit, normalizeSketch } from '../dxf/model';
import {
  getWorkPlaneFrame, intersectRayWithPlane, isWorkPlane, localToWorld, localToWorldDirection,
  principalWorkPlanes, projectWorldPointToPlane, signedDistanceToPlane, worldToLocal,
  worldToLocalDirection, xyWorkPlane, type LocalPlanePoint, type PlaneVector,
} from './work-plane';

function dot(a: PlaneVector, b: PlaneVector): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function vector(values: readonly number[]): PlaneVector {
  expect(values).toHaveLength(3);
  return [values[0], values[1], values[2]];
}

function expectPoint(actual: readonly number[], expected: readonly number[], scale = 1) {
  expect(actual).toHaveLength(expected.length);
  expected.forEach((value, index) => {
    const tolerance = 1e-9 + 1e-12 * Math.abs(value * scale);
    expect(Math.abs(actual[index] - value) * scale).toBeLessThanOrEqual(tolerance);
  });
}

describe('Principal work planes', () => {
  it('recognizes the exact work-plane identifiers', () => {
    expect(principalWorkPlanes).toEqual(Object.keys(reference.frames));
    expect(principalWorkPlanes.every(isWorkPlane)).toBe(true);
    for (const value of ['ZX', 'xy', '', '__proto__', null, undefined, 0]) {
      expect(isWorkPlane(value)).toBe(false);
      expect(intersectRayWithPlane(value, [0, 0, 1], [0, 0, -1])).toBeNull();
    }
  });

  it('defaults an absent sketch plane and preserves all explicit principal planes', () => {
    expect(normalizeSketch({ entities: [] }).plane).toBe(xyWorkPlane);
    for (const id of principalWorkPlanes) expect(normalizeSketch({ entities: [], plane: id }).plane).toBe(id);
  });

  it.each([undefined, null, '', 'xy', 'ZX', 1, { id: 'XY' }])('rejects an explicit malformed sketch plane %s', (value) => {
    const sketch = { entities: [] };
    Reflect.set(sketch, 'plane', value);
    expect(() => normalizeSketch(sketch)).toThrow('Choose a supported sketch plane');
  });

  describe.each(principalWorkPlanes)('%s', (id) => {
    it('has an origin-centered, orthonormal and right-handed basis', () => {
      const { u, v, normal, origin } = getWorkPlaneFrame(id);
      const expected = reference.frames[id];
      expect({ u, v, normal, origin }).toEqual({
        u: expected.u, v: expected.v, normal: expected.normal, origin: expected.origin_mm,
      });
      const basis = [u, v, normal];
      basis.forEach((a, i) => basis.forEach((b, j) => expect(dot(a, b)).toBe(i === j ? 1 : 0)));
      const cross: PlaneVector = [
        u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0],
      ];
      expect(cross).toEqual(normal);
      expect(dot(cross, normal)).toBe(1);
      expect(localToWorldDirection(id, [0, 0, 1])).toEqual(expected.positive_extrusion_direction);
    });

    it.each(reference.points)('maps $name and round-trips it', ({ local, unit, world_mm }) => {
      const scale = millimetersPerUnit[unit];
      const [u, v, w] = local;
      const point: LocalPlanePoint = w === undefined ? [u, v] : [u, v, w];
      const expectedLocal: PlaneVector = [u, v, w ?? 0];
      const expectedWorld = vector(world_mm[id]);
      const world = localToWorld(id, point, scale);
      expectPoint(world, expectedWorld);
      expectPoint(worldToLocal(id, expectedWorld, scale), expectedLocal, scale);
      expectPoint(worldToLocal(id, world, scale), expectedLocal, scale);
    });

    it('maps equivalent positions in mm, cm, m, in and ft to the same world point', () => {
      const { local, millimeters_per_unit, world_mm } = reference.equivalent_points;
      for (const [unit, point] of Object.entries(local)) {
        const scale = millimetersPerUnit[unit];
        expect(scale).toBe(millimeters_per_unit[unit as keyof typeof millimeters_per_unit]);
        const world = localToWorld(id, vector(point), scale);
        expectPoint(world, world_mm[id]);
        expectPoint(worldToLocal(id, vector(world_mm[id]), scale), point, scale);
      }
    });

    it('preserves distances and angles without scaling directions', () => {
      const a: PlaneVector = [-3.25, 5.5, 2];
      const b: PlaneVector = [6, -4.5, 9.75];
      const A = localToWorldDirection(id, a);
      const B = localToWorldDirection(id, b);
      expectPoint(worldToLocalDirection(id, A), a);
      expect(Math.hypot(...A)).toBeCloseTo(Math.hypot(...a), 12);
      expect(Math.hypot(A[0] - B[0], A[1] - B[1], A[2] - B[2]))
        .toBeCloseTo(Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]), 12);
      const cosine = (a: PlaneVector, b: PlaneVector) => dot(a, b) / (Math.hypot(...a) * Math.hypot(...b));
      expect(cosine(A, B)).toBeCloseTo(cosine(a, b), 12);
    });

    it('projects signed normal offsets onto the same planar point', () => {
      const expected = reference.points[1].world_mm[id];
      for (const w of [-5, 0, 5]) {
        const world = localToWorld(id, [3, 4, w]);
        expect(signedDistanceToPlane(id, world)).toBe(w);
        expectPoint(projectWorldPointToPlane(id, world), expected);
      }
    });

    it('intersects forward rays from both sides and returns document units', () => {
      const scale = millimetersPerUnit['in'];
      for (const side of [-1, 1]) {
        const start = localToWorld(id, [1, 5, 2 * side], scale);
        const direction = localToWorldDirection(id, [2, -1, -2 * side]);
        const hit = intersectRayWithPlane(id, start, direction, scale);
        expect(hit).not.toBeNull();
        expectPoint(hit!, [3, 4], scale);
      }
      const startOnPlane = localToWorld(id, [3, 4]);
      expect(intersectRayWithPlane(id, startOnPlane, getWorkPlaneFrame(id).normal)).toEqual([3, 4]);
    });

    it('rejects parallel, near-parallel, zero and backward rays', () => {
      const start = localToWorld(id, [3, 4, 5]);
      for (const direction of [[1, 0, 0], [1, 0, -1e-12], [1, 0, -1e-13], [0, 0, 0], [0, 0, 1]] as const) {
        expect(intersectRayWithPlane(id, start, localToWorldDirection(id, direction))).toBeNull();
      }
      const shallow = localToWorldDirection(id, [1, 0, -2e-12]);
      const hit = intersectRayWithPlane(id, localToWorld(id, [0, 0, 2e-12]), shallow);
      expect(hit).not.toBeNull();
      expectPoint(hit!, [1, 0]);
    });
  });

  it('handles very small and very large finite direction magnitudes', () => {
    for (const magnitude of [Number.MIN_VALUE, 1, Number.MAX_VALUE]) {
      const hit = intersectRayWithPlane('XY', [0, 0, 3], [magnitude, 0, -magnitude]);
      expect(hit).not.toBeNull();
      expectPoint(hit!, [3, 0]);
    }
  });

  it('rejects nonfinite ray inputs, nonrepresentable hits and invalid unit scales', () => {
    for (const value of [NaN, Infinity, -Infinity]) {
      expect(intersectRayWithPlane('XY', [value, 0, 1], [0, 0, -1])).toBeNull();
      expect(intersectRayWithPlane('XY', [0, 0, 1], [value, 0, -1])).toBeNull();
    }
    expect(intersectRayWithPlane('XY', [Number.MAX_VALUE, 0, 1e308], [1, 0, -1])).toBeNull();
    for (const scale of [0, -1, NaN, Infinity]) {
      expect(intersectRayWithPlane('XY', [0, 0, 1], [0, 0, -1], scale)).toBeNull();
      expect(() => localToWorld('XY', [3, 4], scale)).toThrow(RangeError);
      expect(() => worldToLocal('XY', [3, 4, 0], scale)).toThrow(RangeError);
    }
  });
});
