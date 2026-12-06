import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { SketchEditor } from './sketch-editor';
import { seedLegacySketch, seedSketch } from './editor-test-support';
import { CadDocumentStore } from '../cad-document/store';
import { newEntity, normalizeSketch } from './model';
import { geometryError } from './geometry-validation';
import { findSnap } from './snapping';

describe('sketch core transactions and exact input', () => {
  let editor: SketchEditor;
  beforeEach(() => {
    localStorage.clear();
    TestBed.configureTestingModule({
      imports: [SketchEditor],
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    editor = TestBed.createComponent(SketchEditor).componentInstance;
  });
  function exact(text: string) {
    editor.coordinateInput = text;
    editor.submitCoordinate();
  }
  it('uses exact absolute and relative polar line input with a single undoable commit', () => {
    editor.setTool('line');
    exact('1.25,2.5');
    expect(editor.sketch.entities).toHaveLength(0);
    exact('@10<90');
    const line = editor.sketch.entities[0];
    expect(line.points[0]).toEqual([1.25, 2.5]);
    expect(line.points[1][0]).toBeCloseTo(1.25, 10);
    expect(line.points[1][1]).toBeCloseTo(12.5, 10);
    expect(editor.canUndo).toBe(true);
    editor.undo();
    expect(editor.sketch.entities).toHaveLength(0);
    editor.redo();
    expect(editor.sketch.entities[0].id).toBe(line.id);
  });
  it('rejects a flat rectangle without losing its first point or history', () => {
    editor.setTool('rectangle');
    exact('0,0');
    exact('100,0');
    expect(editor.sketch.entities).toHaveLength(0);
    expect(editor.canUndo).toBe(false);
    expect(editor.start).toEqual([0, 0]);
    exact('100,40');
    expect(editor.sketch.entities[0].points).toEqual([
      [0, 0],
      [100, 0],
      [100, 40],
      [0, 40],
    ]);
    expect(editor.sketch.entities[0].closed).toBe(true);
  });
  it('creates an exact radius circle and cancels a partial draft without adding geometry', () => {
    editor.setTool('circle');
    exact('5,10');
    exact('@20,0');
    expect(editor.sketch.entities[0].radius).toBe(20);
    exact('8,9');
    editor.key(new KeyboardEvent('keydown', { key: 'Backspace' }));
    expect(editor.start).toBeNull();
    expect(editor.sketch.entities).toHaveLength(1);
  });
  it('accepts exact circle diameter at creation and rejects invalid sizes without losing the center', () => {
    editor.setTool('circle');
    exact('10,20');
    editor.circleSizeMode = 'diameter';
    editor.circleSize = -40;
    editor.finishCircle();
    expect(editor.sketch.entities).toHaveLength(0);
    expect(editor.start).toEqual([10, 20]);
    editor.circleSize = 40;
    editor.finishCircle();
    expect(editor.sketch.entities[0].radius).toBe(20);
    expect(editor.sketch.entities[0].points).toEqual([[10, 20]]);
  });
  it('selects visible geometry, deletes it atomically, removes orphan dimensions and restores references', () => {
    const a = newEntity('circle', [[10, 10]], 5);
    const b = newEntity('line', [
      [10, 20],
      [30, 20],
    ]);
    const hidden = { ...newEntity('circle', [[40, 10]], 2), layer: 'Hidden' };
    seedSketch(editor, (draft) => { draft.entities = [a, b, hidden]; });
    seedSketch(editor, (draft) => { draft.hidden_layers = ['Hidden']; });
    editor.autoDimensions();
    const annotations = structuredClone(editor.sketch.annotations);
    editor.key(new KeyboardEvent('keydown', { key: 'a', ctrlKey: true }));
    expect(editor.selectionIds).toEqual([a.id, b.id]);
    editor.remove();
    expect(editor.sketch.entities.map((e) => e.id)).toEqual([hidden.id]);
    expect(editor.sketch.annotations.every((a) => a.refs.every((id) => id === hidden.id))).toBe(
      true,
    );
    expect(editor.selectionIds).toEqual([]);
    editor.undo();
    expect(editor.sketch.entities).toHaveLength(3);
    expect(editor.sketch.annotations).toEqual(annotations);
    editor.key(new KeyboardEvent('keydown', { key: 'y', ctrlKey: true }));
    expect(editor.sketch.entities).toHaveLength(1);
  });
  it('does not consume text editing shortcuts including nested contenteditable elements', () => {
    seedSketch(editor, (draft) => {
      draft.entities = [
        newEntity('line', [
          [0, 0],
          [10, 0],
        ]),
      ];
    });
    const container = document.createElement('div');
    container.setAttribute('contenteditable', 'true');
    const child = document.createElement('span');
    container.append(child);
    for (const target of [document.createElement('input'), child]) {
      const event = new KeyboardEvent('keydown', { key: 'a', ctrlKey: true, cancelable: true });
      Object.defineProperty(event, 'target', { value: target });
      editor.key(event);
      expect(event.defaultPrevented).toBe(false);
      expect(editor.selectionIds).toEqual([]);
    }
  });
  it('rejects a degenerate property edit without changing the sketch, revision or redo branch', () => {
    const line = newEntity('line', [
      [0, 0],
      [10, 0],
    ]);
    seedSketch(editor, (draft) => { draft.entities = [line]; });
    editor.selected = line.id;
    editor.property('point', '20', 1, 0);
    editor.undo();
    const before = JSON.stringify(editor.sketch);
    editor.selected = line.id;
    editor.property('point', '0', 1, 0);
    expect(JSON.stringify(editor.sketch)).toBe(before);
    expect(editor.canRedo).toBe(true);
    expect(editor.canUndo).toBe(false);
    editor.redo();
    expect(editor.sketch.entities[0].points[1]).toEqual([20, 0]);
  });
  it('does not undo over a document change committed outside this editor', () => {
    editor.setTool('line');
    editor.addDrawingPoint([0, 0]);
    editor.addDrawingPoint([25, 0]);
    const documents = TestBed.inject(CadDocumentStore);
    const before = documents.snapshot();
    documents.replaceFeatures([{ id: 'replayed-solid', kind: 'extrude', boundary_id: 'profile', depth: 2, hole_ids: [] }]);
    const after = documents.snapshot();
    expect(after).not.toBe(before);
    editor.undo();
    expect(documents.snapshot()).toBe(after);
    expect(editor.sketch.entities).toHaveLength(1);
    expect(documents.features()).toHaveLength(1);
  });
  it('rejects invalid arc sweeps and uses a pixel-bounded origin snap independently of grid', () => {
    expect(geometryError(newEntity('arc', [[0, 0]], 10))).toBeNull();
    expect(geometryError({ ...newEntity('arc', [[0, 0]], 10), end_angle: 0 })).toContain('sweep');
    for (const zoom of [0.5, 10, 100]) {
      expect(findSnap([4 / zoom, 0], [], zoom, 8, ['origin'])?.point).toEqual([0, 0]);
      expect(findSnap([9 / zoom, 0], [], zoom, 8, ['origin'])).toBeNull();
    }
  });
  it('migrates legacy XY metadata and saves construction intent with undoable conversion', () => {
    const legacy = newEntity('line', [
      [0, 0],
      [30, 0],
    ]);
    delete legacy.construction;
    delete legacy.revision;
    const normalized = normalizeSketch({ entities: [legacy] });
    expect(normalized.plane).toBe('XY');
    expect(normalized.entities[0].construction).toBe(false);
    expect(normalized.entities[0].revision).toBe(1);
    TestBed.inject(CadDocumentStore).replaceSketch({ name: editor.name, sketch: normalized });
    editor.selected = legacy.id;
    editor.setConstruction(true);
    expect(editor.current?.revision).toBe(2);
    editor.undo();
    expect(editor.sketch.entities[0].construction).toBe(false);
    editor.redo();
    expect(editor.sketch.entities[0].construction).toBe(true);
    editor.autoDimensions();
    expect(editor.sketch.annotations).toHaveLength(0);
    editor.fit = () => {};
    seedLegacySketch(editor);
    seedSketch(editor, (draft) => { draft.entities = []; });
    editor.restore();
    expect(editor.sketch.plane).toBe('XY');
    expect(editor.sketch.entities[0].construction).toBe(true);
    localStorage.removeItem('t360-sketch');
  });
  it('does not leave a Shift-deselected entity in primary selection', () => {
    const a = newEntity('line', [
      [0, 0],
      [10, 0],
    ]);
    const b = newEntity('line', [
      [0, 10],
      [10, 10],
    ]);
    seedSketch(editor, (draft) => { draft.entities = [a, b]; });
    editor.selected = b.id;
    editor.selectionIds = [a.id, b.id];
    editor.click({ point: [0, 0], entityId: b.id, shiftKey: true });
    expect(editor.selectionIds).toEqual([a.id]);
    expect(editor.selected).toBe(a.id);
    editor.remove();
    expect(editor.sketch.entities.map((e) => e.id)).toEqual([b.id]);
  });
  it('rejects a saved unsupported plane before adding an undo checkpoint', () => {
    localStorage.setItem(
      't360-sketch',
      JSON.stringify({ name: 'Unsupported', sketch: { ...editor.sketch, plane: 'XZ' } }),
    );
    const before = JSON.stringify(editor.sketch);
    editor.restore();
    expect(JSON.stringify(editor.sketch)).toBe(before);
    expect(editor.canUndo).toBe(false);
    localStorage.removeItem('t360-sketch');
  });
});
