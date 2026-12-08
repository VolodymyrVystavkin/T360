import { Entity, Point } from './model';
import {
  along,
  projection,
  radialIntersections,
  Segment,
  segmentIntersection,
  segments,
} from './line-edit';

export type SnapKind =
  | 'endpoint'
  | 'intersection'
  | 'midpoint'
  | 'center'
  | 'origin'
  | 'quadrant'
  | 'perpendicular'
  | 'tangent'
  | 'nearest'
  | 'grid';
export interface SnapCandidate {
  point: Point;
  kind: SnapKind;
  entityId?: string;
}
export const snapPriority: SnapKind[] = [
  'endpoint',
  'intersection',
  'midpoint',
  'center',
  'origin',
  'quadrant',
  'perpendicular',
  'tangent',
  'nearest',
  'grid',
];
const distance = (a: Point, b: Point) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const degrees = (angle: number) => ((angle % 360) + 360) % 360;
function onArc(entity: Entity, angle: number): boolean {
  if (entity.type === 'circle') return true;
  const sweep = degrees(entity.end_angle - entity.start_angle);
  return sweep === 0 || degrees(angle - entity.start_angle) <= sweep + 1e-10;
}
function angleTo(center: Point, point: Point) {
  return (Math.atan2(point[1] - center[1], point[0] - center[0]) * 180) / Math.PI;
}
function radial(entity: Entity, angle: number): Point {
  const radians = (angle * Math.PI) / 180;
  return [
    entity.points[0][0] + entity.radius * Math.cos(radians),
    entity.points[0][1] + entity.radius * Math.sin(radians),
  ];
}

/** The endpoints and cardinal extrema of an exact circle or arc, in sketch coordinates. */
export function radialBoundsPoints(entity: Entity): Point[] {
  const angles = [0, 90, 180, 270].filter((angle) => onArc(entity, angle));
  if (entity.type === 'arc') angles.push(entity.start_angle, entity.end_angle);
  return angles.map((angle) => radial(entity, angle));
}

type Primitive = { id: string; segment: Segment } | { id: string; radial: Entity };
function circularIntersections(a: Entity, b: Entity): Point[] {
  const [ax, ay] = a.points[0],
    [bx, by] = b.points[0];
  const d = Math.hypot(bx - ax, by - ay);
  if (d <= 1e-8 || d > a.radius + b.radius || d < Math.abs(a.radius - b.radius)) return [];
  const along = (d * d + (a.radius - b.radius) * (a.radius + b.radius)) / (2 * d);
  const half = Math.sqrt(Math.max(0, (a.radius - along) * (a.radius + along)));
  const ux = (bx - ax) / d,
    uy = (by - ay) / d;
  const center: Point = [ax + along * ux, ay + along * uy];
  return (half ? [half, -half] : [0])
    .map((v): Point => [center[0] - v * uy, center[1] + v * ux])
    .filter(
      (point) => onArc(a, angleTo(a.points[0], point)) && onArc(b, angleTo(b.points[0], point)),
    );
}
function intersections(a: Primitive, b: Primitive): Point[] {
  if ('segment' in a && 'segment' in b) {
    const t = segmentIntersection(a.segment, b.segment);
    return t === null ? [] : [along(a.segment, t)];
  }
  if ('radial' in a && 'radial' in b) return circularIntersections(a.radial, b.radial);
  const edge = 'segment' in a ? a.segment : (b as { segment: Segment }).segment;
  const curve = 'radial' in a ? a.radial : (b as { radial: Entity }).radial;
  return radialIntersections(edge, curve, true)
    .filter((t) => t >= 0 && t <= 1)
    .map((t) => along(edge, t));
}

/** Window includes entire curves. Crossing also selects curves meeting a window edge. */
export function entitiesInWindow(
  entities: Entity[],
  first: Point,
  last: Point,
  crossing: boolean,
): string[] {
  const [left, right] = [Math.min(first[0], last[0]), Math.max(first[0], last[0])];
  const [bottom, top] = [Math.min(first[1], last[1]), Math.max(first[1], last[1])];
  const corners: Point[] = [
    [left, bottom],
    [right, bottom],
    [right, top],
    [left, top],
  ];
  const sides = corners.map((p, i): Segment => [p, corners[(i + 1) % corners.length]]);
  const contains = ([x, y]: Point) => x >= left && x <= right && y >= bottom && y <= top;
  return entities
    .filter((entity) => {
      if (entity.type === 'circle' || entity.type === 'arc') {
        const points = radialBoundsPoints(entity);
        if (points.every(contains)) return true;
        return (
          crossing &&
          (points.some(contains) ||
            sides.some((side) =>
              radialIntersections(side, entity, true).some((t) => t >= 0 && t <= 1),
            ))
        );
      }
      if (entity.points.every(contains)) return true;
      return (
        crossing &&
        (entity.points.some(contains) ||
          segments(entity).some((edge) =>
            sides.some((side) => segmentIntersection(edge, side) !== null),
          ))
      );
    })
    .map((entity) => entity.id);
}

/** Exact model-space candidates; pixel tolerance is converted once at the boundary.
 * Priority precedes proximity, with input order breaking exact ties deterministically.
 */
export function findSnap(
  pointer: Point,
  entities: Entity[],
  zoom: number,
  tolerancePixels = 8,
  priority: readonly SnapKind[] = snapPriority,
  gridSpacing = 1,
  anchor?: Point,
): SnapCandidate | null {
  if (
    !(zoom > 0) ||
    !Number.isFinite(zoom) ||
    !(tolerancePixels >= 0) ||
    !Number.isFinite(tolerancePixels) ||
    !pointer.every(Number.isFinite)
  )
    return null;
  const tolerance = tolerancePixels / zoom;
  let best: SnapCandidate | null = null,
    bestRank = Infinity,
    bestDistance = Infinity;
  const offer = (point: Point, kind: SnapKind, entityId?: string) => {
    const rank = priority.indexOf(kind),
      delta = distance(pointer, point);
    if (rank < 0 || delta > tolerance || !point.every(Number.isFinite)) return;
    if (rank < bestRank || (rank === bestRank && delta < bestDistance)) {
      best = { point, kind, entityId };
      bestRank = rank;
      bestDistance = delta;
    }
  };
  offer([0, 0], 'origin');
  const neighbors: { primitive: Primitive; distance: number }[] = [];
  const gather = (primitive: Primitive, point: Point) => {
    const gap = distance(pointer, point);
    if (gap <= tolerance) neighbors.push({ primitive, distance: gap });
  };
  const seekIntersection = priority.includes('intersection');
  for (const entity of entities) {
    const add = (p: Point, kind: SnapKind) => offer(p, kind, entity.id);
    if (entity.type === 'circle' || entity.type === 'arc') {
      add(entity.points[0], 'center');
      if (entity.type === 'arc') {
        add(radial(entity, entity.start_angle), 'endpoint');
        add(radial(entity, entity.end_angle), 'endpoint');
      }
      for (const angle of [0, 90, 180, 270])
        if (entity.type === 'circle' || onArc(entity, angle))
          add(radial(entity, angle), 'quadrant');
      const center = entity.points[0];
      if (distance(pointer, center) > 0) {
        const angle = angleTo(center, pointer);
        if (onArc(entity, angle)) {
          const nearest = radial(entity, angle);
          add(nearest, 'nearest');
          if (seekIntersection) gather({ id: entity.id, radial: entity }, nearest);
        } else if (seekIntersection && entity.type === 'arc') {
          const primitive = { id: entity.id, radial: entity };
          const points = [entity.start_angle, entity.end_angle].map((end) => radial(entity, end));
          gather(
            primitive,
            distance(pointer, points[0]) < distance(pointer, points[1]) ? points[0] : points[1],
          );
        }
      } else if (seekIntersection)
        gather({ id: entity.id, radial: entity }, radial(entity, entity.start_angle));
      if (anchor && distance(anchor, center) > 1e-8) {
        const angle = angleTo(center, anchor);
        for (const a of [angle, angle + 180])
          if (onArc(entity, a)) add(radial(entity, a), 'perpendicular');
        const offset = entity.radius / distance(anchor, center);
        if (offset < 1) {
          const delta = (Math.acos(offset) * 180) / Math.PI;
          for (const a of [angle + delta, angle - delta])
            if (onArc(entity, a)) add(radial(entity, a), 'tangent');
        }
      }
    } else {
      for (const p of entity.points) add(p, 'endpoint');
      for (const segment of segments(entity)) {
        const [a, b] = segment;
        add([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], 'midpoint');
        if (!distance(a, b)) continue;
        const nearest = along(segment, Math.max(0, Math.min(1, projection(segment, pointer))));
        add(nearest, 'nearest');
        if (seekIntersection) gather({ id: entity.id, segment }, nearest);
        if (anchor) {
          const foot = projection(segment, anchor);
          if (foot >= 0 && foot <= 1) add(along(segment, foot), 'perpendicular');
        }
      }
    }
  }
  // Restrict quadratic pair work to the nearest curves in a dense pick region.
  const candidates = neighbors.sort((a, b) => a.distance - b.distance).slice(0, 72);
  for (let i = 0; i < candidates.length; i++) {
    const a = candidates[i].primitive;
    for (const { primitive: b } of candidates.slice(i + 1)) {
      for (const point of intersections(a, b)) offer(point, 'intersection', a.id);
    }
  }
  if (gridSpacing > 0 && Number.isFinite(gridSpacing))
    offer(pointer.map((v) => Math.round(v / gridSpacing) * gridSpacing) as Point, 'grid');
  return best;
}

export function orthogonalPoint(start: Point, end: Point): Point {
  return Math.abs(end[0] - start[0]) >= Math.abs(end[1] - start[1])
    ? [end[0], start[1]]
    : [start[0], end[1]];
}
