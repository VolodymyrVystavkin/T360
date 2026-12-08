import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { Vector3 } from 'three';
import { NativeSketchGraphics } from '../solid/sketch-graphics';
import { SketchPreviews } from '../solid/sketch-previews';
import { SketchEditor } from './sketch-editor';
import { seedLegacySketch, seedSketch, sketchViewportHarness } from './editor-test-support';
import { ANNOTATION_LAYER, Point } from './model';

describe('polyline and arc editor operations', () => {
  let editor: SketchEditor;
  beforeEach(() => {
    localStorage.clear();
    localStorage.removeItem('t360-arc-method');
    TestBed.configureTestingModule({
      imports: [SketchEditor],
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    const fixture = TestBed.createComponent(SketchEditor);
    fixture.componentRef.setInput('viewport', sketchViewportHarness());
    editor = fixture.componentInstance;
  });
  afterEach(() => {
    vi.restoreAllMocks();
    localStorage.removeItem('t360-arc-method');
    localStorage.removeItem('t360-sketch');
  });
  const key = (editor: SketchEditor, value: string) =>
    editor.key(new KeyboardEvent('keydown', { key: value }));

  it('keeps vertices uncommitted, finishes one entity and undoes/redoes as one command', () => {
    editor.setTool('polyline');
    editor.activeLayer = 'Outline';
    editor.addDrawingPoint([1.25, 2.5]);
    editor.addDrawingPoint([10.25, 2.5]);
    editor.addDrawingPoint([10.25, 12.5]);
    expect(editor.sketch.entities).toHaveLength(0);
    expect(editor.canUndo).toBe(false);
    key(editor, 'Enter');
    expect(editor.sketch.entities).toHaveLength(1);
    const item = structuredClone(editor.sketch.entities[0]);
    expect(item.type).toBe('polyline');
    expect(item.closed).toBe(false);
    expect(item.layer).toBe('Outline');
    expect(editor.canUndo).toBe(true);
    editor.undo();
    expect(editor.sketch.entities).toHaveLength(0);
    editor.redo();
    expect(editor.sketch.entities[0]).toEqual(item);
  });
  it('closes without duplicating the first point and rejects zero-length segments', () => {
    editor.setTool('polyline');
    editor.addDrawingPoint([0, 0]);
    editor.addDrawingPoint([0, 0]);
    expect(editor.drawingPoints).toHaveLength(1);
    editor.addDrawingPoint([10, 0]);
    key(editor, 'c');
    expect(editor.sketch.entities).toHaveLength(0);
    editor.addDrawingPoint([10, 10]);
    editor.addDrawingPoint([0, 0]);
    key(editor, 'C');
    expect(editor.sketch.entities[0].points).toEqual([
      [0, 0],
      [10, 0],
      [10, 10],
    ]);
    expect(editor.sketch.entities[0].closed).toBe(true);
  });
  it('Backspace removes pending vertices and Escape cancels without modifying history', () => {
    editor.setTool('polyline');
    editor.addDrawingPoint([0, 0]);
    editor.addDrawingPoint([10, 0]);
    key(editor, 'Backspace');
    expect(editor.drawingPoints).toEqual([[0, 0]]);
    expect(editor.start).toEqual([0, 0]);
    key(editor, 'Escape');
    expect(editor.drawingPoints).toEqual([]);
    expect(editor.start).toBeNull();
    expect(editor.sketch.entities).toEqual([]);
    expect(editor.canUndo).toBe(false);
  });
  it('offers a bounded right-click menu without adding vertices and cancels from input focus', () => {
    editor.setTool('polyline');
    editor.addDrawingPoint([0, 0]);
    editor.addDrawingPoint([10, 0]);
    const event = new MouseEvent('contextmenu', {
      clientX: 50000,
      clientY: 50000,
      cancelable: true,
    });
    editor.openPolylineMenu(event);
    expect(event.defaultPrevented).toBe(true);
    expect(editor.contextMenu!.x).toBeLessThan(window.innerWidth);
    expect(editor.drawingPoints).toHaveLength(2);
    editor.undoVertex();
    expect(editor.contextMenu).toBeNull();
    const input = document.createElement('input');
    const escape = new KeyboardEvent('keydown', { key: 'Escape', cancelable: true });
    Object.defineProperty(escape, 'target', { value: input });
    editor.key(escape);
    expect(editor.drawingPoints).toHaveLength(0);
    expect(editor.tool).toBe('select');
  });
  it('accepts exact fractional coordinates and relative polar input', () => {
    editor.setTool('polyline');
    editor.orthogonal = true;
    for (const value of ['1.25,2.5', '@2.5,0', '@10<90']) {
      editor.coordinateInput = value;
      editor.submitCoordinate();
    }
    editor.finishPolyline();
    expect(editor.sketch.entities[0].points[0]).toEqual([1.25, 2.5]);
    expect(editor.sketch.entities[0].points[1]).toEqual([3.75, 2.5]);
    expect(editor.sketch.entities[0].points[2][1]).toBe(12.5);
  });
  it('tracks each polyline segment orthogonally in model coordinates', () => {
    editor.setTool('polyline');
    editor.snap = false;
    editor.orthogonal = true;
    editor.click({ point: [105, 390] });
    editor.click({ point: [140, 387] });
    editor.click({ point: [142, 350] });
    editor.finishPolyline();
    expect(editor.sketch.entities[0].points).toEqual([
      [1.25, 2.5],
      [10, 2.5],
      [10, 12.5],
    ]);
  });
  it('moves, inserts and removes vertices with revision and stable entity identity', () => {
    editor.setTool('polyline');
    for (const p of [
      [0, 0],
      [10, 0],
      [10, 10],
    ] as Point[])
      editor.addDrawingPoint(p);
    editor.finishPolyline(true);
    const id = editor.selected;
    editor.property('point', '12', 1, 0);
    expect(editor.current!.revision).toBe(2);
    editor.editPolylineVertex(1, 'add');
    expect(editor.current!.points[2]).toEqual([11, 5]);
    editor.editPolylineVertex(2, 'remove');
    expect(editor.current!.points).toHaveLength(3);
    editor.editPolylineVertex(2, 'remove');
    expect(editor.current!.points).toHaveLength(3);
    editor.undo();
    editor.redo();
    expect(editor.sketch.entities[0].id).toBe(id);
  });
  it('creates arc geometry, rejects collinear points, and cancels invalid input safely', () => {
    editor.chooseArcMethod('3-Point');
    editor.addDrawingPoint([10, 0]);
    editor.addDrawingPoint([0, 10]);
    editor.addDrawingPoint([-10, 0]);
    expect(editor.current!.radius).toBeCloseTo(10);
    expect(editor.current!.type).toBe('arc');
    const snapshot = JSON.stringify(editor.sketch);
    editor.addDrawingPoint([0, 0]);
    editor.addDrawingPoint([1, 1]);
    editor.addDrawingPoint([2, 2]);
    expect(JSON.stringify(editor.sketch)).toBe(snapshot);
    expect(editor.message).toContain('non-collinear');
    key(editor, 'Escape');
    expect(JSON.stringify(editor.sketch)).toBe(snapshot);
  });
  it('reuses the chosen arc method and commits exact scalar geometry on a geometry layer', () => {
    editor.chooseArcMethod('Start, End, Radius');
    editor.setTool('line');
    editor.setTool('arc');
    expect(editor.arcMethod).toBe('Start, End, Radius');
    editor.activeLayer = ANNOTATION_LAYER;
    editor.addDrawingPoint([10, 0]);
    editor.addDrawingPoint([0, 10]);
    editor.arcScalar = 10;
    editor.finishArc();
    expect(editor.current!.radius).toBeCloseTo(10);
    expect(editor.current!.layer).toBe('Geometry');
    const copy = TestBed.createComponent(SketchEditor).componentInstance;
    expect(copy.arcMethod).toBe('Start, End, Radius');
  });
  it('previews arcs and polylines without mutating saved geometry or history', () => {
    const fixture = TestBed.createComponent(SketchEditor);
    const editor = fixture.componentInstance;
    const viewport = sketchViewportHarness();
    fixture.componentRef.setInput('viewport', viewport);
    fixture.detectChanges();
    const origin = new Vector3();
    const graphics = new NativeSketchGraphics();
    const previews = new SketchPreviews(graphics, origin);
    const render = () => previews.show(viewport.drawSketchPreview.mock.lastCall?.[0], 'XY', 'mm', origin);
    const input = viewport.attachSketch.mock.calls[0][0];
    editor.setTool('polyline');
    input.click({ point: [104, 392] });
    input.pointerMove({ point: [140, 320] });
    expect(viewport.drawSketchPreview.mock.lastCall?.[0]?.draft).toMatchObject({
      points: [[1, 2]], cursor: [10, 20],
    });
    render();
    expect(graphics.previews.children.length).toBeGreaterThan(0);
    expect(editor.sketch.entities).toHaveLength(0);
    expect(editor.canUndo).toBe(false);

    editor.chooseArcMethod('Start, Center, Angle');
    editor.addDrawingPoint([10, 0]);
    editor.addDrawingPoint([0, 0]);
    editor.arcScalar = 90;
    editor.refreshDrawingPreview();
    render();
    expect(graphics.previews.children.length).toBeGreaterThan(1);
    expect(editor.sketch.entities).toHaveLength(0);
    editor.setTool('select');
    render();
    expect(graphics.previews.children).toHaveLength(0);
    graphics.dispose();
    fixture.destroy();
  });
  it('persists polyline closure, revision, layer and units when restoring a legacy browser save', () => {
    editor.fit = () => {};
    editor.setTool('polyline');
    seedSketch(editor, (draft) => { draft.units = 'in'; });
    editor.activeLayer = 'Outline';
    for (const p of [
      [0, 0],
      [1, 0],
      [1, 1],
    ] as Point[])
      editor.addDrawingPoint(p);
    editor.finishPolyline(true);
    editor.property('point', '2', 1, 0);
    const snapshot = structuredClone(editor.sketch);
    seedLegacySketch(editor);
    editor.fresh();
    editor.restore();
    expect(editor.sketch).toEqual(snapshot);
  });
});
