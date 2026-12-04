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
import { appRoutes } from './app.routes';
import { WorkspaceStorage } from './core/workspace-storage';
import { legacyRoute } from './legacy-location';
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
      ],
    }).compileComponents();
  });

  afterEach(() => {
    TestBed.inject(HttpTestingController).verify();
    localStorage.removeItem('t360-signed-in');
  });

  function setup() {
    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();
    const router = TestBed.inject(Router);
    const http = TestBed.inject(HttpTestingController);
    const nextRequest = (url: string) => vi.waitFor(() => http.expectOne(url));
    return { fixture, router, http, nextRequest };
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
    const { fixture, router, nextRequest } = setup();
    const open = async (path: string) => {
      const navigation = router.navigateByUrl(path);
      (await nextRequest('/api/auth/config')).flush(config);
      (await nextRequest('/api/auth/me')).flush(account);
      await navigation;
      await fixture.whenStable();
    };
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
