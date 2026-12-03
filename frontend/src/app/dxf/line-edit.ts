import { Entity, Point } from './model';
import { createArc } from './drawing-tools';

export type Segment = [Point, Point];
const epsilon = 1e-8;
const difference = (a: Point, b: Point): Point => [a[0] - b[0], a[1] - b[1]];
const dot = (a: Point, b: Point) => a[0] * b[0] + a[1] * b[1];
const cross = (a: Point, b: Point) => a[0] * b[1] - a[1] * b[0];
export const along = ([a, b]: Segment, t: number): Point => [
  a[0] + (b[0] - a[0]) * t,
  a[1] + (b[1] - a[1]) * t,
];
export function projection([a, b]: Segment, point: Point) {
  const direction = difference(b, a);
  return dot(difference(point, a), direction) / dot(direction, direction);
}

export function segments(entity: Entity): Segment[] {
  if (entity.type !== 'line' && entity.type !== 'polyline') return [];
  return entity.points
    .slice(0, entity.type === 'polyline' && entity.closed ? undefined : -1)
    .map((point, i) => [point, entity.points[(i + 1) % entity.points.length]]);
}

export function segmentIntersection(
  first: Segment,
  second: Segment,
  bounded = true,
): number | null {
  const u = difference(first[1], first[0]);
  const v = difference(second[1], second[0]);
  const denominator = cross(u, v);
  if (Math.abs(denominator) <= 1e-12 * Math.hypot(...u) * Math.hypot(...v)) return null;
  const delta = difference(second[0], first[0]);
  const t = cross(delta, v) / denominator;
  const s = cross(delta, u) / denominator;
  return (!bounded || (t >= 0 && t <= 1)) && s >= 0 && s <= 1 ? t : null;
}

export function radialIntersections(line: Segment, cutter: Entity, contacts = false): number[] {
  const center = cutter.points[0];
  const direction = difference(line[1], line[0]);
  const length = Math.hypot(...direction);
  if (length <= epsilon) return [];
  const unit: Point = [direction[0] / length, direction[1] / length];
  const delta = difference(center, line[0]);
  const perpendicular = Math.abs(cross(delta, unit));
  // A tangent contact does not divide the line into two sides of a cutting curve.
  if (
    perpendicular > cutter.radius + epsilon ||
    (!contacts && perpendicular >= cutter.radius - epsilon)
  )
    return [];
  const distance = dot(delta, unit);
  const half = Math.sqrt(
    Math.max(0, (cutter.radius - perpendicular) * (cutter.radius + perpendicular)),
  );
  const parameters = half
    ? [(distance - half) / length, (distance + half) / length]
    : [distance / length];
  if (cutter.type === 'circle') return parameters;
  const modulo = (angle: number) => ((angle % 360) + 360) % 360;
  const sweep = modulo(cutter.end_angle - cutter.start_angle);
  return parameters.filter((t) => {
    const p = difference(along(line, t), center);
    const angle = (Math.atan2(p[1], p[0]) * 180) / Math.PI;
    return sweep > 0 && modulo(angle - cutter.start_angle) <= sweep + 1e-9;
  });
}

/** Return the surviving line fragments, or null if the selected interval cannot be trimmed. */
export function trimLine(target: Entity, point: Point, cutters: Entity[]): Segment[] | null {
  if (target.type !== 'line') return null;
  const line: Segment = [target.points[0], target.points[1]];
  const length = Math.hypot(...difference(line[1], line[0]));
  if (length <= epsilon) return null;
  const tolerance = epsilon / length;
  const hit = Math.max(0, Math.min(1, projection(line, point)));
  const parameters = cutters
    .filter((item) => item.id !== target.id)
    .flatMap((item) =>
      item.type === 'circle' || item.type === 'arc'
        ? radialIntersections(line, item)
        : segments(item).map((edge) => segmentIntersection(line, edge)),
    )
    .filter((t): t is number => t !== null && t > tolerance && t < 1 - tolerance);
  if (!parameters.length || parameters.some((t) => Math.abs(t - hit) <= tolerance)) return null;
  let lower = 0;
  let upper = 1;
  for (const t of parameters) {
    if (t < hit) lower = Math.max(lower, t);
    else upper = Math.min(upper, t);
  }
  const ends: Segment[] = [];
  if (lower > 0) ends.push([line[0], along(line, lower)]);
  if (upper < 1) ends.push([along(line, upper), line[1]]);
  return ends;
}

export function splitLine(target: Entity, near: Point): Segment[] | null {
  if (target.type !== 'line') return null;
  const line: Segment = [target.points[0], target.points[1]];
  const parameter = projection(line, near);
  const tolerance = epsilon / Math.hypot(...difference(line[1], line[0]));
  if (!(parameter > tolerance && parameter < 1 - tolerance)) return null;
  const point = along(line, parameter);
  return [
    [line[0], point],
    [point, line[1]],
  ];
}

export function extendLine(target: Entity, near: Point, cutters: Entity[]): Segment[] | null {
  if (target.type !== 'line') return null;
  const line: Segment = [target.points[0], target.points[1]];
  const extendStart = projection(line, near) <= 0.5;
  const tolerance = epsilon / Math.hypot(...difference(line[1], line[0]));
  let best = extendStart ? -Infinity : Infinity;
  for (const cutter of cutters) {
    if (cutter.id === target.id) continue;
    const candidates =
      cutter.type === 'circle' || cutter.type === 'arc'
        ? radialIntersections(line, cutter, true)
        : segments(cutter).map((edge) => segmentIntersection(line, edge, false));
    for (const t of candidates) {
      if (t === null) continue;
      if (extendStart && t < -tolerance) best = Math.max(best, t);
      if (!extendStart && t > 1 + tolerance) best = Math.min(best, t);
    }
  }
  if (!Number.isFinite(best)) return null;
  return [extendStart ? [along(line, best), line[1]] : [line[0], along(line, best)]];
}

export function offsetCurve(entity: Entity, amount: number): Entity {
  if (!Number.isFinite(amount) || !amount) throw Error('Enter a nonzero offset distance.');
  if (entity.type === 'circle' || entity.type === 'arc')
    return { ...entity, radius: entity.radius + amount };
  if (entity.type !== 'line') throw Error('Offset supports individual lines, circles and arcs.');
  const direction = difference(entity.points[1], entity.points[0]);
  const size = Math.hypot(...direction);
  const offset: Point = [(-direction[1] * amount) / size, (direction[0] * amount) / size];
  return { ...entity, points: entity.points.map(([x, y]) => [x + offset[0], y + offset[1]]) };
}

export function finishCorner(
  first: Entity,
  second: Entity,
  mode: 'fillet' | 'chamfer',
  size: number,
): Entity[] {
  if (first.type !== 'line' || second.type !== 'line' || !Number.isFinite(size) || size <= epsilon)
    throw Error('Choose two lines and enter a positive corner size.');
  const i = first.points.findIndex((p) =>
    second.points.some((q) => Math.hypot(...difference(p, q)) <= epsilon),
  );
  if (i < 0) throw Error('The lines must have a shared endpoint.');
  const corner = first.points[i];
  const j = second.points.findIndex((p) => Math.hypot(...difference(p, corner)) <= epsilon);
  const directions = [
    difference(first.points[1 - i], corner),
    difference(second.points[1 - j], corner),
  ];
  const lengths = directions.map((d) => Math.hypot(...d));
  if (lengths.some((length) => length <= epsilon))
    throw Error('Corner lines must have nonzero length.');
  const [a, b] = directions.map(([x, y], index): Point => [x / lengths[index], y / lengths[index]]);
  const halfAngle = Math.acos(Math.max(-1, Math.min(1, dot(a, b)))) / 2;
  if (halfAngle <= 1e-8 || Math.PI / 2 - halfAngle <= 1e-8)
    throw Error('Corner lines must be noncollinear.');
  const setback = mode === 'chamfer' ? size : size / Math.tan(halfAngle);
  if (setback >= Math.min(...lengths) - epsilon)
    throw Error('The corner size is too large for its two lines.');
  const pointAt = (u: Point, distance: number): Point => [
    corner[0] + u[0] * distance,
    corner[1] + u[1] * distance,
  ];
  const p = pointAt(a, setback),
    q = pointAt(b, setback);
  const pointA = first.points.map((point, k) => (k === i ? p : point));
  const pointB = second.points.map((point, k) => (k === j ? q : point));
  let fill: Entity = { ...first, type: 'line', points: [p, q] };
  if (mode === 'fillet') {
    const bisector: Point = [a[0] + b[0], a[1] + b[1]];
    const near = (size / Math.sin(halfAngle) - size) / Math.hypot(...bisector);
    fill = { ...fill, type: 'arc', ...createArc('3-Point', [p, pointAt(bisector, near), q]) };
  }
  return [{ ...first, points: pointA }, { ...second, points: pointB }, fill];
}
