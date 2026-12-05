import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting, HttpTestingController } from '@angular/common/http/testing';
import { BehaviorSubject } from 'rxjs';
import { DxfEditor } from './editor';
import { mockSketchRendering, seedSketch } from './editor-test-support';
import Konva from 'konva';
import { ANNOTATION_LAYER, newEntity, type Point } from './model';
import { LoadingService } from '../loading/loading.service';
import type { SketchViewport, SketchViewportFrame } from '../solid/viewport-controls';
import type { ConstraintResult } from './constraint-types';

describe('DXF sketch editing', () => {
  let editor: DxfEditor;
  let fixture: ComponentFixture<DxfEditor>;
  beforeEach(() => {
    localStorage.clear();
    TestBed.configureTestingModule({
      imports: [DxfEditor],
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    fixture = TestBed.createComponent(DxfEditor);
    editor = fixture.componentInstance;
  });
  afterEach(() => TestBed.inject(HttpTestingController).verify());
  it('snaps to fractional endpoints, excludes hidden layers and can disable snapping', () => {
    seedSketch(editor, (draft) => {
      draft.entities = [
        newEntity('line', [
          [5.25, 10.5],
          [25, 20],
        ]),
      ];
    });
    expect(editor.world([122, 357])).toEqual([5.25, 10.5]);
    expect(editor.snapCandidate?.kind).toBe('endpoint');
    seedSketch(editor, (draft) => { draft.hidden_layers = ['Geometry']; });
    editor.gridSnap = false;
    expect(editor.world([122, 357])).toEqual([5.5, 10.75]);
    expect(editor.snapCandidate).toBeNull();
    seedSketch(editor, (draft) => { draft.hidden_layers = []; });
    editor.snap = false;
    expect(editor.world([122, 357])).toEqual([5.5, 10.75]);
  });
  it('commits orthogonal geometry with stable IDs through undo/redo and Escape cancels', () => {
    editor.tool = 'line';
    editor.snap = false;
    editor.orthogonal = true;
    editor.click({ point: [105, 390] });
    editor.click({ point: [139, 387] });
    expect(editor.sketch.entities[0].points).toEqual([
      [1.25, 2.5],
      [9.75, 2.5],
    ]);
    const id = editor.sketch.entities[0].id;
    editor.undo();
    editor.redo();
    expect(editor.sketch.entities[0].id).toBe(id);
    editor.click({ point: [139, 387] });
    editor.key(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(editor.start).toBeNull();
    expect(editor.sketch.entities).toHaveLength(1);
  });
  it('lets orthogonal mode take precedence over off-axis snap candidates', () => {
    seedSketch(editor, (draft) => {
      draft.entities = [
        newEntity('line', [
          [10, 0.25],
          [20, 20],
        ]),
      ];
    });
    editor.tool = 'line';
    editor.start = [0, 0];
    editor.orthogonal = true;
    expect(editor.world([140, 398])).toEqual([10, 0]);
    expect(editor.snapCandidate).toBeNull();
  });
  it('draws in model coordinates independently of screen scale and supports undo/redo', () => {
    editor.tool = 'line';
    editor.click({ point: [120, 360] });
    editor.click({ point: [180, 320] });
    expect(editor.sketch.entities[0].points).toEqual([
      [5, 10],
      [20, 20],
    ]);
    const id = editor.sketch.entities[0].id;
    editor.undo();
    expect(editor.sketch.entities).toHaveLength(0);
    editor.redo();
    expect(editor.sketch.entities[0].id).toBe(id);
  });
  it('rejects invalid radius and edits exact geometry with undo', () => {
    editor.fit = () => {};
    editor.demo();
    editor.selected = editor.sketch.entities[1].id;
    editor.property('radius', '-2');
    expect(editor.current?.radius).toBe(5);
    editor.property('radius', '7.25');
    expect(editor.current?.radius).toBe(7.25);
    editor.undo();
    expect(editor.sketch.entities[1].radius).toBe(5);
  });
  it('requires units before export and sends native geometry to the API', () => {
    seedSketch(editor, (draft) => { draft.units = null; });
    editor.exportDxf();
    TestBed.inject(HttpTestingController).expectNone('/api/v1/drawings/export-dxf');
    editor.changeUnits('in');
    editor.exportDxf();
    const request = TestBed.inject(HttpTestingController).expectOne('/api/v1/drawings/export-dxf');
    expect(request.request.body.units).toBe('in');
    const exporting = TestBed.inject(LoadingService).active('sketch-export');
    expect(exporting()?.message).toContain('Exporting DXF');
    request.error(new ProgressEvent('error'));
    expect(editor.busy).toBe(false);
    expect(exporting()).toBeNull();
    expect(editor.message).toContain('Export failed');
  });
  it('stops waiting for a DXF import without replacing the working sketch', () => {
    const existing = newEntity('circle', [[5, 5]], 3);
    seedSketch(editor, (draft) => { draft.entities = [existing]; });
    const file = new File(['DXF'], 'part.dxf');
    const event = { target: { files: [file], value: file.name } } as unknown as Event;
    editor.importFile(event);
    const request = TestBed.inject(HttpTestingController).expectOne('/api/v1/drawings/import-dxf');
    const loading = TestBed.inject(LoadingService).active('sketch');
    expect(loading()).toMatchObject({ variant: 'sketch', progress: null });
    expect(loading()?.message).toContain('DXF geometry');
    loading()?.cancel?.();
    expect(request.cancelled).toBe(true);
    expect(loading()).toBeNull();
    expect(editor.busy).toBe(false);
    expect(editor.sketch.entities).toEqual([existing]);
  });
  it('commits a rectangle solve and its updated dimensions in one checkpoint', () => {
    const profile = newEntity('polyline', [[0, 0], [10, 0], [10, 5], [0, 5]]);
    profile.closed = true;
    seedSketch(editor, (draft) => { draft.entities = [profile]; });
    editor.autoDimensions();
    const before = editor.sketch;
    const constraints: ConstraintResult['constraints'] = [
      { id: 'width', kind: 'horizontal_distance', value: 14, refs: [
        { entity_id: profile.id, vertex: 0 }, { entity_id: profile.id, vertex: 1 },
      ] },
    ];
    const result: ConstraintResult = {
      status: 'fully_constrained', degrees_of_freedom: 0, residual: 0,
      redundant_ids: [], conflicting_ids: [], constraints,
      changed_entities: [{
        ...before.entities[0], revision: 2, points: [[0, 0], [14, 0], [14, 5], [0, 5]],
      }],
    };

    editor.solveConstraints({ constraints: [], rectangle_id: profile.id });
    const solve = TestBed.inject(HttpTestingController).expectOne('/api/v1/sketches/solve');
    expect(solve.request.body).toEqual({ sketch: before, constraints: [], rectangle_id: profile.id });
    solve.flush(result);
    expect(editor.sketch.constraints).toEqual(constraints);
    expect(editor.sketch.entities[0].id).toBe(profile.id);
    expect(editor.sketch.annotations.find((a) => a.type === 'horizontal')?.measured_value).toBe(14);
    editor.undo();
    expect(editor.sketch.entities).toEqual(before.entities);
    expect(editor.sketch.annotations).toEqual(before.annotations);
    expect(editor.sketch.constraints ?? []).toEqual([]);
    editor.redo();
    expect(editor.sketch.constraints).toEqual(constraints);
    expect(editor.sketch.entities[0].points[1]).toEqual([14, 0]);
  });
  it('reopens exported native JSON with the drawing and entity revisions and finished state', async () => {
    const restoreRendering = mockSketchRendering();
    try {
      fixture.detectChanges();
      editor.name = 'Native plate';
      editor.changeUnits('in');
      editor.setTool('circle');
      editor.addDrawingPoint([2, 3]);
      editor.addDrawingPoint([3, 3]);
      editor.autoDimensions();
      editor.finishSketch();
      const original = editor.sketch;
      const download = vi.spyOn(editor, 'download').mockImplementation(() => {});
      editor.exportNative();
      const [blob, filename] = download.mock.calls[0];
      expect(filename).toBe('Native plate.t360.json');
      const json = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = reject;
        reader.readAsText(blob);
      });
      expect(JSON.parse(json)).toEqual({ name: 'Native plate', sketch: original });

      editor.fresh();
      const file = Object.assign(new File([json], filename), { text: async () => json });
      editor.importNative({ target: { files: [file], value: filename } } as unknown as Event);
      const validation = await vi.waitFor(() =>
        TestBed.inject(HttpTestingController).expectOne('/api/v1/drawings/validate-native'),
      );
      expect(validation.request.body).toEqual(original);
      validation.flush(original);
      expect(editor.name).toBe('Native plate');
      expect(editor.sketch).toEqual(original);
      expect(editor.finished).toBe(true);
    } finally {
      fixture.destroy();
      restoreRendering();
    }
  });
  it('generates for selected geometry and allows explicit radius and diameter tools', () => {
    const circle = newEntity('circle', [[0, 0]], 10),
      other = newEntity('circle', [[50, 0]], 20);
    seedSketch(editor, (draft) => { draft.entities = [circle, other]; });
    editor.selectionIds = [circle.id];
    editor.autoDimensions(true);
    expect(editor.sketch.annotations).toHaveLength(1);
    expect(editor.sketch.annotations[0].measured_value).toBe(20);
    editor.autoDimensions(true);
    expect(editor.sketch.annotations).toHaveLength(1);
    editor.tool = 'radius';
    editor.dimensionClick(circle.id);
    expect(editor.sketch.annotations.map((a) => a.type)).toEqual(['diameter', 'radius']);
  });
  it('synchronizes geometry edits and restores geometry plus annotation with undo/redo', () => {
    const circle = newEntity('circle', [[0, 0]], 10);
    seedSketch(editor, (draft) => { draft.entities = [circle]; });
    editor.autoDimensions();
    const id = editor.sketch.annotations[0].id;
    editor.selected = circle.id;
    editor.property('radius', '12.5');
    expect(editor.sketch.annotations[0].measured_value).toBe(25);
    editor.undo();
    expect(editor.sketch.entities[0].radius).toBe(10);
    expect(editor.sketch.annotations[0].measured_value).toBe(20);
    editor.redo();
    expect(editor.sketch.annotations[0].id).toBe(id);
    expect(editor.sketch.annotations[0].measured_value).toBe(25);
    editor.selected = circle.id;
    editor.remove();
    expect(editor.sketch.annotations).toHaveLength(0);
    editor.undo();
    expect(editor.sketch.annotations[0].id).toBe(id);
    expect(editor.sketch.annotations[0].measured_value).toBe(25);
    editor.redo();
    expect(editor.sketch.annotations).toHaveLength(0);
  });
  it('persists annotations, layers, manual placement and optional tolerances', () => {
    editor.fit = () => {};
    seedSketch(editor, (draft) => { draft.entities = [newEntity('circle', [[0, 0]], 10)]; });
    editor.autoDimensions();
    const a = editor.sketch.annotations[0];
    editor.selectedAnnotation = a.id;
    editor.annotationProperty('x', '123');
    editor.annotationProperty('plus', '0.15');
    editor.annotationProperty('minus', '0.05');
    editor.annotationProperty('text_override', 'Inspection');
    editor.toggleLayer(ANNOTATION_LAYER);
    editor.save();
    editor.fresh();
    editor.restore();
    expect(editor.layers.filter((l) => l === ANNOTATION_LAYER)).toHaveLength(1);
    expect(editor.hidden.has(ANNOTATION_LAYER)).toBe(true);
    expect(editor.sketch.annotations[0].placement.position[0]).toBe(123);
    expect(editor.sketch.annotations[0].placement.manual).toBe(true);
    expect(editor.sketch.annotations[0].tolerance).toEqual({ plus: 0.15, minus: 0.05 });
    expect(editor.sketch.entities[0].radius).toBe(10);
    localStorage.removeItem('t360-sketch');
  });
  it('hides annotations and deletes an annotation without modifying geometry', () => {
    seedSketch(editor, (draft) => { draft.entities = [newEntity('circle', [[0, 0]], 10)]; });
    editor.autoDimensions();
    const geometry = JSON.stringify(editor.sketch.entities);
    editor.toggleLayer(ANNOTATION_LAYER);
    expect(editor.hidden.has(ANNOTATION_LAYER)).toBe(true);
    expect(JSON.stringify(editor.sketch.entities)).toBe(geometry);
    editor.selectedAnnotation = editor.sketch.annotations[0].id;
    editor.remove();
    expect(editor.sketch.annotations).toHaveLength(0);
    expect(JSON.stringify(editor.sketch.entities)).toBe(geometry);
    editor.undo();
    expect(editor.sketch.annotations).toHaveLength(1);
  });
  it('keeps measurements unchanged by rendering and explicit unit reassignment', () => {
    seedSketch(editor, (draft) => {
      draft.entities = [
        newEntity('line', [
          [0, 0],
          [30, 40],
        ]),
      ];
    });
    editor.autoDimensions();
    editor.render();
    expect(editor.sketch.annotations[0].measured_value).toBe(50);
    editor.changeUnits('in');
    expect(editor.sketch.annotations[0].measured_value).toBe(50);
    expect(editor.sketch.annotations[0].units).toBe('in');
    expect(editor.message).toContain('reassigned');
  });
  it('supports angular picking and flags unsafe pairs without creating annotations', () => {
    const first = newEntity('line', [
        [0, 0],
        [10, 0],
      ]),
      second = newEntity('line', [
        [0, 0],
        [0, 10],
      ]);
    seedSketch(editor, (draft) => { draft.entities = [first, second]; });
    editor.tool = 'angular';
    editor.dimensionClick(first.id);
    editor.dimensionClick(first.id);
    expect(editor.sketch.annotations).toHaveLength(0);
    editor.dimensionClick(first.id);
    editor.dimensionClick(second.id);
    expect(editor.sketch.annotations[0].measured_value).toBe(90);
  });
  it('migrates legacy browser saves with the mandatory annotation layer', () => {
    editor.fit = () => {};
    localStorage.setItem(
      't360-sketch',
      JSON.stringify({
        name: 'Legacy',
        sketch: { schema_version: 1, units: 'mm', entities: [], warnings: [] },
      }),
    );
    editor.restore();
    expect(editor.layers).toContain(ANNOTATION_LAYER);
    expect(editor.layers).toContain('Geometry');
    expect(editor.sketch.annotations).toEqual([]);
    localStorage.removeItem('t360-sketch');
  });
});

it('uses the shared viewport for Konva size, drawing coordinates, pan and zoom', () => {
  const restoreRendering = mockSketchRendering();
  try {
    TestBed.configureTestingModule({
      imports: [DxfEditor],
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    const frame = new BehaviorSubject<SketchViewportFrame>({
      width: 400, height: 300, pixelRatio: 1.25, center: [25, 12], pixelsPerUnit: 6,
    });
    const viewport: SketchViewport = {
      sketchSurface: document.createElement('div'),
      unavailable: () => false,
      sketchFrames: frame,
      screenToPlane: vi.fn((): Point => [4, 8]),
      planeToScreen: vi.fn((): Point => [70, 91]),
      panBy: vi.fn(),
      zoomBy: vi.fn(),
      fitSketch: vi.fn(),
    };
    const fixture = TestBed.createComponent(DxfEditor);
    fixture.componentRef.setInput('viewport', viewport);
    fixture.detectChanges();
    const editor = fixture.componentInstance;
    const stage = Konva.stages.find((s) => s.container() === viewport.sketchSurface)!;
    const layer = stage.getLayers()[0];
    expect(stage.container()).toBe(viewport.sketchSurface);
    editor.snap = false;
    expect(editor.world([70, 91])).toEqual([4, 8]);
    expect(viewport.screenToPlane).toHaveBeenCalledWith([70, 91]);
    expect(editor.zoom).toBe(6);
    expect(layer.getCanvas().getWidth()).toBe(500);

    frame.next({ width: 640, height: 480, pixelRatio: 2, center: [25, 12], pixelsPerUnit: 9.6 });
    expect(stage.width()).toBe(640);
    expect(stage.height()).toBe(480);
    expect(layer.getCanvas().getWidth()).toBe(1280);
    expect(layer.getCanvas().getHeight()).toBe(960);
    expect(Konva.stages.filter((s) => s.container() === viewport.sketchSurface)).toEqual([stage]);

    const wheel = new WheelEvent('wheel', { clientX: 70, clientY: 91, deltaY: -10 });
    stage.setPointersPositions(wheel);
    stage.fire('wheel', { evt: wheel });
    expect(viewport.zoomBy).toHaveBeenCalledWith(1.15, [70, 91]);
    editor.setTool('pan');
    const bound = stage.dragBoundFunc();
    const event = new MouseEvent('mousemove');
    expect(bound.call(stage, { x: 12, y: 20 }, event)).toEqual({ x: 0, y: 0 });
    expect(bound.call(stage, { x: 16, y: 24 }, event)).toEqual({ x: 0, y: 0 });
    expect(viewport.panBy).toHaveBeenNthCalledWith(1, [12, 20]);
    expect(viewport.panBy).toHaveBeenNthCalledWith(2, [4, 4]);
    expect(stage.position()).toEqual({ x: 0, y: 0 });
    fixture.destroy();
    expect(frame.observed).toBe(false);
    expect(viewport.sketchSurface.querySelector('canvas')).toBeNull();
  } finally {
    restoreRendering();
  }
});

describe('CAD presentation controls preserve native geometry', () => {
  beforeEach(() => {
    localStorage.clear();
    TestBed.configureTestingModule({
      imports: [DxfEditor],
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
  });
  afterEach(() => {
    document.documentElement.style.removeProperty('--cad-geometry');
    localStorage.removeItem('t360-sketch');
  });
  it('panel visibility and entity explorer selection leave serialized drawing values unchanged', () => {
    const editor = TestBed.createComponent(DxfEditor).componentInstance;
    seedSketch(editor, (draft) => {
      draft.entities = [
        newEntity('line', [
          [0, 0],
          [30, 40],
        ]),
      ];
    });
    const before = JSON.stringify(editor.sketch);
    editor.leftPanelOpen = false;
    editor.rightPanelOpen = false;
    editor.inspectEntity(editor.sketch.entities[0].id);
    expect(editor.rightPanelOpen).toBe(true);
    expect(editor.selectedCount).toBe(1);
    expect(editor.propertyMeasurements[0].value).toBe(50);
    expect(JSON.stringify(editor.sketch)).toBe(before);
  });
  it('zoom buttons preserve the center model coordinate and all entity data', () => {
    const restoreRendering = mockSketchRendering();
    try {
      const fixture = TestBed.createComponent(DxfEditor);
      const editor = fixture.componentInstance;
      seedSketch(editor, (draft) => { draft.entities = [newEntity('circle', [[5, 6]], 10)]; });
      fixture.detectChanges();
      const before = JSON.stringify(editor.sketch);
      const [x, y] = editor.world([400, 300], false);
      editor.zoomBy(1.15);
      const [zoomedX, zoomedY] = editor.world([400, 300], false);
      expect(zoomedX).toBeCloseTo(x);
      expect(zoomedY).toBeCloseTo(y);
      expect(JSON.stringify(editor.sketch)).toBe(before);
      fixture.destroy();
    } finally {
      restoreRendering();
    }
  });
  it('reports local save state accurately after geometry and name edits', () => {
    const editor = TestBed.createComponent(DxfEditor).componentInstance;
    seedSketch(editor, (draft) => { draft.entities = [newEntity('circle', [[5, 6]], 10)]; });
    editor.save();
    expect(editor.saveStatus).toBe('Saved in this browser');
    editor.name = 'Renamed drawing';
    editor.render();
    expect(editor.saveStatus).toBe('Unsaved changes');
    editor.save();
    editor.selected = editor.sketch.entities[0].id;
    editor.property('radius', '12');
    expect(editor.saveStatus).toBe('Unsaved changes');
  });
});
