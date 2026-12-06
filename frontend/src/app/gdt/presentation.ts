import type { Point, Sketch } from '../dxf/model';
import { characteristics } from './model';

export interface EngineeringMark {
  id: string;
  anchor: Point;
  level: number;
  cells: string[];
}

export function engineeringMarks(sketch: Pick<Sketch, 'entities' | 'gdt'>): EngineeringMark[] {
  const entities = new Map(sketch.entities.map((entity) => [entity.id, entity]));
  const datums = new Map(
    sketch.gdt?.flatMap((record) => record.kind === 'datum' ? [[record.id, record.label] as const] : []),
  );
  const frames = new Map(
    sketch.gdt?.flatMap((record) => record.kind === 'datum_frame' ? [[record.id, record.datum_ids] as const] : []),
  );
  const levels = new Map<string, number>();
  const marks: EngineeringMark[] = [];
  for (const record of sketch.gdt ?? []) {
    if (record.kind !== 'datum' && record.kind !== 'feature_control') continue;
    const entity = entities.get(record.entity_id);
    if (!entity) continue;
    const level = levels.get(entity.id) ?? 0;
    levels.set(entity.id, level + 1);
    const anchor: Point = entity.type === 'circle' || entity.type === 'arc'
      ? [entity.points[0][0] + entity.radius, entity.points[0][1]]
      : entity.points[0];
    const cells = record.kind === 'datum' ? [record.label] : [
      characteristics[record.characteristic][1],
      (record.zone === 'diametrical' ? 'Ø' : '') + record.tolerance.toString() +
        (record.modifier === 'MMC' ? ' Ⓜ' : record.modifier === 'LMC' ? ' Ⓛ' : ''),
      ...(frames.get(record.datum_frame_id ?? '') ?? []).map((id) => datums.get(id) ?? '?'),
    ];
    marks.push({ id: record.id, anchor, level, cells });
  }
  return marks;
}
