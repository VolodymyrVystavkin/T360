import { emptyPart, normalizeDocumentSketch, type CadDocument } from '../cad-document/model';
import { emptySketch, newEntity } from '../dxf/model';
import { modelingSignature, partModelRequest } from './part-model';

function part(): CadDocument {
  const polygon = {
    ...newEntity('polyline', [[0, 0], [10, 0], [10, 5], [0, 5]]), id: 'outline', closed: true,
  };
  const sketches = [normalizeDocumentSketch({
    ...emptySketch('YZ'), drawing_id: 'unused',
  }, 'Reference', true), normalizeDocumentSketch({
    ...emptySketch('XZ'), drawing_id: 'wall', entities: [polygon],
  }, 'Wall', true), normalizeDocumentSketch({
    ...emptySketch('XY'), drawing_id: 'base', entities: [polygon],
  }, 'Base', true)];
  return {
    ...emptyPart('mm', 'bracket'), sketches, active_sketch_id: 'unused', features: [
      { sketch_id: 'base', recipe: { id: 'base-pad', kind: 'extrude', boundary_id: 'outline', depth: 2, hole_ids: [] } },
      { sketch_id: 'wall', recipe: { id: 'wall-pad', kind: 'extrude', boundary_id: 'outline', depth: 2, hole_ids: [] } },
      { sketch_id: 'base', recipe: { id: 'bracket', kind: 'union', base_id: 'base-pad', tool_id: 'wall-pad' } },
    ],
  };
}

describe('part modeling identity', () => {
  it('uses owner order for request sources and preserves the global recipe order', () => {
    const document = part();
    const request = partModelRequest(document)!;
    expect(request.sketches.map(({ drawing_id, plane }) => [drawing_id, plane])).toEqual([
      ['base', 'XY'], ['wall', 'XZ'],
    ]);
    expect(request.features).toBe(document.features);
    expect(request.display_id).toBe('bracket');
  });

  it('changes with document identity, owner, plane, geometry, units, recipe, order, or display', () => {
    const document = part();
    const signature = (display?: string) => modelingSignature(partModelRequest(document, display));
    const original = signature();
    const changes: ((value: CadDocument) => void)[] = [
      (doc) => { doc.document_id = 'other'; },
      (doc) => { doc.features[1].sketch_id = 'base'; },
      (doc) => { doc.sketches[1].sketch.plane = 'YZ'; },
      (doc) => { doc.sketches[1].sketch.entities[0].points[2][1] = 8; },
      (doc) => {
        doc.units = 'cm';
        doc.sketches.forEach(({ sketch }) => { sketch.units = 'cm'; });
      },
      (doc) => {
        const recipe = doc.features[0].recipe;
        if (recipe.kind !== 'extrude') throw new Error('Expected an extrusion.');
        recipe.depth = 3;
      },
      (doc) => { [doc.features[0], doc.features[1]] = [doc.features[1], doc.features[0]]; },
    ];
    for (const change of changes) {
      const variant = structuredClone(document);
      change(variant);
      expect(modelingSignature(partModelRequest(variant))).not.toBe(original);
    }
    expect(signature('base-pad')).not.toBe(original);
  });

  it('reuses the same geometry across selection, names, visibility, and unused or annotation-only edits', () => {
    const document = part();
    const original = modelingSignature(partModelRequest(document));
    document.name = 'Renamed part';
    document.active_sketch_id = 'base';
    document.revision++;
    const [unused, wall, base] = document.sketches;
    unused.sketch.entities.push(newEntity('line', [[0, 1], [0, 2]]));
    unused.sketch.revision++;
    wall.name = 'Renamed wall';
    wall.visible = false;
    base.sketch.gdt = [{ id: 'datum-a', kind: 'datum', entity_id: 'outline', label: 'A' }];
    base.sketch.revision++;
    expect(modelingSignature(partModelRequest(document))).toBe(original);
  });
});
