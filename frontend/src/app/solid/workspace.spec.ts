import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { CadDocumentStore } from '../cad-document/store';
import { emptySketch } from '../dxf/model';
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
