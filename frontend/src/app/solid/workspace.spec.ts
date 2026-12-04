import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { CadDraftService } from '../cad-draft.service';
import { emptySketch } from '../dxf/model';
import { LoadingService } from '../loading/loading.service';
import { ModelResult } from './model';
import { SOLID_VIEWPORT_RENDERER } from './viewport';
import { SolidWorkspace } from './workspace';

describe('3D workspace loading', () => {
  it('clears the STEP loader on failure and preserves the open model for retry', () => {
    TestBed.configureTestingModule({
      imports: [SolidWorkspace],
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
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

it('opens the existing feature form from the Model ribbon and uses the existing build request', () => {
  TestBed.configureTestingModule({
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
  });
  const fixture = TestBed.createComponent(SolidWorkspace);
  const workspace = fixture.componentInstance;
  const sketch = emptySketch();
  TestBed.inject(CadDraftService).capture(sketch, 'Test sketch');
  const http = TestBed.inject(HttpTestingController);
  const element: HTMLElement = fixture.nativeElement;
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
  expect(extrude().getAttribute('aria-pressed')).toBe('true');
  expect(
    element.querySelector('.properties-pane form[aria-label="Add solid feature"]'),
  ).not.toBeNull();

  workspace.depth = 6;
  element
    .querySelector('form[aria-label="Add solid feature"]')!
    .dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  const build = http.expectOne('/api/v1/solids/model');
  expect(build.request.body.sketch.drawing_id).toBe(sketch.drawing_id);
  expect(build.request.body.features).toMatchObject([
    { kind: 'extrude', boundary_id: 'profile', depth: 6 },
  ]);
  build.flush(
    { detail: { message: 'Model rejected for this test' } },
    { status: 422, statusText: 'Rejected' },
  );
  expect(workspace.error()).toBe('Model rejected for this test');
  http.verify();
});
