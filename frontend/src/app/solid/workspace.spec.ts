import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { AccountSession, type AccountConfig } from '../accounts/session';
import { CadDocumentStore } from '../cad-document/store';
import { WorkspaceStorage } from '../core/workspace-storage';
import type { SketchConstraint } from '../dxf/constraint-types';
import { emptySketch, newEntity } from '../dxf/model';
import { SketchEditor } from '../dxf/sketch-editor';
import { SketchEditSession } from '../dxf/sketch-edit-session';
import { LoadingService } from '../loading/loading.service';
import { ModelResult, type SolidFeature } from './model';
import type { PartModelRequest } from './part-model';
import { SOLID_VIEWPORT_RENDERER } from './viewport';
import { SolidWorkspace } from './workspace';

const accountConfig: AccountConfig = {
  enabled: true, email_enabled: true, development_mail_inbox: null,
  providers: [], terms_version: null, terms_url: null,
};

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

  it('ignores a delayed STEP import after a new sketch is opened and canceled', async () => {
    TestBed.configureTestingModule({
      imports: [SolidWorkspace],
      providers: [provideHttpClient(), provideHttpClientTesting(),
        { provide: SOLID_VIEWPORT_RENDERER, useValue: () => { throw new Error('No WebGL in jsdom'); } }],
    });
    const storage = TestBed.inject(WorkspaceStorage);
    storage.useAccount('import-scope');
    const documents = TestBed.inject(CadDocumentStore);
    const fixture = TestBed.createComponent(SolidWorkspace);
    const workspace = fixture.componentInstance;
    const http = TestBed.inject(HttpTestingController);
    fixture.detectChanges();
    const base = documents.snapshot();
    const file = new File(['STEP data'], 'pending.step');
    workspace.importStep({ target: { files: [file] } } as unknown as Event);
    const request = http.expectOne('/api/v1/solids/import-step');
    expect(workspace.busy()).toBe(true);

    fixture.componentRef.setInput('entry', { mode: 'sketch' });
    await fixture.whenStable();
    expect(fixture.nativeElement.querySelector('main').dataset.mode).toBe('sketch');
    const editor: SketchEditor = fixture.debugElement.query(By.directive(SketchEditor)).componentInstance;
    editor.cancelSketch();
    await fixture.whenStable();
    expect(fixture.nativeElement.querySelector('main').dataset.mode).toBe('model');
    expect(documents.snapshot()).toBe(base);
    request.flush({
      drawing_id: null, revision: null, kernel: 'Open CASCADE', unit: 'mm',
      features: [], display_id: 'obsolete-step', tessellation_tolerance: 0.1, faces: [], edges: [],
    });
    expect(workspace.model()).toBeNull();
    expect(workspace.busy()).toBe(false);
    http.verify();
  });
});

it('requires an explicit DXF plane, cancels an upload, and preserves first-drawing unspecified units', async () => {
  TestBed.configureTestingModule({
    imports: [SolidWorkspace],
    providers: [provideHttpClient(), provideHttpClientTesting(),
      { provide: SOLID_VIEWPORT_RENDERER, useValue: () => { throw new Error('No WebGL in jsdom'); } }],
  });
  TestBed.inject(WorkspaceStorage).useAccount('dxf-scope');
  const documents = TestBed.inject(CadDocumentStore);
  const fixture = TestBed.createComponent(SolidWorkspace);
  const http = TestBed.inject(HttpTestingController);
  const root: HTMLElement = fixture.nativeElement;
  fixture.detectChanges();
  const input = root.querySelector<HTMLInputElement>('.model-pane input[accept=".dxf"]')!;
  Object.defineProperty(input, 'files', { value: [new File(['DXF'], 'planar.dxf')] });
  const choose = () => {
    input.dispatchEvent(new Event('change'));
    fixture.detectChanges();
    expect(root.querySelector('.sketch-plane-picker h2')?.textContent).toContain('DXF destination');
    http.expectNone('/api/v1/drawings/import-dxf');
    const picker = root.querySelector('.sketch-plane-picker')!;
    const buttons = picker.querySelectorAll<HTMLButtonElement>('button');
    expect(buttons[1].disabled && buttons[2].disabled).toBe(true);
    buttons[0].click();
    fixture.detectChanges();
    return http.expectOne('/api/v1/drawings/import-dxf');
  };

  const pending = choose();
  root.querySelector<HTMLButtonElement>('.sketch-plane-picker button:last-of-type')!.click();
  expect(pending.cancelled).toBe(true);
  expect(documents.document()).toBeNull();
  const imported = choose();
  const sketch = emptySketch('XY', null);
  const circle = newEntity('circle', [[5, 10]], 3);
  imported.flush({ ...sketch, entities: [circle] });
  await fixture.whenStable();
  expect(documents.document()).toBeNull();
  root.querySelector<HTMLButtonElement>('.sketch-pane [data-command="finish"]')!.click();
  await fixture.whenStable();
  const review = http.expectOne('/api/v1/geometry/inspect');
  review.flush({ features: [], warnings: [] });
  expect(documents.document()?.units).toBeNull();
  expect(documents.drawing()?.sketch).toMatchObject({
    units: null, edit_state: 'finished', entities: [circle], drawing_id: sketch.drawing_id,
  });
  http.verify();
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

it('rejects a late preview after either project or account changes with identical saved revisions', () => {
  TestBed.configureTestingModule({
    imports: [SolidWorkspace],
    providers: [provideHttpClient(), provideHttpClientTesting()],
  });
  const storage = TestBed.inject(WorkspaceStorage);
  const documents = TestBed.inject(CadDocumentStore);
  const http = TestBed.inject(HttpTestingController);
  storage.useAccount('preview-owner');
  storage.useProject('original-project');
  const sketch = emptySketch();
  documents.replaceSketch({ name: 'Shared sketch', sketch });
  const base = documents.snapshot();
  const recipe: SolidFeature = { id: 'pad', kind: 'extrude', boundary_id: 'outline', depth: 3, hole_ids: [] };
  const features = [{ sketch_id: sketch.drawing_id, recipe }];
  for (const changeScope of [() => storage.useProject('other-project'), () => storage.useAccount('other-owner')]) {
    const fixture = TestBed.createComponent(SolidWorkspace);
    const workspace = fixture.componentInstance;
    workspace.build(features, recipe.id, true);
    const pending = http.expectOne('/api/v1/solids/model');
    expect(workspace.busy()).toBe(true);
    changeScope();
    documents.load(base);
    expect(documents.document()?.revision).toBe(base.document?.revision);
    pending.flush(solidResult(pending.request.body));
    expect(documents.partFeatures()).toEqual([]);
    expect(workspace.model()).toBeNull();
    expect(workspace.busy()).toBe(false);
    fixture.destroy();
  }
  http.verify();
});

it('defaults a new document to its final feature even when the previous document shares feature IDs', () => {
  TestBed.configureTestingModule({
    imports: [SolidWorkspace],
    providers: [provideHttpClient(), provideHttpClientTesting(),
      { provide: SOLID_VIEWPORT_RENDERER, useValue: () => { throw new Error('No WebGL in jsdom'); } }],
  });
  TestBed.inject(WorkspaceStorage).useAccount('display-scope');
  const documents = TestBed.inject(CadDocumentStore);
  const http = TestBed.inject(HttpTestingController);
  documents.replaceSketch({ name: 'Shared sketch', sketch: emptySketch() }, documents.snapshot(),
    ['first', 'last'].map((id) => ({ id, kind: 'extrude', boundary_id: 'outline', depth: 3, hole_ids: [] })));
  const fixture = TestBed.createComponent(SolidWorkspace);
  const workspace = fixture.componentInstance;
  fixture.detectChanges();
  const opening = http.expectOne('/api/v1/solids/model');
  expect(opening.request.body.display_id).toBe('last');
  opening.flush(solidResult(opening.request.body));
  workspace.build(workspace.partFeatures(), 'first');
  const first = http.expectOne('/api/v1/solids/model');
  first.flush(solidResult(first.request.body));
  expect(workspace.model()?.display_id).toBe('first');

  documents.load({ document: { ...documents.document()!, document_id: 'new-part' } });
  fixture.detectChanges();
  const independent = http.expectOne('/api/v1/solids/model');
  expect(independent.request.body.display_id).toBe('last');
  independent.flush(solidResult(independent.request.body));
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
  workspace.exportStep();
  http.expectNone('/api/v1/solids/export-step');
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
  workspace.exportStep();
  const staleExport = http.expectOne('/api/v1/solids/export-step');
  documents.load(updated);
  staleExport.flush(new Blob(['obsolete STEP']));
  expect(workspace.message()).not.toBe('STEP exported.');
  expect(workspace.busy()).toBe(false);
  await fixture.whenStable();
  inspect();

  const canceled = await propose(52, 50);
  command('cancel').click();
  await fixture.whenStable();
  expect(canceled.cancelled).toBe(true);
  expect(documents.snapshot().document).toEqual(updated.document);
  expect(workspace.model()).toEqual(regenerated);

  const delayed = await propose(53, 50);
  const working = fixture.debugElement.injector.get(SketchEditSession).current()!.working;
  const staged = working.snapshot();
  working.editSketchById(sketch.drawing_id, (draft) => { draft.entities[0].points[1][0] = 51; });
  working.restore(staged);
  delayed.flush({ detail: { code: 'invalid_boundary', feature_id: feature.id, sketch_id: sketch.drawing_id,
    message: 'Error from an older edit.' } }, { status: 422, statusText: 'Invalid profile' });
  await fixture.whenStable();
  const failure = root.querySelector('.sketch-pane [role="alert"]')?.textContent;
  expect(failure).toContain('changed during validation');
  expect(failure).not.toContain('older edit');
  expect(workspace.model()).toEqual(regenerated);
  command('cancel').click();
  await fixture.whenStable();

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

it.each([{}, { principal_work_planes: false }])('stages only an XY sketch with server capability %j', async (capability) => {
  TestBed.configureTestingModule({
    imports: [SolidWorkspace],
    providers: [
      provideHttpClient(), provideHttpClientTesting(),
      { provide: SOLID_VIEWPORT_RENDERER, useValue: () => { throw new Error('No WebGL in jsdom'); } },
    ],
  });
  TestBed.inject(AccountSession).config.set({ ...accountConfig, ...capability });
  TestBed.inject(WorkspaceStorage).useAccount('plane-selection-test');
  const documents = TestBed.inject(CadDocumentStore);
  documents.assignPartUnits('cm');
  const side = documents.createSketch({ plane: 'YZ' })!;
  const committed = documents.snapshot();
  const fixture = TestBed.createComponent(SolidWorkspace);
  fixture.componentRef.setInput('entry', { mode: 'sketch', sketchId: side });
  fixture.detectChanges();
  await fixture.whenStable();
  const root = fixture.nativeElement as HTMLElement;
  const mode = () => root.querySelector('main')?.dataset['mode'];
  const picker = () => root.querySelector<HTMLElement>('.sketch-plane-picker')!;
  const chosen = () => picker().querySelector('[aria-pressed="true"]')?.textContent?.trim();
  expect(mode()).toBe('select-sketch-plane');
  expect(chosen()).toBe('YZ Plane');
  expect(documents.snapshot()).toBe(committed);
  expect(root.querySelector('t360-sketch-editor')).toBeNull();

  const origin = root.querySelector<HTMLDetailsElement>('t360-model-browser details')!;
  origin.open = true;
  origin.querySelectorAll('button')[1].click();
  fixture.detectChanges();
  expect(chosen()).toBe('XZ Plane');
  expect(documents.snapshot()).toBe(committed);

  picker().querySelector<HTMLButtonElement>('.primary')!.click();
  await fixture.whenStable();
  expect(mode()).toBe('sketch');
  expect(root.querySelector('solid-viewport .canvas')?.getAttribute('aria-label')).toBe('XY sketch viewport');
  expect(documents.snapshot()).toBe(committed);
  root.querySelector<HTMLButtonElement>('[data-command="finish"]')!.click();
  await fixture.whenStable();
  expect(mode()).toBe('model');
  expect(documents.sketches().map(({ sketch }) => [sketch.plane, sketch.units])).toEqual([['YZ', 'cm'], ['XY', 'cm']]);
  expect(documents.getSketch(side)?.sketch).toBe(committed.document!.sketches[0].sketch);
  TestBed.inject(HttpTestingController).verify();
});

it('edits saved non-XY sketches and stages new principal-plane sketches in assigned part units', async () => {
  TestBed.configureTestingModule({
    imports: [SolidWorkspace],
    providers: [provideHttpClient(), provideHttpClientTesting(),
      { provide: SOLID_VIEWPORT_RENDERER, useValue: () => { throw new Error('No WebGL in jsdom'); } }],
  });
  const http = TestBed.inject(HttpTestingController);
  const config = TestBed.inject(AccountSession).loadConfig();
  http.expectOne('/api/auth/config').flush({ ...accountConfig, principal_work_planes: true });
  await config;
  TestBed.inject(WorkspaceStorage).useAccount('principal-plane-authoring');
  const documents = TestBed.inject(CadDocumentStore);
  const base = emptySketch('XY', null);
  documents.replaceSketch({ name: 'Imported base', sketch: base });
  const fixture = TestBed.createComponent(SolidWorkspace);
  const root: HTMLElement = fixture.nativeElement;
  const command = (name: string) => root.querySelector<HTMLButtonElement>(`[data-command="${name}"]`)!;
  const editSession = fixture.debugElement.injector.get(SketchEditSession);
  const mode = () => root.querySelector('main')?.dataset['mode'];
  fixture.detectChanges();
  expect(command('start-sketch').disabled).toBe(true);

  expect(documents.assignPartUnits('cm')).toBe(true);
  const side = documents.createSketch({ plane: 'YZ' })!;
  const committed = documents.snapshot();
  fixture.detectChanges();
  expect(command('edit-sketch').disabled).toBe(false);
  command('edit-sketch').click();
  await fixture.whenStable();
  expect(mode()).toBe('sketch');
  expect(editSession.current()?.working.drawing()?.sketch).toMatchObject({ drawing_id: side, plane: 'YZ', units: 'cm' });
  command('cancel').click();
  await fixture.whenStable();
  expect(mode()).toBe('model');
  expect(documents.snapshot()).toBe(committed);

  command('start-sketch').click();
  fixture.detectChanges();
  const planes = root.querySelectorAll<HTMLButtonElement>('.sketch-plane-picker .primary');
  expect([...planes].map((button) => button.textContent?.trim())).toEqual(['XY Plane', 'XZ Plane', 'YZ Plane']);
  planes[1].click();
  await fixture.whenStable();
  expect(mode()).toBe('sketch');
  expect(editSession.current()?.working.drawing()?.sketch).toMatchObject({ plane: 'XZ', units: 'cm' });
  expect(documents.snapshot()).toBe(committed);
  command('finish').click();
  await fixture.whenStable();
  expect(mode()).toBe('model');
  expect(documents.sketches().map(({ sketch }) => [sketch.plane, sketch.units])).toEqual([
    ['XY', 'cm'], ['YZ', 'cm'], ['XZ', 'cm'],
  ]);
  expect(documents.getSketch(side)?.sketch).toBe(committed.document!.sketches[1].sketch);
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
  const rotated = structuredClone(sameGeometry.document!);
  rotated.sketches[0].sketch.plane = 'XZ';
  documents.load({ document: rotated });
  const rotatedWorkspace = TestBed.createComponent(SolidWorkspace);
  rotatedWorkspace.detectChanges();
  http.expectNone('/api/v1/geometry/inspect');
  const changedPlane = http.expectOne('/api/v1/solids/model');
  expect(changedPlane.request.body.sketches[0]).toMatchObject({
    plane: 'XZ', revision: changed.request.body.sketches[0].revision,
  });
  changedPlane.flush(solidResult(changedPlane.request.body, 15_000));
  rotatedWorkspace.destroy();

  storage.useProject('other-project');
  documents.load(sameGeometry);
  const third = TestBed.createComponent(SolidWorkspace);
  third.detectChanges();
  inspect();
  const independent = http.expectOne('/api/v1/solids/model');
  independent.flush(solidResult(independent.request.body, 15_000));
  http.verify();
});
