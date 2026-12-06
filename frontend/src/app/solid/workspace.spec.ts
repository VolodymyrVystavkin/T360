import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { CadDocumentStore } from '../cad-document/store';
import type { SketchConstraint } from '../dxf/constraint-types';
import { emptySketch, newEntity } from '../dxf/model';
import { SketchEditor } from '../dxf/sketch-editor';
import { LoadingService } from '../loading/loading.service';
import { ModelResult, type SolidFeature } from './model';
import { SOLID_VIEWPORT_RENDERER } from './viewport';
import { SolidWorkspace } from './workspace';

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

it('opens the existing feature form from the Model ribbon and uses the existing build request', async () => {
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
  expect(build.request.body.sketch.drawing_id).toBe(sketch.drawing_id);
  expect(build.request.body.features).toMatchObject([
    { kind: 'extrude', boundary_id: 'profile', depth: 6 },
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
  const result: ModelResult = {
    drawing_id: sketch.drawing_id, revision: sketch.revision,
    kernel: 'Open CASCADE', unit: 'mm', features: [], display_id: feature.id,
    tessellation_tolerance: 0.1, faces: [], edges: [],
  };
  workspace.build([feature], feature.id, true);
  const outdated = http.expectOne('/api/v1/solids/model');
  expect(documents.features()).toEqual([]);
  documents.editSketch((draft) => { draft.units = 'in'; });
  outdated.flush(result);
  expect(workspace.model()).toBeNull();
  expect(documents.features()).toEqual([]);

  workspace.build([feature], feature.id, true);
  const build = http.expectOne('/api/v1/solids/model');
  expect(build.request.body.sketch.units).toBe('in');
  expect(build.request.body.features).toEqual([feature]);
  build.flush({ ...result, revision: documents.drawing()!.sketch.revision });
  expect(documents.features()).toEqual([feature]);
  expect(workspace.features()).toBe(documents.features());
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
  const lastGood: ModelResult = {
    drawing_id: sketch.drawing_id, revision: sketch.revision, kernel: 'Open CASCADE', unit: 'mm',
    display_id: feature.id, tessellation_tolerance: 0.1, faces: [], edges: [], features: [],
  };
  const http = TestBed.inject(HttpTestingController);
  const fixture = TestBed.createComponent(SolidWorkspace);
  const workspace = fixture.componentInstance;
  workspace.model.set(lastGood);
  fixture.componentRef.setInput('entry', { mode: 'sketch' });
  await fixture.whenStable();

  const root: HTMLElement = fixture.nativeElement;
  const editor: SketchEditor = fixture.debugElement.query(By.directive(SketchEditor)).componentInstance;
  const mode = () => root.querySelector('main')?.dataset['mode'];
  const command = (id: string) => root.querySelector<HTMLButtonElement>(`[data-command="${id}"]`)!;
  const retry = () => [...root.querySelectorAll('button')]
    .find((button) => button.textContent?.trim() === 'Retry regeneration')!;
  expect(mode()).toBe('sketch');
  const driving = root.querySelector<HTMLInputElement>('[aria-label="Sketch constraints"] input')!;
  driving.value = '50';
  driving.dispatchEvent(new Event('input', { bubbles: true }));
  driving.dispatchEvent(new Event('change', { bubbles: true }));
  const solve = http.expectOne('/api/v1/sketches/solve');
  expect(solve.request.body.constraints).toEqual([{ ...width, value: 50 }]);
  expect(driving.value).toBe('40');
  solve.flush({
    status: 'fully_constrained', degrees_of_freedom: 0, constraints: [{ ...width, value: 50 }],
    changed_entities: [{ ...rectangle, revision: 2, points: [[0, 0], [50, 0], [50, 30], [0, 30]] }],
  });
  fixture.detectChanges();
  expect(driving.value).toBe('50');
  expect(documents.drawing()?.sketch.entities[0].points[1]).toEqual([40, 0]);
  command('finish').click();
  fixture.detectChanges();
  expect(mode()).toBe('model');
  const committed = documents.snapshot();
  const inspection = http.expectOne('/api/v1/geometry/inspect');
  expect(inspection.request.body.entities[0].points[1]).toEqual([50, 0]);
  inspection.flush(null, { status: 503, statusText: 'Unavailable' });
  fixture.detectChanges();
  expect(workspace.model()).toBe(lastGood);
  expect(root.querySelector('.workspace-notices [role="alert"]')?.textContent)
    .toContain('Could not read sketch profiles');
  expect(retry().disabled).toBe(false);

  command('edit-sketch').click();
  await fixture.whenStable();
  editor.changeUnits('in');
  expect(editor.sketch.units).toBe('in');
  command('cancel').click();
  await fixture.whenStable();
  expect(mode()).toBe('model');
  expect(documents.snapshot()).toBe(committed);
  expect(workspace.model()).toBe(lastGood);
  http.expectNone('/api/v1/geometry/inspect');

  const replay = () => {
    http.expectOne('/api/v1/geometry/inspect').flush({ features: [], warnings: [] });
    const request = http.expectOne('/api/v1/solids/model');
    expect(request.request.body.features).toEqual([feature]);
    expect(request.request.body.display_id).toBe(feature.id);
    expect(request.request.body.sketch).toEqual(documents.drawing()?.sketch);
    return request;
  };
  retry().click();
  replay().flush(
    { detail: { message: 'The modeling worker is temporarily unavailable.' } },
    { status: 503, statusText: 'Unavailable' },
  );
  fixture.detectChanges();
  expect(workspace.model()).toBe(lastGood);
  expect(root.querySelector('.workspace-notices [role="alert"]')?.textContent)
    .toContain('The modeling worker is temporarily unavailable');

  retry().click();
  const regenerated = { ...lastGood, revision: documents.drawing()!.sketch.revision };
  replay().flush(regenerated);
  fixture.detectChanges();
  expect(workspace.model()).toEqual(regenerated);
  expect(retry()).toBeUndefined();
  expect(documents.snapshot()).toBe(committed);

  documents.editSketch((draft) => { draft.entities = []; });
  fixture.detectChanges();
  replay().flush(
    { detail: { message: 'Choose a recognized closed sketch profile.' } },
    { status: 422, statusText: 'Invalid profile' },
  );
  fixture.detectChanges();
  expect(workspace.model()).toEqual(regenerated);
  expect(root.querySelector('.workspace-notices [role="alert"]')?.textContent)
    .toContain('Choose a recognized closed sketch profile');
  http.verify();
});
