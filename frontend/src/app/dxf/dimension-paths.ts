import { angleGeometry, linearPoints } from './annotations';
import type { Annotation, Entity, Point } from './model';

export interface DimensionPath {
  points: Point[];
  arrows?: 'end' | 'both';
}

/** Geometry of a dimension in drawing units, independent of display and label layout. */
export function dimensionPaths(a: Annotation, entities: Entity[]): DimensionPath[] {
  if (a.status !== 'valid') return [];
  const pos = a.placement.position;
  if (a.type === 'horizontal' || a.type === 'vertical' || a.type === 'aligned') {
    if (!entities.length) return [];
    const [p, q] = linearPoints(a, entities);
    let x: Point;
    let y: Point;
    if (a.type === 'horizontal') {
      x = [p[0], pos[1]];
      y = [q[0], pos[1]];
    } else if (a.type === 'vertical') {
      x = [pos[0], p[1]];
      y = [pos[0], q[1]];
    } else {
      const length = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1;
      const nx = -(q[1] - p[1]) / length;
      const ny = (q[0] - p[0]) / length;
      const offset = (pos[0] - p[0]) * nx + (pos[1] - p[1]) * ny;
      x = [p[0] + nx * offset, p[1] + ny * offset];
      y = [q[0] + nx * offset, q[1] + ny * offset];
    }
    return [{ points: [p, x] }, { points: [q, y] }, { points: [x, y], arrows: 'both' }];
  }

  if (a.type === 'radius' || a.type === 'diameter') {
    const entity = entities[0];
    if (!entity || (entity.type !== 'circle' && entity.type !== 'arc')) return [];
    const [cx, cy] = entity.points[0];
    const angle = entity.type === 'arc'
      ? (entity.start_angle + ((entity.end_angle - entity.start_angle + 360) % 360 || 360) / 2) * Math.PI / 180
      : Math.atan2(pos[1] - cy, pos[0] - cx);
    const edge: Point = [cx + entity.radius * Math.cos(angle), cy + entity.radius * Math.sin(angle)];
    if (a.type === 'diameter') {
      const opposite: Point = [2 * cx - edge[0], 2 * cy - edge[1]];
      return [{ points: [opposite, edge], arrows: 'both' }, { points: [edge, pos] }];
    }
    return [{ points: [[cx, cy], edge] }, { points: [pos, edge], arrows: 'end' }];
  }

  const angle = angleGeometry(entities);
  if (!angle) return [];
  const [cx, cy] = angle.center;
  const radius = Math.max(a.style.offset, Math.hypot(pos[0] - cx, pos[1] - cy));
  const points: Point[] = Array.from({ length: 49 }, (_, i) => {
    const theta = angle.first + angle.sweep * i / 48;
    return [cx + radius * Math.cos(theta), cy + radius * Math.sin(theta)];
  });
  return [
    { points: [angle.center, points[0]] }, { points: [angle.center, points[48]] },
    { points, arrows: 'both' },
  ];
}
