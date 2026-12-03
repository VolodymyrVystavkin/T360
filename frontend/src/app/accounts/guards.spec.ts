import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { vi } from 'vitest';
import { AuthGuard, GuestGuard, safeReturnUrl, WorkspaceChildGuard } from './guards';
import { rememberReturnDestination } from './return-destination';
import { Account, AccountSession } from './session';

@Component({ template: '<h1>Private workspace</h1>' })
class PrivatePage {}

@Component({ template: '<h1>Sign in or register</h1>' })
class GuestPage {}

@Component({ template: '<h1>Verify email</h1>' })
class VerifyPage {}

@Component({ template: '<h1>Access denied</h1>' })
class DeniedPage {}

const account: Account = {
  id: 'account',
  email: 'engineer@example.com',
  first_name: 'Avery',
  last_name: 'Engineer',
  avatar_url: null,
  has_password: true,
  providers: [],
  is_email_verified: true,
  created_at: '',
  updated_at: '',
  last_login_at: null,
};

function sessionStub() {
  return {
    account: signal<Account | null>(null),
    unavailable: signal(false),
    sessionDenied: signal(false),
    accessDenied: signal(''),
    verificationRequired: signal(false),
    ensureLoaded: vi.fn<() => Promise<void>>().mockResolvedValue(undefined),
    reload: vi.fn<() => Promise<void>>().mockResolvedValue(undefined),
  };
}

describe('Workspace navigation guards', () => {
  let session: ReturnType<typeof sessionStub>;

  beforeEach(() => {
    session = sessionStub();
    TestBed.configureTestingModule({
      providers: [
        { provide: AccountSession, useValue: session },
        provideRouter([
          { path: 'login', component: GuestPage, canActivate: [GuestGuard] },
          { path: 'register', component: GuestPage, canActivate: [GuestGuard] },
          { path: 'verify-email', component: VerifyPage },
          { path: 'access-denied', component: DeniedPage },
          {
            path: '',
            canActivate: [AuthGuard],
            canActivateChild: [WorkspaceChildGuard],
            children: [
              { path: 'dashboard', component: PrivatePage },
              { path: 'projects', component: PrivatePage },
              { path: 'settings/account', component: PrivatePage },
            ],
          },
        ]),
      ],
    });
  });

  afterEach(() => rememberReturnDestination(null));

  it('waits for session restoration before creating the protected route', async () => {
    let finishCheck!: () => void;
    let startCheck!: () => void;
    const checkStarted = new Promise<void>((resolve) => (startCheck = resolve));
    session.ensureLoaded.mockImplementationOnce(() => {
      startCheck();
      return new Promise<void>((resolve) => (finishCheck = resolve));
    });

    const harness = await RouterTestingHarness.create();
    const next = harness.navigateByUrl('/dashboard', PrivatePage);
    await checkStarted;
    expect(harness.routeNativeElement).toBeNull();

    session.account.set(account);
    finishCheck();
    await next;
    expect(harness.routeNativeElement?.textContent).toContain('Private workspace');
    expect(session.ensureLoaded).toHaveBeenCalledOnce();
    expect(session.reload).not.toHaveBeenCalled();
  });

  it('sends a guest to login with the complete internal destination', async () => {
    const requested = '/settings/account?panel=sessions#active';
    const harness = await RouterTestingHarness.create(requested);
    const router = TestBed.inject(Router);
    const redirect = router.parseUrl(router.url);

    expect(harness.routeNativeElement?.textContent).toContain('Sign in or register');
    expect(router.url.startsWith('/login?')).toBe(true);
    expect(redirect.queryParamMap.get('returnUrl')).toBe(requested);
  });

  it('checks an existing session again before activating another workspace child', async () => {
    session.account.set(account);
    const harness = await RouterTestingHarness.create('/dashboard');
    expect(session.reload).toHaveBeenCalledOnce();
    session.reload.mockImplementationOnce(async () => session.account.set(null));

    await harness.navigateByUrl('/projects', GuestPage);
    const router = TestBed.inject(Router);
    expect(router.url.startsWith('/login?')).toBe(true);
    expect(router.parseUrl(router.url).queryParamMap.get('returnUrl')).toBe('/projects');
    expect(session.reload).toHaveBeenCalledTimes(2);
  });

  it('keeps an unverified session out of the workspace', async () => {
    session.verificationRequired.set(true);
    const harness = await RouterTestingHarness.create('/projects');
    const router = TestBed.inject(Router);
    const redirect = router.parseUrl(router.url);
    expect(harness.routeNativeElement?.textContent).toContain('Verify email');
    expect(router.url.startsWith('/verify-email?')).toBe(true);
    expect(redirect.queryParams).toEqual({ status: 'required', returnUrl: '/projects' });
  });

  it('renders access denied for an authoritative 403 and preserves a session for resource 403', async () => {
    session.account.set(account);
    session.accessDenied.set('A different project is unavailable.');
    const harness = await RouterTestingHarness.create('/dashboard');
    expect(harness.routeNativeElement?.textContent).toContain('Private workspace');

    session.sessionDenied.set(true);
    await harness.navigateByUrl('/projects', DeniedPage);
    expect(TestBed.inject(Router).url.startsWith('/access-denied?')).toBe(true);
    expect(session.account()).toEqual(account);
  });

  it('redirects signed-in users from guest-only routes to their safe destination', async () => {
    session.account.set(account);
    const router = TestBed.inject(Router);
    const requested = '/settings/account?panel=sessions';
    const harness = await RouterTestingHarness.create(
      `/login?returnUrl=${encodeURIComponent(requested)}`,
    );
    expect(router.url).toBe(requested);
    expect(harness.routeNativeElement?.textContent).toContain('Private workspace');

    await harness.navigateByUrl('/register?returnUrl=%2F%2Fevil.example', PrivatePage);
    expect(router.url).toBe('/dashboard');
  });

  it('restores the destination once after provider sign-in', async () => {
    session.account.set(account);
    rememberReturnDestination('/projects?view=recent');
    const harness = await RouterTestingHarness.create('/login?status=provider-success');
    const router = TestBed.inject(Router);
    expect(router.url).toBe('/projects?view=recent');

    await harness.navigateByUrl('/login?status=provider-success', PrivatePage);
    expect(router.url).toBe('/dashboard');
  });

  it('declines external, unrecognized and auxiliary return URLs', () => {
    const router = TestBed.inject(Router);
    for (const value of [
      'https://evil.example/dashboard',
      '//evil.example/dashboard',
      '/\\evil.example/dashboard',
      '/dashboard//projects',
      '/%2fdashboard',
      '/settings%2faccount',
      '/dashboard(aux:login)',
      '/api/auth/logout',
      '/login?returnUrl=%2Fdashboard',
    ]) {
      expect(safeReturnUrl(router, value)).toBeNull();
    }

    const target = safeReturnUrl(router, '/settings/account?view=sessions#active');
    expect(target && router.serializeUrl(target)).toBe('/settings/account?view=sessions#active');
  });
});
