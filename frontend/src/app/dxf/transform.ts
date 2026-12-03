import { Entity, Point } from './model';

export const transformTools = ['move', 'copy', 'rotate', 'scale', 'mirror', 'pattern'] as const;
type TransformTool = (typeof transformTools)[number];
export function isTransformTool(value: string): value is TransformTool {
  return (transformTools as readonly string[]).includes(value);
}
export const copiesGeometry = (tool: TransformTool) => ['copy', 'mirror', 'pattern'].includes(tool);
export const pivotTool = (tool: string) => tool === 'rotate' || tool === 'scale';

const normalizedAngle = (angle: number) => ((angle % 360) + 360) % 360;
export function transformed(
  entities: Entity[],
  tool: TransformTool,
  start: Point,
  end: Point,
  amount: number,
  total: number,
): Entity[] {
  const [dx, dy] = [end[0] - start[0], end[1] - start[1]];
  const length = Math.hypot(dx, dy);
  if (!pivotTool(tool) && length <= 1e-8) throw Error('Choose distinct points for this operation.');
  if (tool === 'scale' && (!Number.isFinite(amount) || amount <= 0 || amount === 1))
    throw Error('Enter a positive scale factor other than one.');
  if (tool === 'rotate' && (!Number.isFinite(amount) || !normalizedAngle(amount)))
    throw Error('Enter a nonzero rotation other than a full turn.');
  if (tool === 'pattern' && (!Number.isInteger(total) || total < 2 || total > 100))
    throw Error('Enter 2 to 100 total instances.');
  const angle =
    tool === 'rotate'
      ? normalizedAngle(amount)
      : tool === 'mirror'
        ? (Math.atan2(dy, dx) * 180) / Math.PI
        : 0;
  const radians = ((tool === 'mirror' ? 2 * angle : angle) * Math.PI) / 180;
  const cosine = Math.cos(radians),
    sine = Math.sin(radians);
  const instances = tool === 'pattern' ? total - 1 : 1;
  return Array.from({ length: instances }, (_, i) =>
    entities.map((entity) => {
      const points = entity.points.map(([x, y]): Point => {
        const [u, v] = [x - start[0], y - start[1]];
        if (tool === 'scale') return [start[0] + amount * u, start[1] + amount * v];
        if (tool === 'rotate')
          return [start[0] + cosine * u - sine * v, start[1] + sine * u + cosine * v];
        if (tool === 'mirror')
          return [start[0] + cosine * u + sine * v, start[1] + sine * u - cosine * v];
        return [x + dx * (i + 1), y + dy * (i + 1)];
      });
      const copy = { ...entity, points };
      if (tool === 'scale' && (entity.type === 'circle' || entity.type === 'arc'))
        copy.radius *= amount;
      if (entity.type === 'arc' && tool === 'rotate') {
        copy.start_angle = normalizedAngle(entity.start_angle + angle);
        copy.end_angle = normalizedAngle(entity.end_angle + angle);
      }
      if (entity.type === 'arc' && tool === 'mirror') {
        copy.start_angle = normalizedAngle(2 * angle - entity.end_angle);
        copy.end_angle = normalizedAngle(2 * angle - entity.start_angle);
      }
      return copy;
    }),
  ).flat();
}
