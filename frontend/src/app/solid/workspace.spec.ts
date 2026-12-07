import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { CadDocumentStore } from '../cad-document/store';
import { WorkspaceStorage } from '../core/workspace-storage';
import type { SketchConstraint } from '../dxf/constraint-types';
import { emptySketch, newEntity } from '../dxf/model';
import { SketchEditor } from '../dxf/sketch-editor';
import { LoadingService } from '../loading/loading.service';
import { ModelResult, type SolidFeature } from './model';
import type { PartModelRequest } from './part-model';
import { SOLID_VIEWPORT_RENDERER } from './viewport';
import { SolidWorkspace } from './workspace';

function solidResult(request: PartModelRequest, volume = 12_000): ModelResult {
  return {
    schema_version: 2, drawing_id: null, revision: null, document_id: request.document_id,
    document_revision: request.document_revision, kernel: 'Open CASCADE', unit: 'mm',
    source_sketches: request.sketches.map(({ drawing_id, revision }) => ({ drawing_id, revision })),
    features: request.features.map(({ recipe, sketch_id }) => ({
      id: recipe.id, kind: recipe.kind, sketch_id, parent_ids: [], entity_ids: [],
      volumes: 1, volume, surface_area: 1, minimum: [0, 0, 0], maximum: [40, 30, 10],
    })),
    display_id: request.display_id, tessellation_tolerance: 0.1, faces: [], edges: [],
  };
}

describe('3D workspace loading', () => {
  it('clears the STEP loader on failure and preserves the open model for retry', async () => {
    await TestBed.configureTestingModule({
      imports: [SolidWorkspace],
      providers: [provideHttpClient(), provideHttpClientTesting()],
    }).compileComponents();
    const fixture = TestBed.createComponent(SolidWorkspace);
    const workspace = fixture.componentInstance;
    const http = TestBed.inject(HttpTestingController);
    const loading = TestBed.inject(LoadingService).active('solid');
    const previous: ModelResult = {
      drawing_id: null,
      revision: null,
      kernel: 'Open CASCADE',
      unit: 'mm',
      features: [],
      display_id: 'last-solid',
      tessellation_tolerance: 0.1,
      faces: [],
      edges: [],
    };
    workspace.model.set(previous);
    const file = new File(['STEP data'], 'part.step');
    const event = { target: { files: [file], value: file.name } } as unknown as Event;
    workspace.importStep(event);
    const request = http.expectOne('/api/v1/solids/import-step');
    expect(loading()).toMatchObject({ variant: 'wireframe', progress: null });
    expect(loading()?.message).toContain('Importing STEP');
    request.flush(
      { detail: { code: 'invalid_step_header', message: 'Upload an ISO 10303-21 STEP file.' } },
      { status: 422, statusText: 'Unprocessable Content' },
    );
    expect(workspace.error()).toContain('ISO 10303-21');
    expect(workspace.busy()).toBe(false);
    expect(workspace.model()).toBe(previous);
    expect(loading()).toBeNull();

    workspace.importStep(event);
    const retry = http.expectOne('/api/v1/solids/import-step');
    fixture.destroy();
    expect(retry.cancelled).toBe(true);
    expect(loading()).toBeNull();
    http.verify();
  });
});

it('opens the existing feature form from the Model ribbon and sends its ordered recipe and source', async () => {
  localStorage.clear();
  await TestBed.configureTestingModule({
    imports: [SolidWorkspace],
    providers: [
      provideHttpClient(),
      provideHttpClientTesting(),
      {
        provide: SOLID_VIEWPORT_RENDERER,
        useValue: () => {
          throw new Error('No test WebGL context');
        },
      },
    ],
  }).compileComponents();
  const fixture = TestBed.createComponent(SolidWorkspace);
  const workspace = fixture.componentInstance;
  const sketch = emptySketch();
  TestBed.inject(CadDocumentStore).replaceSketch({ name: 'Test sketch', sketch });
  const http = TestBed.inject(HttpTestingController);
  const element: HTMLElement = fixture.nativeElement;
  const mode = () => element.querySelector('main')!.getAttribute('data-mode');
  const extrude = () => element.querySelector<HTMLButtonElement>('[data-command="extrude"]')!;
  fixture.detectChanges();
  expect(extrude().disabled).toBe(true);
  expect(element.querySelector('[data-command="sweep"]')).toBeNull();

  workspace.profiles.set([
    {
      id: 'profile',
      kind: 'plate_boundary',
      entity_ids: [],
      boundary_ids: [],
      layer: 'Geometry',
      center: null,
      diameter: null,
      note: null,
      axis_aligned: true,
    },
  ]);
  workspace.profileId = 'profile';
  fixture.detectChanges();
  extrude().click();
  fixture.detectChanges();
  expect(mode()).toBe('feature-configuration');
  expect(extrude().getAttribute('aria-pressed')).toBe('true');
  expect(
    element.querySelector('.properties-pane form[aria-label="Add solid feature"]'),
  ).not.toBeNull();

  workspace.depth = 6;
  element
    .querySelector('form[aria-label="Add solid feature"]')!
    .dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  const build = http.expectOne('/api/v1/solids/model');
  fixture.detectChanges();
  expect(mode()).toBe('feature-preview');
  expect(workspace.features()).toEqual([]);
  expect(build.request.body.sketches[0].drawing_id).toBe(sketch.drawing_id);
  expect(build.request.body.features).toMatchObject([
    { sketch_id: sketch.drawing_id, recipe: { kind: 'extrude', boundary_id: 'profile', depth: 6 } },
  ]);
  build.flush(
    { detail: { message: 'Model rejected for this test' } },
    { status: 422, statusText: 'Rejected' },
  );
  fixture.detectChanges();
  expect(mode()).toBe('feature-configuration');
  expect(workspace.error()).toBe('Model rejected for this test');
  element.querySelector<HTMLButtonElement>('form .feature-editor-heading button')!.click();
  fixture.detectChanges();
  expect(mode()).toBe('model');
  http.verify();
});

it('commits feature recipes only after a successful build of the current document', async () => {
  localStorage.clear();
  await TestBed.configureTestingModule({
    imports: [SolidWorkspace],
    providers: [provideHttpClient(), provideHttpClientTesting()],
  }).compileComponents();
  const workspace = TestBed.createComponent(SolidWorkspace).componentInstance;
  const http = TestBed.inject(HttpTestingController);
  const documents = TestBed.inject(CadDocumentStore);
  const sketch = emptySketch();
  documents.replaceSketch({ name: 'Shared sketch', sketch });
  const feature: SolidFeature = { id: 'feature-1', kind: 'extrude', boundary_id: 'profile', depth: 6, hole_ids: [] };
  const owned = { sketch_id: sketch.drawing_id, recipe: feature };
  workspace.build([owned], feature.id, true);
  const outdated = http.expectOne('/api/v1/solids/model');
  expect(documents.features()).toEqual([]);
  documents.editSketch((draft) => { draft.units = 'in'; });
  outdated.flush(solidResult(outdated.request.body));
  expect(workspace.model()).toBeNull();
  expect(documents.features()).toEqual([]);

  workspace.build([owned], feature.id, true);
  const build = http.expectOne('/api/v1/solids/model');
  expect(build.request.body.sketches[0].units).toBe('in');
  expect(build.request.body.features).toEqual([owned]);
  build.flush(solidResult(build.request.body));
  expect(documents.features()).toEqual([feature]);
  expect(workspace.partFeatures()).toBe(documents.partFeatures());
  workspace.removeLast();
  expect(documents.features()).toEqual([]);
  expect(workspace.model()).toBeNull();
  http.verify();
});

it('keeps the last solid after a failed sketch replay and allows sketch cancellation and retry', async () => {
  localStorage.clear();
  await TestBed.configureTestingModule({
    imports: [SolidWorkspace],
    providers: [
      provideHttpClient(), provideHttpClientTesting(),
      { provide: SOLID_VIEWPORT_RENDERER, useValue: () => { throw new Error('No WebGL in jsdom'); } },
    ],
  }).compileComponents();
  const documents = TestBed.inject(CadDocumentStore);
  const sketch = emptySketch();
  const rectangle = { ...newEntity('polyline', [[0, 0], [40, 0], [40, 30], [0, 30]]), closed: true };
  sketch.entities = [rectangle];
  const width: SketchConstraint = {
    id: 'width', kind: 'horizontal_distance', label: 'Width', value: 40,
    refs: [{ entity_id: rectangle.id, vertex: 0 }, { entity_id: rectangle.id, vertex: 1 }],
  };
  sketch.constraints = [width];
  const feature: SolidFeature = {
    id: 'extrusion', kind: 'extrude', boundary_id: rectangle.id, depth: 10, hole_ids: [],
  };
  documents.replaceSketch({ name: 'Driven plate', sketch }, documents.snapshot(), [feature]);
  const http = TestBed.inject(HttpTestingController);
  const fixture = TestBed.createComponent(SolidWorkspace);
  const workspace = fixture.componentInstance;
  const root: HTMLElement = fixture.nativeElement;
  const mode = () => root.querySelector('main')?.dataset['mode'];
  const command = (id: string) => root.querySelector<HTMLButtonElement>(`[data-command="${id}"]`)!;
  const inspect = () => http.expectOne('/api/v1/geometry/inspect').flush({ features: [], warnings: [] });
  fixture.detectChanges();
  inspect();
  const initial = http.expectOne('/api/v1/solids/model');
  const lastGood = solidResult(initial.request.body);
  initial.flush(lastGood);
  await fixture.whenStable();
  const committed = documents.snapshot();

  const propose = async (value: number, original: number) => {
    command('edit-sketch').click();
    await fixture.whenStable();
    const editor: SketchEditor = fixture.debugElement.query(By.directive(SketchEditor)).componentInstance;
    expect(mode()).toBe('sketch');
    const field = root.querySelector<HTMLInputElement>('[aria-label="Sketch constraints"] input')!;
    field.value = String(value);
    field.dispatchEvent(new Event('input', { bubbles: true }));
    field.dispatchEvent(new Event('change', { bubbles: true }));
    const solve = http.expectOne('/api/v1/sketches/solve');
    const constraints = [{ ...width, value }];
    expect(solve.request.body.constraints).toEqual(constraints);
    expect(field.value).toBe(String(original));
    const shape = { ...rectangle, revision: value, points: [[0, 0], [value, 0], [value, 30], [0, 30]] };
    solve.flush({ status: 'fully_constrained', degrees_of_freedom: 0, constraints, changed_entities: [shape] });
    await fixture.whenStable();
    expect(editor.sketch.entities[0].points[1]).toEqual([value, 0]);
    command('finish').click();
    http.expectOne('/api/v1/sketches/solve')
      .flush({ status: 'fully_constrained', degrees_of_freedom: 0, constraints, changed_entities: [] });
    const replay = http.expectOne('/api/v1/solids/model');
    expect(replay.request.body.sketches[0].entities[0].points[1]).toEqual([value, 0]);
    expect(replay.request.body.features).toEqual([{ sketch_id: sketch.drawing_id, recipe: feature }]);
    expect(mode()).toBe('sketch');
    expect(documents.drawing()?.sketch.entities[0].points[1]).toEqual([original, 0]);
    return replay;
  };

  const invalid = await propose(50, 40);
  invalid.flush({ detail: { code: 'invalid_boundary', feature_id: feature.id, sketch_id: sketch.drawing_id,
    message: 'Choose a closed source profile.' } }, { status: 422, statusText: 'Invalid profile' });
  await fixture.whenStable();
  expect(mode()).toBe('sketch');
  expect(documents.snapshot()).toBe(committed);
  expect(workspace.model()).toEqual(lastGood);
  expect(root.querySelector('.sketch-pane [role="alert"]')?.textContent).toContain('Extrude 1 (Driven plate)');
  command('cancel').click();
  await fixture.whenStable();
  expect(mode()).toBe('model');
  expect(documents.snapshot()).toBe(committed);
  http.expectNone('/api/v1/solids/model');

  const valid = await propose(50, 40);
  const regenerated = solidResult(valid.request.body, 15_000);
  valid.flush(regenerated);
  await fixture.whenStable();
  inspect();
  expect(mode()).toBe('model');
  expect(documents.drawing()?.sketch.entities[0].points[1]).toEqual([50, 0]);
  expect(workspace.model()).toEqual(regenerated);
  const updated = documents.snapshot();

  const canceled = await propose(52, 50);
  command('cancel').click();
  await fixture.whenStable();
  expect(canceled.cancelled).toBe(true);
  expect(documents.snapshot()).toBe(updated);
  expect(workspace.model()).toEqual(regenerated);

  command('start-sketch').click();
  fixture.detectChanges();
  root.querySelector<HTMLButtonElement>('.sketch-plane-picker .primary')!.click();
  await fixture.whenStable();
  command('finish').click();
  await fixture.whenStable();
  expect(documents.sketches()).toHaveLength(2);
  expect(workspace.model()).toEqual(regenerated);
  documents.selectSketch(sketch.drawing_id);
  await fixture.whenStable();
  inspect();
  http.expectNone('/api/v1/solids/model');
  http.verify();
});

it('retains a preview across annotation-only edits and rebuilds for geometry or scope changes', async () => {
  TestBed.configureTestingModule({
    imports: [SolidWorkspace],
    providers: [
      provideHttpClient(), provideHttpClientTesting(),
      { provide: SOLID_VIEWPORT_RENDERER, useValue: () => { throw new Error('No WebGL in jsdom'); } },
    ],
  });
  const storage = TestBed.inject(WorkspaceStorage);
  storage.useAccount('engineer');
  storage.useProject('first-project');
  const documents = TestBed.inject(CadDocumentStore);
  const sketch = { ...emptySketch(), edit_state: 'finished' as const, entities: [
    { ...newEntity('polyline', [[0, 0], [40, 0], [40, 30], [0, 30]]), closed: true },
  ] };
  const id = sketch.entities[0].id;
  documents.replaceSketch({ name: 'Plate', sketch }, documents.snapshot(),
    [{ id: 'pad', kind: 'extrude', boundary_id: id, depth: 10, hole_ids: [] }]);
  const http = TestBed.inject(HttpTestingController);
  const inspect = () => http.expectOne('/api/v1/geometry/inspect').flush({ features: [], warnings: [] });
  const first = TestBed.createComponent(SolidWorkspace);
  first.detectChanges();
  inspect();
  const replay = http.expectOne('/api/v1/solids/model');
  const original = solidResult(replay.request.body);
  replay.flush(original);
  first.destroy();

  documents.editSketchById(sketch.drawing_id, (draft) => {
    draft.gdt = [{ id: 'datum-a', kind: 'datum', entity_id: id, label: 'A' }];
  });
  const second = TestBed.createComponent(SolidWorkspace);
  second.detectChanges();
  inspect();
  http.expectNone('/api/v1/solids/model');
  expect(second.componentInstance.model()).toEqual(original);
  expect(original.source_sketches?.[0].revision).toBeLessThan(documents.getSketch(sketch.drawing_id)!.sketch.revision);

  documents.editSketchById(sketch.drawing_id, (draft) => { draft.entities[0].points[1][0] = 50; });
  second.detectChanges();
  inspect();
  const changed = http.expectOne('/api/v1/solids/model');
  expect(changed.request.body.sketches[0]).toMatchObject({
    revision: documents.getSketch(sketch.drawing_id)!.sketch.revision, gdt: [{ id: 'datum-a' }],
  });
  changed.flush(solidResult(changed.request.body, 15_000));
  second.destroy();

  const sameGeometry = documents.snapshot();
  storage.useProject('other-project');
  documents.load(sameGeometry);
  const third = TestBed.createComponent(SolidWorkspace);
  third.detectChanges();
  inspect();
  const independent = http.expectOne('/api/v1/solids/model');
  independent.flush(solidResult(independent.request.body, 15_000));
  http.verify();
});
