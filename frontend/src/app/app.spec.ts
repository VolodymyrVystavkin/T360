import { TestBed } from '@angular/core/testing';
import { Location } from '@angular/common';
import { HttpClient, provideHttpClient, withInterceptors } from '@angular/common/http';
import { provideHttpClientTesting, HttpTestingController } from '@angular/common/http/testing';
import { App } from './app';
import { AnalysisResult } from './analysis.service';
import { NgForm } from '@angular/forms';
import { vi } from 'vitest';
import { provideRouter, Router } from '@angular/router';
import { By } from '@angular/platform-browser';
import { firstValueFrom } from 'rxjs';
import { Account, AccountSession } from './accounts/session';
import { AuthPage } from './accounts/auth-page';
import { protectedApiInterceptor } from './accounts/protected-api.interceptor';
import { ProjectWorkspace, projectsPath, type Project } from './accounts/projects';
import { appRoutes } from './app.routes';
import { CadDocumentStore } from './cad-document/store';
import { WorkspaceStorage } from './core/workspace-storage';
import { SketchEditor } from './dxf/sketch-editor';
import type { Measurement } from './dxf/geometry-api';
import { GeometryStudyArchive } from './dxf/geometry-study';
import { emptySketch, newEntity } from './dxf/model';
import { legacyRoute } from './legacy-location';
import { SOLID_VIEWPORT_RENDERER } from './solid/viewport';
import { Workbench } from './workbench';

const account: Account = {
  id: 'verified-account',
  email: 'test@example.com',
  first_name: 'Test',
  last_name: 'Engineer',
  avatar_url: null,
  has_password: true,
  providers: [],
  is_email_verified: true,
  created_at: '',
  updated_at: '',
  last_login_at: null,
};

const config = {
  enabled: true,
  email_enabled: true,
  development_mail_inbox: null,
  providers: [],
  terms_version: null,
  terms_url: null,
};

const result: AnalysisResult = {
  nominal: 0.5,
  worst_case: { lower: 0.15, upper: 0.85, half_width: 0.35 },
  rss: { lower: 0.27, upper: 0.73, half_width: 0.23 },
  monte_carlo: {
    mean: 0.5,
    standard_deviation: 0.13,
    minimum: 0.2,
    maximum: 0.8,
    p025: 0.25,
    p975: 0.75,
    yield_percent: 99,
    counts: [1, 2],
    bin_edges: [0.2, 0.5, 0.8],
    samples: 10000,
    seed: 42,
  },
  insights: ['Largest contribution: Housing.'],
};

describe('Engineering analysis workspace', () => {
  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [Workbench],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([])],
    }).compileComponents();
    TestBed.inject(AccountSession).setAccount(account);
  });
  afterEach(() => {
    TestBed.inject(HttpTestingController).verify();
    localStorage.removeItem('t360-signed-in');
  });

  it('renders the editable stack and analysis action', async () => {
    const fixture = TestBed.createComponent(Workbench);
    await fixture.whenStable();
    expect(fixture.nativeElement.textContent).toContain('Tolerance analysis');
    expect(fixture.nativeElement.querySelectorAll('tbody tr').length).toBe(3);
    expect(fixture.nativeElement.textContent).toContain('Run analysis');
  });

  it('sends the seed and signed dimensions and displays the response', () => {
    const fixture = TestBed.createComponent(Workbench);
    const app = fixture.componentInstance;
    app.run({ invalid: false } as NgForm);
    expect(app.busy()).toBe(true);
    const request = TestBed.inject(HttpTestingController).expectOne('/api/tolerance/analyze');
    expect(request.request.method).toBe('POST');
    expect(request.request.body.seed).toBe(42);
    expect(request.request.body.components[1].coefficient).toBe(-1);
    request.flush(result);
    fixture.detectChanges();
    expect(app.busy()).toBe(false);
    expect(fixture.nativeElement.textContent).toContain('Simulated yield');
    expect(fixture.nativeElement.textContent).toContain('99.00');
  });

  it('shows service failures and allows a retry', () => {
    const app = TestBed.createComponent(Workbench).componentInstance;
    app.run({ invalid: false } as NgForm);
    TestBed.inject(HttpTestingController)
      .expectOne('/api/tolerance/analyze')
      .flush('Unavailable', { status: 503, statusText: 'Unavailable' });
    expect(app.error()).toContain('Cannot reach');
    expect(app.busy()).toBe(false);
    app.run({ invalid: false } as NgForm);
    TestBed.inject(HttpTestingController).expectOne('/api/tolerance/analyze').flush(result);
    expect(app.error()).toBe('');
    app.add();
    expect(app.result()).toBeNull();
  });

  it('shows indeterminate Monte Carlo progress and clears it when the user stops waiting', async () => {
    const fixture = TestBed.createComponent(Workbench);
    const workspace = fixture.componentInstance;
    const panel = fixture.nativeElement as HTMLElement;
    fixture.detectChanges();
    const run = panel.querySelector<HTMLButtonElement>('#manual-analysis-panel button[type="submit"]')!;
    run.focus();
    workspace.run({ invalid: false } as NgForm);
    const request = TestBed.inject(HttpTestingController).expectOne('/api/tolerance/analyze');
    const stop = await vi.waitFor(() => {
      fixture.detectChanges();
      const control = panel.querySelector<HTMLButtonElement>('t360-loading-overlay button');
      expect(control).not.toBeNull();
      return control!;
    }, { timeout: 1500 });
    expect(stop.textContent?.trim()).toBe('Stop waiting');
    const progress = panel.querySelector('t360-loading-overlay [role="progressbar"]');
    expect(progress?.getAttribute('aria-label')).toContain('Monte Carlo');
    expect(progress?.hasAttribute('aria-valuenow')).toBe(false);
    stop.focus();
    stop.click();
    fixture.detectChanges();
    expect(request.cancelled).toBe(true);
    expect(workspace.busy()).toBe(false);
    expect(panel.querySelector('t360-loading-overlay [role="progressbar"]')).toBeNull();
    expect(panel.textContent).toContain('Stopped waiting for the tolerance analysis.');
    await vi.waitFor(() => expect(document.activeElement).toBe(run));
  });

  it('rejects reversed specifications without an API request', () => {
    const app = TestBed.createComponent(Workbench).componentInstance;
    app.input.lower_spec = 2;
    app.run({ invalid: false } as NgForm);
    expect(app.error()).toContain('Lower specification');
  });
});

describe('T360 application routing', () => {
  beforeEach(async () => {
    localStorage.removeItem('t360-signed-in');
    await TestBed.configureTestingModule({
      imports: [App],
      providers: [
        provideRouter(appRoutes),
        provideHttpClient(withInterceptors([protectedApiInterceptor])),
        provideHttpClientTesting(),
        { provide: SOLID_VIEWPORT_RENDERER, useValue: () => { throw new Error('No WebGL in jsdom'); } },
      ],
    }).compileComponents();
  });

  afterEach(() => {
    TestBed.inject(HttpTestingController).verify();
    localStorage.removeItem('t360-signed-in');
    vi.restoreAllMocks();
  });

  function setup() {
    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();
    const router = TestBed.inject(Router);
    const http = TestBed.inject(HttpTestingController);
    const nextRequest = (url: string) => vi.waitFor(() => http.expectOne(url));
    const verifiedNavigation = async (navigation?: Promise<boolean>) => {
      (await nextRequest('/api/auth/config')).flush(config);
      (await nextRequest('/api/auth/me')).flush(account);
      await navigation;
      await fixture.whenStable();
    };
    return { fixture, router, http, nextRequest, verifiedNavigation };
  }

  function button(parent: Element, label: string) {
    const control = [...parent.querySelectorAll('button')].find((b) => b.textContent?.trim() === label);
    expect(control, label).toBeDefined();
    return control!;
  }

  it('renders the public landing without a session and guards its workspace link', async () => {
    const { fixture, router, http, nextRequest } = setup();
    await router.navigateByUrl('/');
    (await nextRequest('/api/auth/config')).flush(config);
    (await nextRequest('/api/auth/me')).flush(null, { status: 401, statusText: 'Unauthorized' });
    await fixture.whenStable();

    expect(router.url).toBe('/');
    expect(fixture.nativeElement.querySelector('h1').textContent).toBe('From design to precision.');
    expect(fixture.nativeElement.querySelector('t360-workbench')).toBeNull();
    expect(fixture.nativeElement.querySelector('t360-clearance-demo')).not.toBeNull();
    http.expectNone((request) => request.url.startsWith('/api/v1/'));

    const launch = fixture.nativeElement.querySelector('main a[href="/dashboard"]');
    launch.click();
    await fixture.whenStable();
    expect(router.url).toBe('/login?returnUrl=%2Fdashboard');
    expect(fixture.nativeElement.querySelector('t360-workbench')).toBeNull();
  });

  it('shows a workspace link and the account menu without requesting personal projects from the landing', async () => {
    const { fixture, router, http, nextRequest } = setup();
    await router.navigateByUrl('/');
    (await nextRequest('/api/auth/config')).flush(config);
    (await nextRequest('/api/auth/me')).flush(account);
    const session = TestBed.inject(AccountSession);
    await session.ensureLoaded();
    fixture.detectChanges();
    await fixture.whenStable();

    expect(session.account()?.id).toBe(account.id);
    expect(router.url).toBe('/');
    expect(fixture.nativeElement.querySelector('main a[href="/dashboard"]').textContent.trim()).toBe('Open Workspace');
    expect(fixture.nativeElement.querySelector('t360-workbench')).toBeNull();
    http.expectNone((request) => request.url.startsWith('/api/v1/'));
  });

  it('waits for the backend before rendering a bookmarked workspace and returns there after sign-in', async () => {
    const { fixture, router, nextRequest } = setup();
    const path = '/tolerance?source=manual';
    const open = router.navigateByUrl(path);
    (await nextRequest('/api/auth/config')).flush(config);
    const pendingSession = await nextRequest('/api/auth/me');

    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(fixture.nativeElement.querySelector('t360-workbench')).toBeNull();
      expect(fixture.nativeElement.querySelector('t360-global-loader').textContent).toContain('Checking your session');
      expect(fixture.nativeElement.querySelector('.route-content').hasAttribute('inert')).toBe(true);
    });
    pendingSession.flush(
      { detail: { code: 'sign_in_required' } },
      { status: 401, statusText: 'Unauthorized' },
    );
    await open;
    await fixture.whenStable();
    expect(router.parseUrl(router.url).queryParamMap.get('returnUrl')).toBe(path);
    expect(router.url.startsWith('/login?')).toBe(true);

    const form: AuthPage = fixture.debugElement.query(By.directive(AuthPage)).componentInstance;
    form.email = account.email;
    form.password = 'synthetic-registration-password';
    const signIn = form.submit({ invalid: false } as NgForm);
    (await nextRequest('/api/auth/login')).flush(account);
    await signIn;
    (await nextRequest('/api/auth/config')).flush(config);
    (await nextRequest('/api/auth/me')).flush(account);
    await fixture.whenStable();
    expect(router.url).toBe(path);
    expect(fixture.nativeElement.querySelector('t360-workbench')).not.toBeNull();
    expect(fixture.nativeElement.querySelector('.route-content').hasAttribute('inert')).toBe(false);
  });

  it('preserves existing workbench state across protected workspace navigation', async () => {
    const { fixture, router, verifiedNavigation } = setup();
    const open = (path: string) => verifiedNavigation(router.navigateByUrl(path));
    await open('/tolerance');
    const workbench: Workbench = fixture.debugElement.query(By.directive(Workbench)).componentInstance;
    workbench.input.lower_spec = 0.33;
    await open('/dashboard');
    expect(fixture.nativeElement.querySelector('workspace-pages')).not.toBeNull();
    await open('/settings');
    expect(fixture.nativeElement.querySelector('workspace-settings')).not.toBeNull();
    const current = fixture.debugElement.query(By.directive(Workbench)).componentInstance;
    expect(current).toBe(workbench);
    expect(current.input.lower_spec).toBe(0.33);
  });

  it('opens all CAD aliases in the same guarded workspace with their legacy entry views', async () => {
    const { fixture, router, http, verifiedNavigation } = setup();
    const root: HTMLElement = fixture.nativeElement;
    let workspace: HTMLElement | null = null;
    for (const [path, mode] of [
      ['/sketch', 'sketch'],
      ['/3d-model', 'model'],
      ['/dxf', 'sketch'],
      ['/3d', 'model'],
    ]) {
      await verifiedNavigation(router.navigateByUrl(path));
      const current = root.querySelector('solid-workspace') as HTMLElement;
      workspace ??= current;
      expect(current).toBe(workspace);
      expect(current.querySelector('main')?.dataset['mode']).toBe(mode);
      expect(!!current.querySelector('.sketch-pane:not([hidden]) t360-sketch-editor')).toBe(mode === 'sketch');
      expect(router.url).toBe(path);
      expect(root.querySelector('[aria-label="Main navigation"] [aria-current="page"]')?.textContent)
        .toContain('CAD Workspace');
    }
    button(root.querySelector('workspace-nav')!, 'CAD Workspace').click();
    await verifiedNavigation();
    expect(router.url).toBe('/cad');
    expect(root.querySelector('solid-workspace main')?.getAttribute('data-mode')).toBe('model');
    expect(root.querySelector('solid-workspace')).toBe(workspace);
    http.expectNone('/api/v1/geometry/inspect');
  });

  it('preserves the legacy CAD return URL when verification is required', async () => {
    const { fixture, router, nextRequest } = setup();
    const navigation = router.navigateByUrl('/dxf?source=bookmark');
    (await nextRequest('/api/auth/config')).flush(config);
    (await nextRequest('/api/auth/me')).flush({ ...account, is_email_verified: false });
    await navigation;
    await fixture.whenStable();
    expect(router.url.startsWith('/verify-email?')).toBe(true);
    expect(router.parseUrl(router.url).queryParamMap.get('returnUrl')).toBe('/dxf?source=bookmark');
    expect(fixture.nativeElement.querySelector('solid-workspace')).toBeNull();
  });

  it('selects XY, edits and finishes a sketch without navigating or remounting the workspace', async () => {
    const { fixture, router, http, nextRequest, verifiedNavigation } = setup();
    const root: HTMLElement = fixture.nativeElement;
    await verifiedNavigation(router.navigateByUrl('/cad'));
    const workspace = root.querySelector('solid-workspace')!;
    const viewport = workspace.querySelector('solid-viewport')!;
    const mode = () => workspace.querySelector('main')?.dataset['mode'];
    const documents = TestBed.inject(CadDocumentStore);
    const navigate = vi.spyOn(router, 'navigateByUrl');
    button(workspace, 'Start 2D Sketch').click();
    await fixture.whenStable();
    expect(mode()).toBe('select-sketch-plane');
    button(workspace, 'Cancel').click();
    await fixture.whenStable();
    expect(mode()).toBe('model');
    expect(documents.drawing()).toBeNull();

    button(workspace, 'Start 2D Sketch').click();
    await fixture.whenStable();
    button(workspace, 'XY Plane').click();
    await fixture.whenStable();
    expect(mode()).toBe('sketch');
    expect(workspace.querySelector('solid-viewport')).toBe(viewport);
    expect(viewport.querySelector('.canvas')?.getAttribute('data-sketch-tool')).toBe('select');
    expect(root.querySelector('t360-sketch-editor canvas')).toBeNull();
    expect(root.querySelector('aside[aria-labelledby="model-browser-title"]')?.hasAttribute('hidden')).toBe(false);
    expect(documents.drawing()).toBeNull();
    expect(workspace.querySelector<HTMLElement>('.model-pane')?.hidden).toBe(true);
    const sketchRibbon = workspace.querySelector('.sketch-pane t360-cad-ribbon')!;
    expect(sketchRibbon.querySelector('[role="tab"][aria-selected="true"]')?.textContent?.trim())
      .toBe('Sketch');
    const editor: SketchEditor = fixture.debugElement.query(By.directive(SketchEditor)).componentInstance;
    expect(editor.sketch.entities).toEqual([]);
    button(sketchRibbon, 'Rectangle').click();
    editor.addDrawingPoint([1, 1]);
    button(sketchRibbon, 'Finish Sketch').click();
    expect(mode()).toBe('sketch');
    expect(editor.finished).toBe(false);
    expect(editor.start).toEqual([1, 1]);
    editor.addDrawingPoint([21, 11]);
    await fixture.whenStable();
    const plate = editor.sketch;
    expect(plate.entities).toHaveLength(1);
    expect(documents.drawing()).toBeNull();
    button(sketchRibbon, 'Finish Sketch').click();
    const profileRequest = await nextRequest('/api/v1/geometry/inspect');
    expect(profileRequest.request.body).toMatchObject({
      drawing_id: plate.drawing_id, entities: plate.entities, edit_state: 'finished',
    });
    profileRequest.flush({ features: [], warnings: [] });
    await fixture.whenStable();
    expect(mode()).toBe('model');
    expect(workspace.querySelector('solid-viewport')).toBe(viewport);
    expect(viewport.querySelector('.canvas')?.hasAttribute('data-sketch-tool')).toBe(false);
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true }));
    expect(editor.finished).toBe(true);
    button(workspace.querySelector('.model-pane')!, 'Edit Sketch').click();
    await fixture.whenStable();
    expect(mode()).toBe('sketch');
    expect(editor.finished).toBe(false);
    expect(fixture.debugElement.query(By.directive(SketchEditor)).componentInstance).toBe(editor);
    expect(documents.drawing()?.sketch.entities).toEqual(plate.entities);
    expect(documents.drawing()?.sketch.edit_state).toBe('finished');
    expect(root.querySelector('solid-workspace')).toBe(workspace);
    expect(router.url).toBe('/cad');
    expect(navigate).not.toHaveBeenCalled();
    http.expectNone('/api/auth/me');
  });

  it('cancels a modified sketch and in-flight solve without writing the document', async () => {
    const { fixture, router, http, nextRequest, verifiedNavigation } = setup();
    await verifiedNavigation(router.navigateByUrl('/cad'));
    const root: HTMLElement = fixture.nativeElement;
    const documents = TestBed.inject(CadDocumentStore);
    const sketch = emptySketch();
    const line = newEntity('line', [[1, 1], [1, 10]]);
    sketch.entities = [line];
    sketch.edit_state = 'finished';
    documents.replaceSketch({ name: 'Before edit', sketch });
    (await nextRequest('/api/v1/geometry/inspect')).flush({ features: [], warnings: [] });
    await fixture.whenStable();
    const before = documents.snapshot();
    const write = vi.spyOn(TestBed.inject(WorkspaceStorage), 'write');
    const model = root.querySelector('.model-pane')!;
    button(model, 'Edit Sketch').click();
    await fixture.whenStable();
    const editor: SketchEditor = fixture.debugElement.query(By.directive(SketchEditor)).componentInstance;
    editor.renameDrawing('Discarded name');
    editor.inspectEntity(line.id);
    editor.property('point', '20', 1, 1);
    editor.autoDimensions();
    expect(editor.sketch.entities[0].points[1]).toEqual([1, 20]);
    expect(editor.sketch.annotations).toHaveLength(1);
    editor.analyzeTolerances();
    http.expectNone('/api/v1/analysis/import-drawing');
    editor.solveConstraints({ check: true, constraints: [] });
    const pending = http.expectOne('/api/v1/sketches/solve');
    await fixture.whenStable();
    const cancel = button(root.querySelector('.sketch-pane t360-cad-ribbon')!, 'Cancel Sketch');
    expect(cancel.disabled).toBe(false);
    cancel.click();
    await fixture.whenStable();
    expect(pending.cancelled).toBe(true);
    expect(root.querySelector('solid-workspace main')?.getAttribute('data-mode')).toBe('model');
    expect(documents.snapshot()).toBe(before);
    expect(write).not.toHaveBeenCalled();
    http.expectNone('/api/v1/geometry/inspect');

    button(model, 'Edit Sketch').click();
    await fixture.whenStable();
    expect(editor.name).toBe('Before edit');
    expect(editor.sketch.entities).toEqual([line]);
    expect(editor.sketch.annotations).toEqual([]);
    expect(editor.selectedCount).toBe(0);
    expect(editor.finished).toBe(false);
    expect(editor.canUndo).toBe(false);
    expect(documents.snapshot()).toBe(before);
  });

  it('saves a valid open sketch to the project and keeps extrusion unavailable', async () => {
    const { fixture, router, http, nextRequest, verifiedNavigation } = setup();
    await verifiedNavigation(router.navigateByUrl('/cad'));
    const root: HTMLElement = fixture.nativeElement;
    const saved = {
      id: 'open-sketch', name: 'Open sketch project', description: '', revision: 3, updated_at: '',
      project_data: { drawing_name: 'Open sketch', sketch: emptySketch(), features: [] },
    } satisfies Project;
    const url = `${projectsPath}/${saved.id}`;
    const open = TestBed.inject(ProjectWorkspace).open(saved.id);
    (await nextRequest(url + '?payload_version=3')).flush(saved);
    await open;
    await fixture.whenStable();
    const openSketch = () => button(root.querySelector('workbench-header')!, 'Open Sketch').click();
    openSketch();
    await fixture.whenStable();
    const editor: SketchEditor = fixture.debugElement.query(By.directive(SketchEditor)).componentInstance;
    const ribbon = root.querySelector('.sketch-pane t360-cad-ribbon')!;
    button(ribbon, 'Line').click();
    editor.addDrawingPoint([0, 0]);
    editor.addDrawingPoint([25, 0]);
    const documents = TestBed.inject(CadDocumentStore);
    expect(documents.drawing()?.sketch.entities).toHaveLength(0);
    button(ribbon, 'Save Sketch').click();
    const save = await nextRequest(url);
    expect(save.request.method).toBe('PUT');
    expect(save.request.body.project_data.document.sketches[0].sketch).toMatchObject({
      drawing_id: saved.project_data.sketch!.drawing_id, edit_state: 'editing',
      entities: [{ type: 'line', points: [[0, 0], [25, 0]] }],
    });
    save.flush({ ...saved, revision: 4, project_data: save.request.body.project_data });
    const inspect = await nextRequest('/api/v1/geometry/inspect');
    expect(inspect.request.body).toEqual(documents.drawing()?.sketch);
    inspect.flush({ features: [], warnings: [] });
    await fixture.whenStable();
    expect(root.querySelector('solid-workspace main')?.getAttribute('data-mode')).toBe('model');
    expect(root.querySelector<HTMLButtonElement>('.model-pane [data-command="extrude"]')?.disabled)
      .toBe(true);
    http.expectNone('/api/v1/solids/model');

    openSketch();
    await fixture.whenStable();
    button(root.querySelector('.sketch-pane')!, 'Drawing').click();
    await fixture.whenStable();
    button(document.body, 'Analyze Tolerances').click();
    const extraction = await nextRequest('/api/v1/analysis/import-drawing');
    expect(extraction.request.body).toEqual(documents.drawing()?.sketch);
    button(ribbon, 'Cancel Sketch').click();
    await fixture.whenStable();
    expect(extraction.cancelled).toBe(true);
  });

  it('clears the CAD presentation and its editor when project or account scope changes', async () => {
    const { fixture, router, verifiedNavigation } = setup();
    const root: HTMLElement = fixture.nativeElement;
    await verifiedNavigation(router.navigateByUrl('/cad'));
    button(root.querySelector('workbench-header')!, 'Open Sketch').click();
    await fixture.whenStable();
    const scratch = root.querySelector('solid-workspace');
    expect(scratch?.querySelector('t360-sketch-editor')).not.toBeNull();

    const editor: SketchEditor = fixture.debugElement.query(By.directive(SketchEditor)).componentInstance;
    const storage = TestBed.inject(WorkspaceStorage);
    const write = vi.spyOn(storage, 'write');
    editor.setTool('line');
    editor.addDrawingPoint([0, 0]);
    editor.addDrawingPoint([6, 0]);
    expect(editor.sketch.entities).toHaveLength(1);
    expect(TestBed.inject(CadDocumentStore).drawing()).toBeNull();

    storage.useProject('saved-project');
    await fixture.whenStable();
    const project = root.querySelector('solid-workspace');
    expect(project).not.toBe(scratch);
    expect(project?.querySelector('t360-sketch-editor')).toBeNull();
    expect(write).not.toHaveBeenCalled();

    TestBed.inject(AccountSession).setAccount({ ...account, id: 'other-verified-account' });
    await fixture.whenStable();
    expect(root.querySelector('solid-workspace')).not.toBe(project);
    expect(root.querySelector('solid-workspace main')?.getAttribute('data-mode')).toBe('model');
    expect(router.url).toBe('/cad');
  });

  it('opens a saved project in Sketch or Model using the same CAD destination', async () => {
    const { fixture, router, nextRequest, verifiedNavigation } = setup();
    const root: HTMLElement = fixture.nativeElement;
    const saved = {
      id: 'saved-plate', name: 'Saved plate', description: '', revision: 3, updated_at: '',
      project_data: { drawing_name: 'Plate sketch', sketch: emptySketch(), features: [] },
    } satisfies Project;
    const listUrl = projectsPath + '?limit=30&offset=0';
    const studyUrl = projectsPath + '/saved-plate/studies?limit=30&offset=0';

    await verifiedNavigation(router.navigateByUrl('/projects'));
    (await nextRequest(listUrl)).flush([saved]);
    const open = await vi.waitFor(() => {
      fixture.detectChanges();
      const page = root.querySelector('personal-projects')!;
      expect(page.textContent).toContain(saved.name);
      const control = button(page, 'Open');
      expect(control.disabled).toBe(false);
      return control;
    });
    open.click();
    (await nextRequest(projectsPath + '/saved-plate?payload_version=3')).flush(saved);
    (await nextRequest(studyUrl)).flush([]);
    await fixture.whenStable();
    expect(router.url).toBe('/projects');

    button(root.querySelector('personal-projects')!, 'Open sketch').click();
    await verifiedNavigation();
    expect(router.url).toBe('/cad');
    expect(root.querySelector('solid-workspace main')?.getAttribute('data-mode')).toBe('sketch');
    expect(root.querySelector<HTMLInputElement>('#drawing-panel .drawing-name input')?.value)
      .toBe('Plate sketch');

    await verifiedNavigation(router.navigateByUrl('/projects'));
    (await nextRequest(listUrl)).flush([saved]);
    (await nextRequest(studyUrl)).flush([]);
    await fixture.whenStable();
    button(root.querySelector('personal-projects')!, 'Open CAD Workspace').click();
    await verifiedNavigation();
    expect(router.url).toBe('/cad');
    expect(root.querySelector('solid-workspace main')?.getAttribute('data-mode')).toBe('model');
    expect(TestBed.inject(CadDocumentStore).drawing()?.sketch.drawing_id)
      .toBe(saved.project_data.sketch.drawing_id);
  });

  it('opens the annotated entity and the report measurement in Sketch on /cad', async () => {
    const { fixture, router, verifiedNavigation } = setup();
    const root: HTMLElement = fixture.nativeElement;
    await verifiedNavigation(router.navigateByUrl('/dimensions'));
    const sketch = emptySketch();
    const circle = newEntity('circle', [[0, 0]], 10);
    sketch.entities = [circle];
    sketch.gdt = [{ id: 'test-datum', kind: 'datum', entity_id: circle.id, label: 'A' }];
    TestBed.inject(CadDocumentStore).replaceSketch({ name: 'Datum plate', sketch });
    await fixture.whenStable();
    button(root.querySelector('annotation-workspace')!, 'Show source').click();
    await verifiedNavigation();
    expect(router.url).toBe('/cad');
    const editor = (): SketchEditor => fixture.debugElement.query(By.directive(SketchEditor)).componentInstance;
    expect(editor().selected).toBe(circle.id);

    await verifiedNavigation(router.navigateByUrl('/reports'));
    const document = TestBed.inject(CadDocumentStore);
    const current = document.drawing()!.sketch;
    const other = document.createSketch({ name: 'Unrelated sketch' })!;
    expect(document.drawing()?.sketch.drawing_id).toBe(other);
    const measurement: Measurement = {
      id: 'test-measurement', recipe: { kind: 'diameter', entity_ids: [circle.id] },
      drawing_id: current.drawing_id, drawing_revision: current.revision, entity_ids: [circle.id],
      algorithm: 'circle_diameter', units: 'mm', value: 20, path: [[-10, 0], [10, 0]],
      containment: null,
    };
    TestBed.inject(GeometryStudyArchive).record({
      measurement, variations: [], correlation: null, lower_spec: null, upper_spec: null,
      reject_interference: false, samples: 100, seed: 42, valid: 100, invalid: 0,
      interfering: 0, out_of_spec: 0, accepted: 100, yield_percent: 100,
      distribution: null, warnings: [],
    });
    await fixture.whenStable();
    button(root.querySelector('engineering-reports')!, 'Show measurement in Sketch').click();
    await verifiedNavigation();
    expect(router.url).toBe('/cad');
    expect(editor().selected).toBe(circle.id);
    expect(editor().geometryMeasurement).toEqual(measurement);
    expect(editor().sketch.drawing_id).toBe(current.drawing_id);
  });

  it('keeps protected content on resource 403 and clears private drafts after a protected 401', async () => {
    const { fixture, router, nextRequest, http } = setup();
    const open = router.navigateByUrl('/tolerance');
    (await nextRequest('/api/auth/config')).flush(config);
    (await nextRequest('/api/auth/me')).flush(account);
    await open;

    const storage = TestBed.inject(WorkspaceStorage);
    const api = TestBed.inject(HttpClient);
    storage.useProject('private-test-project');
    storage.write('test-private-draft', { name: 'private tolerance study' });
    const request = () => firstValueFrom(api.get('/api/v1/projects/private-test-project')).catch(() => null);
    const denied = request();
    http.expectOne('/api/v1/projects/private-test-project').flush(
      { detail: { code: 'forbidden', message: 'Access denied for this project.' } },
      { status: 403, statusText: 'Forbidden' },
    );
    await denied;
    await fixture.whenStable();
    expect(fixture.nativeElement.textContent).toContain('Access denied for this project.');
    expect(router.url).toBe('/tolerance');
    expect(storage.scope().projectId).toBe('private-test-project');

    const expired = request();
    http.expectOne('/api/v1/projects/private-test-project').flush(null, { status: 401, statusText: 'Unauthorized' });
    await expired;
    await fixture.whenStable();
    expect(router.url).toBe('/login?returnUrl=%2Ftolerance');
    expect(storage.scope()).toEqual({ accountId: null, projectId: null });
    expect(storage.read('test-private-draft')).toBeNull();
    expect(fixture.nativeElement.querySelector('t360-workbench')).toBeNull();
  });

  it('supports legacy verification links and removes the token from the URL after use', async () => {
    const { fixture, router, nextRequest } = setup();
    const token = 'synthetic-verification-link';
    const url = legacyRoute(`#/verify-email?token=${token}`);
    expect(url).toBe(`/verify-email#token=${token}`);
    expect(legacyRoute('#dxf')).toBe('/dxf');
    await router.navigateByUrl(url!);
    (await nextRequest('/api/auth/config')).flush(config);
    (await nextRequest('/api/auth/me')).flush(null, { status: 401, statusText: 'Unauthorized' });
    await fixture.whenStable();
    const form: AuthPage = fixture.debugElement.query(By.directive(AuthPage)).componentInstance;
    expect(form.token()).toBe(token);
    const address = TestBed.inject(Location);
    expect(address.path(true)).toBe(url);

    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(fixture.nativeElement.querySelector('account-auth button[type="submit"]')?.disabled).toBe(false);
    });
    const verify = form.submit({ invalid: false } as NgForm);
    (await nextRequest('/api/auth/verify-email')).flush(null);
    await verify;
    await fixture.whenStable();
    expect(address.path(true)).toBe('/verify-email');
    expect(fixture.nativeElement.textContent).toContain('Email verified.');
  });
});
