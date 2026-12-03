import { Quaternion, Vector2, Vector3 } from 'three';
import { ViewOrientation, viewOrientations } from './view-orientations';

interface CubeRegion {
  view: ViewOrientation;
  outline: Vector3[];
  normal: Vector3;
  faceBasis?: { right: Vector3; up: Vector3 };
}

export interface ProjectedRegion {
  view: ViewOrientation;
  outline: Vector2[];
  lighting: number;
  label?: { center: Vector2; right: Vector2; up: Vector2 };
}

const faceHalfWidth = 0.68;
const cube: CubeRegion[] = viewOrientations.map((view) => {
  const normal = new Vector3(...view.direction).normalize();
  if (view.kind === 'face') {
    // The horizontal and vertical basis also controls the orientation of the label.
    const up = normal.z ? new Vector3(0, normal.z, 0) : new Vector3(0, 0, 1);
    const right = up.clone().cross(normal);
    const corners = [
      [-1, -1],
      [1, -1],
      [1, 1],
      [-1, 1],
    ];
    return {
      view,
      normal,
      outline: corners.map(([u, v]) =>
        normal
          .clone()
          .addScaledVector(right, u * faceHalfWidth)
          .addScaledVector(up, v * faceHalfWidth),
      ),
      faceBasis: { right, up },
    };
  }
  const axes = view.direction.flatMap((sign, axis) => (sign ? [axis] : []));
  const vertex = (outerAxis: number, freeSign = 0) =>
    new Vector3().fromArray(
      view.direction.map(
        (sign, axis) => (sign || freeSign) * (axis === outerAxis ? 1 : faceHalfWidth),
      ),
    );
  // Between the labeled faces, the edge bevels are quads and the corner bevels triangles.
  const outline =
    view.kind === 'edge'
      ? [vertex(axes[0], -1), vertex(axes[1], -1), vertex(axes[1], 1), vertex(axes[0], 1)]
      : axes.map((axis) => vertex(axis));
  return { view, normal, outline };
});

const light = new Vector3(-0.4, 0.8, 1).normalize();

/** Use the same visible polygons for painting and hit testing. */
export function projectCube(rotation: Quaternion, size: number): ProjectedRegion[] {
  const inverse = rotation.clone().invert();
  const scale = size * 0.31;
  const center = size / 2;
  const toCamera = (point: Vector3) => point.clone().applyQuaternion(inverse);
  const project = (point: Vector3) =>
    new Vector2(center + point.x * scale, center - point.y * scale);
  const projectAxis = (axis: Vector3) => {
    const projected = toCamera(axis);
    return new Vector2(projected.x, -projected.y);
  };
  return cube.flatMap(({ view, normal, outline, faceBasis }) => {
    const facing = toCamera(normal);
    if (facing.z <= 1e-8) return [];
    return [
      {
        view,
        outline: outline.map((point) => project(toCamera(point))),
        lighting: Math.max(0, facing.dot(light)),
        label:
          faceBasis && facing.z >= 0.28
            ? {
                center: project(facing),
                right: projectAxis(faceBasis.right),
                up: projectAxis(faceBasis.up),
              }
            : undefined,
      },
    ];
  });
}

export function pickCubeRegion(
  regions: ProjectedRegion[],
  point: Vector2,
): ViewOrientation | undefined {
  return regions.find(({ outline }) => {
    // Every projected region is convex. A hit lies on the same side of every edge.
    const sides = outline.map((a, i) => {
      const b = outline[(i + 1) % outline.length];
      return (b.x - a.x) * (point.y - a.y) - (b.y - a.y) * (point.x - a.x);
    });
    return sides.every((side) => side >= -1e-8) || sides.every((side) => side <= 1e-8);
  })?.view;
}
