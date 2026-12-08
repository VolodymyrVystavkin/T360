import { Vector3 } from 'three';
import reference from '../../../../tests/fixtures/step-08-work-planes.json';
import { principalWorkPlanes } from '../cad-document/work-plane';
import { createPlaneRotation, createPlaneTransform, createScenePlane } from './work-plane-three';

function vector(values: readonly number[]): Vector3 {
  return new Vector3(values[0], values[1], values[2]);
}

describe.each(principalWorkPlanes)('Three.js %s frame adapter', (id) => {
  it('rotates the local camera and object axes to the signed world basis', () => {
    const rotation = createPlaneRotation(id);
    const { u, v, normal } = reference.frames[id];
    expect(new Vector3(1, 0, 0).applyQuaternion(rotation).distanceTo(vector(u))).toBeLessThan(1e-12);
    expect(new Vector3(0, 1, 0).applyQuaternion(rotation).distanceTo(vector(v))).toBeLessThan(1e-12);
    expect(new Vector3(0, 0, 1).applyQuaternion(rotation).distanceTo(vector(normal))).toBeLessThan(1e-12);
  });

  it('scales and rebases positions once and inverts the scene transform', () => {
    const origin = vector(reference.render_origin_mm);
    const { local, world_mm, millimeters_per_unit } = reference.equivalent_points;
    const transform = createPlaneTransform(id, origin, millimeters_per_unit.in);
    const scene = vector(local.in).applyMatrix4(transform);
    const expected = vector(world_mm[id]).sub(origin);
    expect(scene.distanceTo(expected)).toBeLessThan(1e-9);
    expect(scene.clone().add(origin).distanceTo(vector(world_mm[id]))).toBeLessThan(1e-9);
    expect(scene.clone().applyMatrix4(transform.clone().invert()).distanceTo(vector(local.in)))
      .toBeLessThan(1e-9 / millimeters_per_unit.in);
    expect(origin.toArray()).toEqual(reference.render_origin_mm);
  });

  it('places the pick plane at the rebased origin and preserves signed offsets', () => {
    const origin = vector(reference.render_origin_mm);
    const plane = createScenePlane(id, origin);
    const onPlane = vector(reference.points[1].world_mm[id]).sub(origin);
    const abovePlane = vector(reference.points[0].world_mm[id]).sub(origin);
    expect(plane.normal.toArray()).toEqual(reference.frames[id].normal);
    expect(Math.abs(plane.distanceToPoint(onPlane))).toBeLessThan(1e-9);
    expect(plane.distanceToPoint(abovePlane)).toBeCloseTo(5, 9);
  });
});
