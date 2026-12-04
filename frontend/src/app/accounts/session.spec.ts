import { HttpClient, HttpXsrfTokenExtractor, provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { firstValueFrom } from 'rxjs';
import { WorkspaceStorage } from '../core/workspace-storage';
import { LoadingService } from '../loading/loading.service';
import { protectedApiInterceptor } from './protected-api.interceptor';
import { Account, AccountConfig, AccountSession, authFormScope, signOutScope } from './session';

const engineer: Account = {
  id: 'engineer-id',
  email: 'engineer@example.test',
  first_name: 'T360',
  last_name: 'Engineer',
  avatar_url: null,
  has_password: true,
  providers: [],
  is_email_verified: true,
  created_at: '',
  updated_at: '',
  last_login_at: null,
};

const config: AccountConfig = {
  enabled: true,
  email_enabled: true,
  development_mail_inbox: null,
  providers: [],
  terms_version: null,
  terms_url: null,
};

describe('Account session and protected HTTP requests', () => {
  let session: AccountSession;
  let http: HttpTestingController;
  let client: HttpClient;
  let xsrfToken: string;

  beforeEach(() => {
    localStorage.removeItem('t360-signed-in');
    xsrfToken = 'old-csrf-token';
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(withInterceptors([protectedApiInterceptor])),
        provideHttpClientTesting(),
        { provide: HttpXsrfTokenExtractor, useValue: { getToken: () => xsrfToken } },
      ],
    });
    session = TestBed.inject(AccountSession);
    http = TestBed.inject(HttpTestingController);
    client = TestBed.inject(HttpClient);
  });

  afterEach(() => {
    http.verify();
    localStorage.removeItem('t360-signed-in');
  });

  async function sessionRequest() {
    http.expectOne('/api/auth/config').flush(config);
    return vi.waitFor(() => http.expectOne('/api/auth/me'), { interval: 1 });
  }

  it('restores the server session without a browser marker and shares the pending check', async () => {
    const initial = session.ensureLoaded();
    expect(session.ensureLoaded()).toBe(initial);
    expect(session.checking()).toBe(true);
    expect(session.account()).toBeNull();
    expect(TestBed.inject(LoadingService).operations()).toEqual([]);
    const request = await sessionRequest();
    request.flush(engineer);
    await initial;
    await session.ensureLoaded();
    expect(session.checking()).toBe(false);
    expect(session.account()).toEqual(engineer);
  });

  it('tracks explicit account recovery inline and releases it when the service is down', async () => {
    const check = session.checkForAccountPage(true);
    const loading = TestBed.inject(LoadingService);
    expect(loading.active(authFormScope)()).toMatchObject({ type: 'session', blocking: false });
    const request = http.expectOne('/api/auth/config');
    expect(request.request.timeout).toBeGreaterThan(0);
    request.flush(null, { status: 503, statusText: 'Service Unavailable' });
    await check;
    expect(session.unavailable()).toBe(true);
    expect(loading.active(authFormScope)()).toBeNull();
  });

  it('tracks shared logout and preserves the account when logout is rejected', async () => {
    session.setAccount(engineer);
    const action = session.signOut(true);
    const loading = TestBed.inject(LoadingService);
    expect(loading.active(signOutScope)()).toMatchObject({ type: 'all', blocking: false });
    http.expectOne('/api/auth/logout-all').flush(null, { status: 503, statusText: 'Service Unavailable' });
    await expect(action).rejects.toMatchObject({ status: 503 });
    expect(loading.active(signOutScope)()).toBeNull();
    expect(session.account()).toEqual(engineer);

    const retry = session.signOut();
    http.expectOne('/api/auth/logout').flush(null, { status: 204, statusText: 'No Content' });
    await retry;
    expect(loading.active(signOutScope)()).toBeNull();
    expect(session.account()).toBeNull();
  });

  it('clears a stale session on a 401 from the backend without treating it as an outage', async () => {
    session.setAccount(engineer);
    const check = session.reload();
    (await sessionRequest()).flush(null, { status: 401, statusText: 'Unauthorized' });
    await check;
    expect(session.account()).toBeNull();
    expect(session.unavailable()).toBe(false);
    expect(session.sessionDenied()).toBe(false);
  });

  it('distinguishes failure to verify email, a forbidden session check and an outage', async () => {
    const check = session.ensureLoaded();
    (await sessionRequest()).flush(
      { detail: { code: 'verification_required' } },
      { status: 403, statusText: 'Forbidden' },
    );
    await check;
    expect(session.verificationRequired()).toBe(true);
    expect(session.account()).toBeNull();
    expect(session.sessionDenied()).toBe(false);

    const denied = session.reload();
    (await sessionRequest()).flush(null, { status: 403, statusText: 'Forbidden' });
    await denied;
    expect(session.sessionDenied()).toBe(true);
    expect(session.verificationRequired()).toBe(false);

    const offline = session.reload();
    (await sessionRequest()).flush(null, { status: 503, statusText: 'Service Unavailable' });
    await offline;
    expect(session.unavailable()).toBe(true);
    expect(session.sessionDenied()).toBe(false);
  });

  it('does not let an old session check restore account data after sign-out', async () => {
    session.setAccount(engineer);
    const check = session.reload();
    const request = await sessionRequest();
    session.setAccount(null);
    request.flush(engineer);
    await check;
    expect(session.account()).toBeNull();
    expect(session.checking()).toBe(false);
  });

  it('clears private workspace state after a protected 401 and keeps it after a resource 403', async () => {
    session.setAccount(engineer);
    const workspace = TestBed.inject(WorkspaceStorage);
    workspace.useProject('private-project');
    workspace.write('private-test-drawing', { private: true });

    const rejected = firstValueFrom(client.get('/api/v1/projects/private-project'));
    const denied = http.expectOne('/api/v1/projects/private-project');
    expect(denied.request.headers.get('X-T360-Account')).toBe(engineer.id);
    denied.flush(null, { status: 403, statusText: 'Forbidden' });
    await expect(rejected).rejects.toMatchObject({ status: 403 });
    expect(session.account()).toEqual(engineer);
    expect(session.sessionDenied()).toBe(false);
    expect(session.accessDenied()).toContain('permission');
    expect(workspace.scope().projectId).toBe('private-project');

    const expired = firstValueFrom(client.post('/api/tolerance/analyze', {}));
    http.expectOne('/api/tolerance/analyze').flush(null, { status: 401, statusText: 'Unauthorized' });
    await expect(expired).rejects.toMatchObject({ status: 401 });
    expect(session.account()).toBeNull();
    expect(session.accessDenied()).toBe('');
    expect(workspace.scope()).toEqual({ accountId: null, projectId: null });
    expect(workspace.read('private-test-drawing')).toBeNull();
  });

  it('preserves the current account when an older request fails after sign-in', async () => {
    session.setAccount(engineer);
    const oldRequest = firstValueFrom(client.get('/api/v1/projects'));
    const pending = http.expectOne('/api/v1/projects');
    // Sign-in can rotate the cookie while keeping the same user ID.
    session.setAccount(engineer);
    pending.flush(null, { status: 401, statusText: 'Unauthorized' });
    await expect(oldRequest).rejects.toMatchObject({ status: 401 });
    expect(session.account()).toEqual(engineer);
  });

  it('leaves public sign-in failures and other origins outside session handling', async () => {
    session.setAccount(engineer);
    const login = session.signIn(engineer.email, 'incorrect-password', false);
    const request = http.expectOne('/api/auth/login');
    expect(request.request.headers.has('X-T360-Account')).toBe(false);
    request.flush(null, { status: 401, statusText: 'Unauthorized' });
    await expect(login).rejects.toMatchObject({ status: 401 });
    expect(session.account()).toEqual(engineer);

    const external = firstValueFrom(client.get('https://external.example.test/api/v1/projects'));
    const call = http.expectOne('https://external.example.test/api/v1/projects');
    expect(call.request.headers.has('X-T360-Account')).toBe(false);
    call.flush(null, { status: 401, statusText: 'Unauthorized' });
    await expect(external).rejects.toMatchObject({ status: 401 });
    expect(session.account()).toEqual(engineer);
  });

  it('retries a protected mutation once with the refreshed CSRF token', async () => {
    session.setAccount(engineer);
    const mutation = firstValueFrom(client.post('/api/v1/sketches/solve', {}));
    const first = http.expectOne('/api/v1/sketches/solve');
    expect(first.request.headers.get('X-XSRF-TOKEN')).toBe('old-csrf-token');
    first.flush(
      { detail: { code: 'csrf_failed' } },
      { status: 403, statusText: 'Forbidden' },
    );
    xsrfToken = 'new-csrf-token';
    http.expectOne('/api/auth/config').flush(config);
    const retry = await vi.waitFor(() => http.expectOne('/api/v1/sketches/solve'), { interval: 1 });
    expect(retry.request.headers.get('X-XSRF-TOKEN')).toBe('new-csrf-token');
    expect(retry.request.headers.get('X-T360-Account')).toBe(engineer.id);
    retry.flush({ ok: true });
    await expect(mutation).resolves.toEqual({ ok: true });
    expect(session.accessDenied()).toBe('');
  });
});
