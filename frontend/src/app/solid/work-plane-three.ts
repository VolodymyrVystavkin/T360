import { Matrix4, Plane, Quaternion, Vector3 } from 'three';
import { getWorkPlaneFrame, signedDistanceToPlane, type WorkPlane, type WorkPlaneFrame } from '../cad-document/work-plane';
import type { ViewportCameraState } from './viewport-controls';

function basisMatrix({ u, v, normal }: WorkPlaneFrame): Matrix4 {
  return new Matrix4().makeBasis(new Vector3(...u), new Vector3(...v), new Vector3(...normal));
}

/** Orient an object with local right, up and outward axes along U, V and N. */
export function createPlaneRotation(plane: WorkPlane): Quaternion {
  return new Quaternion().setFromRotationMatrix(basisMatrix(getWorkPlaneFrame(plane)));
}

/** Convert local document coordinates to scene millimeters using the current render origin. */
export function createPlaneTransform(plane: WorkPlane, renderOrigin: Vector3, scale = 1): Matrix4 {
  if (!Number.isFinite(scale) || scale <= 0) throw new RangeError('Millimeters per unit must be finite and positive.');
  const frame = getWorkPlaneFrame(plane);
  return basisMatrix(frame)
    .scale(new Vector3().setScalar(scale))
    .setPosition(new Vector3(...frame.origin).sub(renderOrigin));
}

export function createScenePlane(plane: WorkPlane, renderOrigin: Vector3): Plane {
  const { normal, origin } = getWorkPlaneFrame(plane);
  return new Plane().setFromNormalAndCoplanarPoint(new Vector3(...normal), new Vector3(...origin).sub(renderOrigin));
}

/** Check a remembered camera against the signed, orthographic sketch frame. */
export function matchesWorkPlaneCamera(plane: WorkPlane, state: ViewportCameraState): boolean {
  const angularTolerance = 1e-12;
  if (!state.orthographic || state.frame !== 'z-up' ||
      ![...state.position, ...state.target, ...state.rotation, state.halfHeight,
        state.zoom, state.near, state.far].every(Number.isFinite) ||
      !(state.halfHeight > 0 && state.zoom > 0 && state.near > 0 && state.far > state.near) ||
      Math.abs(signedDistanceToPlane(plane, state.target)) > 1e-7) return false;

  const { u, v, normal } = getWorkPlaneFrame(plane);
  const outward = new Vector3(...state.position).sub(new Vector3(...state.target));
  const distance = outward.length();
  if (!Number.isFinite(distance) || distance <= 0 ||
      1 - outward.divideScalar(distance).dot(new Vector3(...normal)) > angularTolerance) return false;

  const rotation = new Quaternion(...state.rotation);
  if (Math.abs(rotation.lengthSq() - 1) > angularTolerance) return false;
  return [u, v, normal].every((axis, index) =>
    1 - new Vector3().setComponent(index, 1).applyQuaternion(rotation).dot(new Vector3(...axis)) <= angularTolerance,
  );
}
