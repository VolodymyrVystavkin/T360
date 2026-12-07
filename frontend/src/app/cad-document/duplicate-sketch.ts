import { newId } from '../core/id';
import type { Sketch } from '../dxf/model';

/** Copy sketch-local identities together with every native reference to them. */
export function duplicateSketchGeometry(source: Sketch): Sketch {
  const sketch = structuredClone(source);
  const ids = new Map<string, string>();
  const copyId = (id: string) => {
    let copy = ids.get(id);
    if (!copy) {
      copy = newId();
      ids.set(id, copy);
    }
    return copy;
  };

  sketch.drawing_id = newId();
  sketch.revision = 1;
  for (const entity of sketch.entities) {
    entity.id = copyId(entity.id);
    entity.revision = 1;
  }
  for (const dimension of sketch.annotations) {
    dimension.id = copyId(dimension.id);
    dimension.refs = dimension.refs.map(copyId);
    dimension.revision = 1;
  }
  for (const constraint of sketch.constraints ?? []) {
    constraint.id = copyId(constraint.id);
    for (const ref of constraint.refs) ref.entity_id = copyId(ref.entity_id);
  }
  for (const record of sketch.gdt ?? []) {
    record.id = copyId(record.id);
    switch (record.kind) {
      case 'datum':
        record.entity_id = copyId(record.entity_id);
        break;
      case 'datum_frame':
        record.datum_ids = record.datum_ids.map(copyId);
        break;
      case 'feature_control':
        record.entity_id = copyId(record.entity_id);
        if (record.datum_frame_id) record.datum_frame_id = copyId(record.datum_frame_id);
        break;
      case 'dimension_designation':
        record.annotation_id = copyId(record.annotation_id);
        break;
    }
  }
  return sketch;
}
