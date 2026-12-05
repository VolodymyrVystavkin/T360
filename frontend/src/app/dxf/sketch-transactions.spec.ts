import { TestBed } from '@angular/core/testing';
import { CadDocumentStore } from '../cad-document/store';
import { WorkspaceStorage } from '../core/workspace-storage';
import { makeAnnotation } from './annotations';
import { emptySketch, newEntity } from './model';
import { SketchEditSession } from './sketch-edit-session';
import { SketchTransactions } from './sketch-transactions';

describe('Sketch transactions', () => {
  beforeEach(() => TestBed.configureTestingModule({ providers: [SketchTransactions] }));

  it('deletes geometry and related dimensions, constraints and GD&T in one undo step', () => {
    const storage = TestBed.inject(WorkspaceStorage);
    storage.useAccount('test-account');
    const sketch = emptySketch();
    const line = newEntity('line', [
      [0, 0],
      [10, 0],
    ]);
    sketch.entities = [line];
    const dimension = makeAnnotation('horizontal', [line.id], sketch, 'manual')!;
    sketch.annotations = [dimension];
    sketch.constraints = [{ id: 'horizontal', kind: 'horizontal', refs: [{ entity_id: line.id }] }];
    sketch.gdt = [
      { id: 'datum-a', kind: 'datum', label: 'A', entity_id: line.id },
      {
        id: 'basic-size',
        kind: 'dimension_designation',
        designation: 'basic',
        annotation_id: dimension.id,
      },
    ];
    const documents = TestBed.inject(CadDocumentStore);
    documents.replaceSketch({ name: 'Linked sketch', sketch });
    const transactions = TestBed.inject(SketchTransactions);
    const before = transactions.working().sketch;

    expect(transactions.geometry({ remove: new Set([line.id]) })).toBe(true);
    expect(transactions.working().sketch).toMatchObject({
      entities: [],
      annotations: [],
      constraints: [],
      gdt: [],
    });
    expect(transactions.undo()).toBe(true);
    expect(transactions.canUndo).toBe(false);
    expect(transactions.working().sketch).toMatchObject({
      drawing_id: before.drawing_id,
      entities: before.entities,
      annotations: before.annotations,
      constraints: before.constraints,
      gdt: before.gdt,
    });
    expect(transactions.redo()).toBe(true);
    expect(transactions.working().sketch.entities).toEqual([]);
  });

  it('rejects old edits and undo after a project or account switch', () => {
    const storage = TestBed.inject(WorkspaceStorage);
    storage.useAccount('old-account');
    storage.useProject('same-project-id');
    const transactions = TestBed.inject(SketchTransactions);
    transactions.geometry({ add: [newEntity('circle', [[1, 1]], 2)] });
    const old = transactions.version();
    expect(transactions.canUndo).toBe(true);
    storage.useAccount('new-account');
    storage.useProject('same-project-id');
    const incoming = transactions.version();
    expect(transactions.canUndo).toBe(false);
    expect(transactions.undo()).toBe(false);
    expect(
      transactions.edit((draft) => {
        draft.units = 'in';
      }, old),
    ).toBe(false);
    expect(transactions.replace({ name: 'Old import', sketch: emptySketch() }, old)).toBe(false);
    expect(transactions.version()).toBe(incoming);
    expect(transactions.drawing()).toBeNull();
  });
});

describe('Unified sketch edit session', () => {
  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [SketchEditSession, SketchTransactions] });
    TestBed.inject(WorkspaceStorage).useAccount('staged-account');
  });

  it('keeps edits and undo in memory, then publishes one snapshot with the original IDs and metadata', () => {
    const documents = TestBed.inject(CadDocumentStore);
    const session = TestBed.inject(SketchEditSession);
    const transactions = TestBed.inject(SketchTransactions);
    const sketch = emptySketch();
    const circle = newEntity('circle', [[0, 0]], 12);
    sketch.entities = [circle];
    sketch.annotations = [makeAnnotation('diameter', [circle.id], sketch, 'manual')!];
    sketch.constraints = [{
      id: 'size', kind: 'radius', refs: [{ entity_id: circle.id }], value: 12,
    }];
    sketch.gdt = [{ id: 'datum', kind: 'datum', label: 'A', entity_id: circle.id }];
    documents.replaceSketch({ name: 'Profile', sketch }, documents.snapshot(), [
      { id: 'extrusion', kind: 'extrude', boundary_id: circle.id, depth: 5, hole_ids: [] },
    ]);
    const before = documents.snapshot();
    const write = vi.spyOn(TestBed.inject(WorkspaceStorage), 'write');
    session.begin();
    transactions.rename('Profile with references');
    transactions.geometry({ add: [newEntity('line', [[1, 1], [6, 2]])] });
    expect(transactions.undo()).toBe(true);
    expect(transactions.working().sketch.entities).toEqual([circle]);
    expect(transactions.redo()).toBe(true);
    expect(transactions.working().sketch.entities).toHaveLength(2);
    expect(documents.snapshot()).toBe(before);
    expect(write).not.toHaveBeenCalled();

    expect(session.commit()).toBe(true);
    expect(write).toHaveBeenCalledExactlyOnceWith('t360-cad-document', expect.any(Object));
    expect(session.current()).toBeNull();
    expect(documents.document()?.revision).toBeGreaterThan(before.document!.revision);
    expect(documents.drawing()).toMatchObject({
      name: 'Profile with references',
      sketch: {
        drawing_id: sketch.drawing_id,
        entities: [circle, expect.objectContaining({ type: 'line' })],
        annotations: sketch.annotations,
        constraints: sketch.constraints,
        gdt: sketch.gdt,
      },
    });
    expect(documents.features()).toMatchObject([{ id: 'extrusion', boundary_id: circle.id }]);
    expect(transactions.geometry({ remove: new Set([circle.id]) })).toBe(false);
  });

  it('rejects callbacks from a canceled edit, even when the next edit starts from the same snapshot', () => {
    const documents = TestBed.inject(CadDocumentStore);
    const session = TestBed.inject(SketchEditSession);
    const transactions = TestBed.inject(SketchTransactions);
    const before = documents.snapshot();
    session.begin();
    const oldEdit = transactions.version();
    transactions.geometry({ add: [newEntity('circle', [[0, 0]], 5)] });
    session.cancel();
    expect(documents.snapshot()).toBe(before);

    session.begin();
    expect(transactions.version()).not.toBe(oldEdit);
    expect(transactions.replace({ name: 'Old import', sketch: emptySketch() }, oldEdit)).toBe(false);
    expect(transactions.working().sketch.entities).toEqual([]);
    expect(transactions.canUndo).toBe(false);
  });

  it('refuses to publish over a newer committed snapshot or into a different account', () => {
    const documents = TestBed.inject(CadDocumentStore);
    const session = TestBed.inject(SketchEditSession);
    const transactions = TestBed.inject(SketchTransactions);
    const storage = TestBed.inject(WorkspaceStorage);
    storage.useProject('same-project-id');
    session.begin();
    transactions.rename('Staged name');
    documents.replaceSketch({ name: 'Newer document', sketch: emptySketch() });
    const newer = documents.snapshot();
    expect(session.commit()).toBe(false);
    expect(documents.snapshot()).toBe(newer);

    storage.useAccount('second-account');
    storage.useProject('same-project-id');
    expect(session.current()).toBeNull();
    expect(session.commit()).toBe(false);
    expect(storage.read('t360-cad-document')).toBeNull();
    expect(documents.drawing()).toBeNull();
  });
});
