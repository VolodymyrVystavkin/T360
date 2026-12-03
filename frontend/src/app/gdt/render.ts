import Konva from 'konva';
import { Point, Sketch } from '../dxf/model';
import { characteristics } from './model';

export function engineeringSymbols(
  sketch: Sketch,
  screen: (point: Point) => Point,
  color: string,
  background: string,
) {
  const group = new Konva.Group({ listening: false });
  const entities = new Map(sketch.entities.map((e) => [e.id, e]));
  const datums = new Map(
    sketch.gdt?.flatMap((r) => (r.kind === 'datum' ? [[r.id, r.label] as const] : [])),
  );
  const frames = new Map(
    sketch.gdt?.flatMap((r) => (r.kind === 'datum_frame' ? [[r.id, r.datum_ids] as const] : [])),
  );
  const offsets = new Map<string, number>();
  for (const record of sketch.gdt ?? []) {
    if (record.kind !== 'datum' && record.kind !== 'feature_control') continue;
    const entity = entities.get(record.entity_id);
    if (!entity) continue;
    const [x, y] = screen(
      entity.type === 'circle' || entity.type === 'arc'
        ? [entity.points[0][0] + entity.radius, entity.points[0][1]]
        : entity.points[0],
    );
    const levels = offsets.get(entity.id) ?? 0;
    offsets.set(entity.id, levels + 1);
    const px = x + 20,
      py = y - 25 - 24 * levels;
    const content =
      record.kind === 'datum'
        ? [record.label]
        : [
            characteristics[record.characteristic][1],
            (record.zone === 'diametrical' ? 'Ø' : '') +
              record.tolerance.toString() +
              (record.modifier === 'MMC' ? ' Ⓜ' : record.modifier === 'LMC' ? ' Ⓛ' : ''),
            ...(frames.get(record.datum_frame_id ?? '') ?? []).map((id) => datums.get(id) ?? '?'),
          ];
    group.add(new Konva.Line({ points: [x, y, px, py + 10], stroke: color, strokeWidth: 1 }));
    let left = px;
    for (const cell of content) {
      const label = new Konva.Text({
        x: left,
        y: py,
        text: cell,
        fontFamily: 'sans-serif',
        fontSize: 13,
        fill: color,
        padding: 4,
      });
      group.add(
        new Konva.Rect({
          x: left,
          y: py,
          width: label.width(),
          height: label.height(),
          stroke: color,
          strokeWidth: 1,
          fill: background,
        }),
        label,
      );
      left += label.width();
    }
  }
  return group;
}
