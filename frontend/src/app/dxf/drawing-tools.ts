import { Entity, Point } from './model';

export const arcMethods = [
  '3-Point',
  'Start, Center, End',
  'Start, Center, Angle',
  'Start, Center, Length',
  'Start, End, Angle',
  'Start, End, Direction',
  'Start, End, Radius',
  'Center, Start, End',
  'Center, Start, Angle',
  'Center, Start, Length',
] as const;
export type ArcMethod = (typeof arcMethods)[number];
export type ArcGeometry = Pick<Entity, 'points' | 'radius' | 'start_angle' | 'end_angle'>;
const EPS = 1e-8;
const norm = (a: number) => ((a % 360) + 360) % 360;
const angle = (c: Point, p: Point) => (Math.atan2(p[1] - c[1], p[0] - c[0]) * 180) / Math.PI;
const distance = (a: Point, b: Point) => Math.hypot(a[0] - b[0], a[1] - b[1]);
export function validPoint(p: Point): boolean {
  return p.every((v) => Number.isFinite(v) && Math.abs(v) <= 1e9);
}
export function validVertices(points: Point[], closed: boolean): boolean {
  if (points.length < (closed ? 3 : 2) || points.length > 10000 || !points.every(validPoint))
    return false;
  if (points.slice(1).some((p, i) => distance(p, points[i]) <= EPS)) return false;
  if (
    closed &&
    (distance(points[0], points[points.length - 1]) <= EPS ||
      new Set(points.map((p) => JSON.stringify(p))).size < 3)
  )
    return false;
  return true;
}

/** Native arcs and DXF use counterclockwise angles. Negative sweeps swap ends. */
function canonical(center: Point, radius: number, start: number, sweep: number): ArcGeometry {
  if (
    !validPoint(center) ||
    !Number.isFinite(radius) ||
    radius <= EPS ||
    radius > 1e9 ||
    !Number.isFinite(sweep) ||
    Math.abs(sweep) <= 1e-7 ||
    Math.abs(sweep) >= 360 - 1e-7
  )
    throw Error('Arc must have a positive radius and a sweep between 0 and 360 degrees.');
  return {
    points: [center],
    radius,
    start_angle: norm(sweep < 0 ? start + sweep : start),
    end_angle: norm(sweep < 0 ? start : start + sweep),
  };
}

/** Input order follows the selected method. Length means chord length, in drawing units.
 * Positive scalar angles turn CCW; negative turn CW. Radius mode uses a positive
 * radius, minor arc, and an explicit clockwise choice to select the side.
 */
export function createArc(
  method: ArcMethod,
  points: Point[],
  scalar = 90,
  clockwise = false,
): ArcGeometry {
  if (
    method === 'Center, Start, End' ||
    method === 'Center, Start, Angle' ||
    method === 'Center, Start, Length'
  ) {
    const [center, start, ...rest] = points;
    const reordered = start && center ? [start, center, ...rest] : [];
    const equivalent =
      method === 'Center, Start, End'
        ? 'Start, Center, End'
        : method === 'Center, Start, Angle'
          ? 'Start, Center, Angle'
          : 'Start, Center, Length';
    return createArc(equivalent, reordered, scalar, clockwise);
  }
  const needed =
    method === '3-Point' || method === 'Start, Center, End' || method === 'Start, End, Direction'
      ? 3
      : 2;
  if (points.length !== needed || !points.every(validPoint) || !Number.isFinite(scalar))
    throw Error('Supply finite coordinates and a valid arc parameter.');
  const [a, b, c] = points;
  if (distance(a, b) <= EPS) throw Error('Choose distinct points.');
  if (method === '3-Point') {
    // Local coordinates avoid subtracting squared absolute coordinates.
    const u: Point = [b[0] - a[0], b[1] - a[1]],
      v: Point = [c[0] - a[0], c[1] - a[1]];
    const cross = u[0] * v[1] - u[1] * v[0];
    if (Math.abs(cross) <= 1e-10 * Math.hypot(...u) * Math.hypot(...v))
      throw Error('Three arc points must be distinct and non-collinear.');
    const uu = u[0] ** 2 + u[1] ** 2,
      vv = v[0] ** 2 + v[1] ** 2;
    const center: Point = [
      a[0] + (uu * v[1] - vv * u[1]) / (2 * cross),
      a[1] + (u[0] * vv - v[0] * uu) / (2 * cross),
    ];
    const start = angle(center, a),
      end = angle(center, c),
      mid = angle(center, b);
    const sweep = norm(end - start);
    return canonical(
      center,
      distance(center, a),
      start,
      norm(mid - start) < sweep ? sweep : sweep - 360,
    );
  }
  if (method.startsWith('Start, Center,')) {
    const radius = distance(a, b),
      start = angle(b, a);
    let sweep: number;
    if (method === 'Start, Center, End') {
      if (distance(b, c) <= EPS) throw Error('End direction cannot equal the center.');
      sweep = norm(angle(b, c) - start);
      if (clockwise) sweep -= 360;
    } else if (method === 'Start, Center, Angle') sweep = scalar;
    else {
      if (scalar <= EPS || scalar > 2 * radius)
        throw Error('Chord length must be greater than zero and no greater than the diameter.');
      sweep = ((2 * Math.asin(scalar / (2 * radius)) * 180) / Math.PI) * (clockwise ? -1 : 1);
    }
    return canonical(b, radius, start, sweep);
  }
  const dx = b[0] - a[0],
    dy = b[1] - a[1],
    chord = Math.hypot(dx, dy);
  const mid: Point = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  if (method === 'Start, End, Direction') {
    // The third point specifies the tangent direction leaving the start.
    const tx = c[0] - a[0],
      ty = c[1] - a[1],
      tl = Math.hypot(tx, ty);
    const denominator = 2 * (-ty * dx + tx * dy);
    if (tl <= EPS || Math.abs(denominator) <= 1e-10 * tl * chord)
      throw Error('Start tangent must not be parallel to the chord.');
    const factor = (chord * chord) / denominator;
    const center: Point = [a[0] - ty * factor, a[1] + tx * factor];
    const start = angle(center, a),
      sweep = norm(angle(center, b) - start);
    return canonical(center, distance(center, a), start, factor > 0 ? sweep : sweep - 360);
  }
  let sweep = scalar;
  if (method === 'Start, End, Radius') {
    if (scalar < chord / 2 || scalar <= EPS || scalar > 1e9)
      throw Error('Radius must be at least half the chord length.');
    sweep = ((2 * Math.asin(chord / (2 * scalar)) * 180) / Math.PI) * (clockwise ? -1 : 1);
  }
  if (Math.abs(sweep) <= 1e-7 || Math.abs(sweep) >= 360 - 1e-7)
    throw Error('Enter a signed angle between -360 and 360 degrees, excluding zero.');
  const height = chord / (2 * Math.tan((sweep * Math.PI) / 360));
  const center: Point = [mid[0] - (dy / chord) * height, mid[1] + (dx / chord) * height];
  return canonical(center, distance(center, a), angle(center, a), sweep);
}

export function arcPreview(arc: ArcGeometry): Point[] {
  const sweep = norm(arc.end_angle - arc.start_angle);
  return Array.from({ length: 97 }, (_, i) => {
    const theta = ((arc.start_angle + (sweep * i) / 96) * Math.PI) / 180;
    return [
      arc.points[0][0] + arc.radius * Math.cos(theta),
      arc.points[0][1] + arc.radius * Math.sin(theta),
    ];
  });
}

export function rectanglePoints(first: Point, second: Point, centered: boolean): Point[] {
  const a: Point = centered ? [2 * first[0] - second[0], 2 * first[1] - second[1]] : first;
  return [a, [second[0], a[1]], second, [a[0], second[1]]];
}

export function polygonPoints(center: Point, vertex: Point, count: number): Point[] {
  const radius = distance(center, vertex);
  if (!Number.isInteger(count) || count < 3 || count > 128 || radius <= EPS)
    throw Error('Choose 3 to 128 sides and a vertex distinct from the polygon center.');
  const start = Math.atan2(vertex[1] - center[1], vertex[0] - center[0]);
  return Array.from({ length: count }, (_, i) => {
    const angle = start + (2 * Math.PI * i) / count;
    return [center[0] + radius * Math.cos(angle), center[1] + radius * Math.sin(angle)];
  });
}

export function continuationFrame(source: Entity) {
  let start: Point, tangent: Point;
  if (source.type === 'line') {
    const [a, b] = source.points;
    start = b;
    tangent = [b[0] - a[0], b[1] - a[1]];
  } else if (source.type === 'arc' && norm(source.end_angle - source.start_angle) > EPS) {
    const [x, y] = source.points[0],
      theta = (source.end_angle * Math.PI) / 180;
    start = [x + source.radius * Math.cos(theta), y + source.radius * Math.sin(theta)];
    tangent = [-Math.sin(theta), Math.cos(theta)];
  } else {
    throw Error('Select one line or a valid arc to continue.');
  }
  const length = Math.hypot(...tangent);
  if (length <= EPS) throw Error('Choose a source with a nonzero tangent.');
  const direction: Point = [start[0] + tangent[0] / length, start[1] + tangent[1] / length];
  return { start, direction };
}

export function continueArc(source: Entity, end: Point): ArcGeometry {
  const { start, direction } = continuationFrame(source);
  return createArc('Start, End, Direction', [start, end, direction]);
}

/** Exact input bypasses snapping/tracking: x,y; @dx,dy; @distance<angle. */
export function parseCoordinate(text: string, origin?: Point, unit?: string | null): Point {
  const raw = text.trim(),
    relative = raw.startsWith('@'),
    value = relative ? raw.slice(1) : raw;
  if (relative && !origin)
    throw Error('Place the first point before entering relative coordinates.');
  const polar = value.includes('<');
  const parts = value.split(polar ? '<' : ',');
  if (parts.length !== 2) throw Error('Use x,y, @dx,dy or @distance<angle (degrees).');
  let x = inputLength(parts[0], unit);
  const angleText = parts[1].trim().replace(/\s*(?:deg|°)$/i, '');
  let y = polar ? Number(angleText) : inputLength(parts[1], unit);
  if (polar && (!angleText || !Number.isFinite(y))) throw Error('Enter a finite angle in degrees.');
  if (polar) {
    if (!relative || x <= 0) throw Error('Distance/angle input uses @positive-distance<angle.');
    const theta = (y * Math.PI) / 180;
    y = x * Math.sin(theta);
    x *= Math.cos(theta);
  }
  const result: Point = [x + (relative ? origin![0] : 0), y + (relative ? origin![1] : 0)];
  if (!validPoint(result)) throw Error('Coordinates must be finite and within ±1e9.');
  return result;
}

function inputLength(text: string, unit?: string | null) {
  const match = /^([+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?)\s*(mm|cm|m|in|ft)?$/i.exec(
    text.trim(),
  );
  if (!match || !Number.isFinite(Number(match[1])))
    throw Error('Enter a length with optional mm, cm, m, in or ft.');
  if (!match[2]) return Number(match[1]);
  const mm: Record<string, number> = { mm: 1, cm: 10, m: 1000, in: 25.4, ft: 304.8 };
  if (!unit || !Object.hasOwn(mm, unit))
    throw Error('Assign drawing units before using unit suffixes.');
  return (Number(match[1]) * mm[match[2].toLowerCase()]) / mm[unit];
}
