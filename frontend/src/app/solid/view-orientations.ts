import { Matrix4, Quaternion, Vector3 } from 'three';
import type { Vector } from './model';

export const navigationFrames = [
  { id: 'z-up', label: 'World (Z-up)' },
  { id: 'y-up', label: 'Y-up' },
] as const;
export type NavigationFrame = (typeof navigationFrames)[number]['id'];

export const viewGroups = [
  { kind: 'face', label: 'Faces' },
  { kind: 'edge', label: 'Edges' },
  { kind: 'corner', label: 'Corners' },
] as const;
type ViewKind = (typeof viewGroups)[number]['kind'];

export interface ViewOrientation {
  readonly id: string;
  readonly label: string;
  readonly kind: ViewKind;
  readonly direction: Vector;
}

const signs = [-1, 0, 1];
export const viewOrientations: readonly ViewOrientation[] = signs
  .flatMap((x) =>
    signs.flatMap((y) =>
      signs.flatMap((z) => {
        const names = [
          z > 0 ? 'Top' : z < 0 ? 'Bottom' : '',
          y < 0 ? 'Front' : y > 0 ? 'Back' : '',
          x < 0 ? 'Left' : x > 0 ? 'Right' : '',
        ].filter(Boolean);
        if (!names.length) return [];
        const kind = viewGroups[names.length - 1].kind;
        return [
          {
            id: names.join('-').toLowerCase(),
            label: names.join(' '),
            kind,
            direction: [x, y, z] as Vector,
          },
        ];
      }),
    ),
  )
  .sort((a, b) => a.label.localeCompare(b.label));

export const standardViews = {
  iso: viewOrientations.find((view) => view.id === 'top-front-right')!,
  top: viewOrientations.find((view) => view.id === 'top')!,
  bottom: viewOrientations.find((view) => view.id === 'bottom')!,
  front: viewOrientations.find((view) => view.id === 'front')!,
  back: viewOrientations.find((view) => view.id === 'back')!,
  right: viewOrientations.find((view) => view.id === 'right')!,
  left: viewOrientations.find((view) => view.id === 'left')!,
};

const worldToYUpFrame = new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), Math.PI / 2);

/** The Y-up frame keeps +X right and uses +Z as front. */
export function worldVector([x, y, z]: Vector, frame: NavigationFrame): Vector3 {
  return frame === 'y-up' ? new Vector3(x, z, -y) : new Vector3(x, y, z);
}

export function cameraInNavigationFrame(rotation: Quaternion, frame: NavigationFrame): Quaternion {
  return frame === 'y-up' ? worldToYUpFrame.clone().multiply(rotation) : rotation;
}

/** Compute a camera pose with a deterministic screen-up direction at either pole. */
export function uprightRotation(outward: Vector3, frame: NavigationFrame): Quaternion {
  const direction = outward.clone().normalize();
  const up = worldVector([0, 0, 1], frame);
  const alignment = direction.dot(up);
  const screenUp =
    Math.abs(alignment) > 1 - 1e-12 ? worldVector([0, Math.sign(alignment), 0], frame) : up;
  return new Quaternion().setFromRotationMatrix(
    new Matrix4().lookAt(direction, new Vector3(), screenUp),
  );
}

export function alignedView(rotation: Quaternion): ViewOrientation | undefined {
  const outward = new Vector3(0, 0, 1).applyQuaternion(rotation);
  return viewOrientations.find(({ direction }) => {
    const [x, y, z] = direction;
    return (outward.x * x + outward.y * y + outward.z * z) / Math.hypot(x, y, z) > 1 - 1e-6;
  });
}
