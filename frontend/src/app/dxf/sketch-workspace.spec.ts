import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { SketchEditor } from './sketch-editor';
import { seedLegacySketch, seedSketch } from './editor-test-support';
import { emptySketch, newEntity, normalizeSketch } from './model';
import { finishIssues } from './sketch-workspace';

describe('XY sketch workspace lifecycle', () => {
  let editor: SketchEditor;
  beforeEach(() => {
    localStorage.clear();
    // These tests exercise the real Angular ribbon without a jsdom canvas renderer.
    vi.spyOn(SketchEditor.prototype, 'ngAfterViewInit').mockImplementation(() => {});
    TestBed.configureTestingModule({
      imports: [SketchEditor],
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    editor = TestBed.createComponent(SketchEditor).componentInstance;
  });
  afterEach(() => {
    TestBed.resetTestingModule();
    vi.restoreAllMocks();
    localStorage.clear();
  });
  function line() {
    editor.setTool('line');
    editor.addDrawingPoint([0, 0]);
    editor.addDrawingPoint([100, 0]);
  }
  it('finishes, blocks mutations, permits inspection and reopens the same sketch', () => {
    line();
    editor.autoDimensions();
    const id = editor.sketch.drawing_id;
    editor.finishSketch();
    expect(editor.finished).toBe(true);
    expect(editor.cad.drawing()?.sketch.edit_state).toBe('finished');
    const finished = JSON.stringify(editor.sketch);
    editor.setTool('circle');
    editor.property('point', '120', 1, 0);
    editor.remove();
    editor.addDimension('aligned', [editor.sketch.entities[0].id]);
    editor.autoDimensions();
    editor.changeUnits('in');
    editor.setConstruction(true);
    editor.annotationProperty('precision', '4');
    expect(JSON.stringify(editor.sketch)).toBe(finished);
    editor.setTool('measure');
    editor.addDrawingPoint([0, 0]);
    editor.addDrawingPoint([3, 4]);
    expect(editor.message).toContain('5.0000');
    expect(JSON.stringify(editor.sketch)).toBe(finished);
    editor.editSketch();
    expect(editor.canEdit).toBe(true);
    expect(editor.sketch.drawing_id).toBe(id);
    editor.selected = editor.sketch.entities[0].id;
    editor.property('point', '120', 1, 0);
    expect(editor.sketch.entities[0].points[1]).toEqual([120, 0]);
    expect(editor.sketch.annotations[0].measured_value).toBe(120);
  });
  it('preserves a pending operation when Finish is requested', () => {
    editor.setTool('polyline');
    editor.addDrawingPoint([10, 10]);
    editor.finishSketch();
    expect(editor.finished).toBe(false);
    expect(editor.drawingPoints).toEqual([[10, 10]]);
    expect(editor.canUndo).toBe(false);
    expect(editor.message).toContain('cancel');
  });
  it('rejects bad geometry without mutation while ignoring annotations scheduled for cleanup', () => {
    line();
    editor.autoDimensions();
    seedSketch(editor, (draft) => {
      draft.entities = [
        newEntity('line', [
          [2, 3],
          [2, 3],
        ]),
      ];
    });
    const before = JSON.stringify(editor.sketch);
    const undoAvailable = editor.canUndo;
    expect(finishIssues(editor.sketch)).toHaveLength(1);
    editor.finishSketch();
    expect(editor.finishErrors.some((e) => e.includes('Zero-length'))).toBe(true);
    expect(editor.finishErrors.some((e) => e.includes('orphan'))).toBe(false);
    expect(JSON.stringify(editor.sketch)).toBe(before);
    expect(editor.canUndo).toBe(undoAvailable);
  });
  it('undoes lifecycle transitions and starts a new sketch without destroying the prior snapshot', () => {
    line();
    const id = editor.sketch.drawing_id;
    editor.finishSketch();
    editor.undo();
    expect(editor.finished).toBe(false);
    editor.redo();
    expect(editor.finished).toBe(true);
    editor.fresh();
    expect(editor.sketch.drawing_id).not.toBe(id);
    expect(editor.sketch.entities).toHaveLength(0);
    editor.undo();
    expect(editor.sketch.drawing_id).toBe(id);
    expect(editor.finished).toBe(true);
    expect(editor.sketch.entities[0].points[1]).toEqual([100, 0]);
  });
  it('restores finished state when loading a legacy browser save', () => {
    line();
    editor.finishSketch();
    seedLegacySketch(editor);
    editor.fresh();
    editor.restore();
    expect(editor.finished).toBe(true);
    const another = TestBed.createComponent(SketchEditor).componentInstance;
    another.resumeDrawing();
    expect(another.finished).toBe(true);
    expect(another.sketch.drawing_id).toBe(editor.sketch.drawing_id);
    another.setTool('line');
    expect(another.tool).toBe('select');
  });
  it('cleans existing orphans on Restore and Finish without deleting valid dimensions', () => {
    line();
    editor.autoDimensions();
    const valid = structuredClone(editor.sketch.annotations[0]);
    const orphan = { ...structuredClone(valid), id: 'old-orphan', refs: ['deleted-entity'] };
    localStorage.setItem(
      't360-sketch',
      JSON.stringify({
        name: 'Old drawing',
        sketch: { ...editor.sketch, annotations: [valid, orphan] },
      }),
    );
    editor.restore();
    expect(editor.sketch.annotations.map((a) => a.id)).toEqual([valid.id]);
    seedSketch(editor, (draft) => { draft.annotations.push(orphan); });
    editor.finishSketch();
    expect(editor.finished).toBe(true);
    expect(editor.sketch.annotations.map((a) => a.id)).toEqual([valid.id]);
    expect(editor.cad.drawing()?.sketch.annotations).toHaveLength(1);
  });
  it('keeps repainting and fit independent of geometry and annotation synchronization', () => {
    line();
    editor.autoDimensions();
    // Rendering must not recompute even when a caller supplies an unsynchronized model.
    seedSketch(editor, (draft) => { draft.entities[0].points[1][0] = 120; });
    const before = JSON.stringify(editor.sketch);
    editor.render();
    editor.zoomBy(1.15);
    editor.fit();
    expect(JSON.stringify(editor.sketch)).toBe(before);
    expect(editor.sketch.annotations[0].measured_value).toBe(100);
  });
  it('rejects unavailable tools and migrates legacy sketches to editable XY', () => {
    editor.setTool('extrude');
    expect(editor.tool).toBe('select');
    expect(editor.message).toContain('not implemented');
    const legacy = emptySketch();
    delete legacy.edit_state;
    expect(normalizeSketch(legacy).edit_state).toBe('editing');
    expect(() => normalizeSketch({ ...legacy, edit_state: 'unknown' } as never)).toThrow();
  });
  it('exposes functional ribbon groups and disables creation until Edit Sketch is selected', async () => {
    const fixture = TestBed.createComponent(SketchEditor);
    const component = fixture.componentInstance;
    seedSketch(component, (draft) => { draft.entities = [newEntity('circle', [[0, 0]], 20)]; });
    await fixture.whenStable();
    const root: HTMLElement = fixture.nativeElement;
    const ribbon = root.querySelector('t360-cad-ribbon')!;
    expect(ribbon.querySelector('[role="tab"][aria-selected="true"]')?.textContent?.trim())
      .toBe('Sketch');
    const groups = [...ribbon.querySelectorAll('[role="group"] > .group-name')]
      .map((name) => name.textContent?.trim());
    expect(groups).toEqual(['Create', 'Edit', 'Annotate', 'Utilities']);
    expect(ribbon.querySelector('.ribbon-actions [data-command="finish"]')).not.toBeNull();
    expect(ribbon.querySelector('.ribbon-actions [data-command="cancel"]')).not.toBeNull();
    const finish = Array.from(root.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === 'Finish Sketch',
    )!;
    finish.click();
    await fixture.whenStable();
    expect(component.finished).toBe(true);
    expect(
      ribbon.querySelector<HTMLButtonElement>('[data-command="line"]')!.disabled,
    ).toBe(true);
    const edit = Array.from(root.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === 'Edit Sketch',
    )!;
    edit.click();
    await fixture.whenStable();
    expect(
      ribbon.querySelector<HTMLButtonElement>('[data-command="line"]')!.disabled,
    ).toBe(false);
  });
});
