import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { LoadingService } from '../loading/loading.service';
import { AuthPage } from './auth-page';
import { AccountSession, authFormScope } from './session';

describe('Email verification', () => {
  beforeEach(() => {
    TestBed.configureTestingModule({
      imports: [AuthPage],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([])],
    });
    TestBed.inject(AccountSession).config.set({
      enabled: true,
      email_enabled: true,
      development_mail_inbox: 'http://localhost:8025',
      providers: [],
      terms_version: null,
      terms_url: null,
    });
  });

  afterEach(() => TestBed.inject(HttpTestingController).verify());

  it('verifies an existing link during an email outage and still requires the registration password when challenged', async () => {
    TestBed.inject(AccountSession).config.update((config) => ({ ...config!, email_enabled: false }));
    const fixture = TestBed.createComponent(AuthPage);
    const http = TestBed.inject(HttpTestingController);
    const token = 'test-verification-token';
    const password = 'synthetic-registration-password';
    fixture.componentRef.setInput('mode', 'verify-email');
    fixture.componentRef.setInput('token', token);
    let completedToken: string | undefined;
    fixture.componentInstance.usedLink.subscribe((used) => {
      completedToken = used;
    });
    await fixture.whenStable();

    expect(fixture.nativeElement.querySelector('t360-brand-logo .logo-mark')?.textContent).toBe('T');
    const form: HTMLFormElement = fixture.nativeElement.querySelector('form');
    form.dispatchEvent(new Event('submit', { cancelable: true, bubbles: true }));
    form.dispatchEvent(new Event('submit', { cancelable: true, bubbles: true }));
    const initial = http.expectOne('/api/auth/verify-email');
    expect(initial.request.body).toEqual({ token });
    const loading = TestBed.inject(LoadingService);
    expect(loading.pending(authFormScope)()).toBe(true);
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(form.getAttribute('aria-busy')).toBe('true');
      expect(form.querySelector('t360-inline-loader')).not.toBeNull();
      expect(fixture.nativeElement.querySelector('.account-status').textContent).toContain(
        'Verifying your email',
      );
    });
    initial.flush(
      {
        detail: {
          code: 'verification_password_required',
          message: 'Enter your registration password.',
        },
      },
      { status: 400, statusText: 'Bad Request' },
    );
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(loading.pending(authFormScope)()).toBe(false);
      expect(form.querySelector('t360-inline-loader')).toBeNull();
    });

    const input: HTMLInputElement = fixture.nativeElement.querySelector('#auth-password');
    expect(input.getAttribute('autocomplete')).toBe('current-password');
    input.value = password;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    form.dispatchEvent(new Event('submit', { cancelable: true, bubbles: true }));
    const retry = http.expectOne('/api/auth/verify-email');
    expect(retry.request.body).toEqual({ token, password });
    retry.flush(null, { status: 204, statusText: 'No Content' });
    await fixture.whenStable();

    expect(completedToken).toBe(token);
    expect(fixture.nativeElement.textContent).toContain('Email verified.');
  });

  it.each([
    ['register', 'Registration requires a verification email.'],
    ['forgot-password', 'Password recovery email is currently unavailable.'],
    ['verify-email', 'Verification email is currently unavailable.'],
  ] as const)('shows the configured email restriction on the %s page', async (mode, message) => {
    const session = TestBed.inject(AccountSession);
    session.config.update((config) => ({ ...config!, email_enabled: false, development_mail_inbox: null }));
    const fixture = TestBed.createComponent(AuthPage);
    fixture.componentRef.setInput('mode', mode);
    await fixture.whenStable();

    const element: HTMLElement = fixture.nativeElement;
    expect(element.textContent).toContain(message);
    expect(element.querySelector('form')).toBeNull();
    expect(element.querySelector('a[href="/login"]')).not.toBeNull();
    expect(element.querySelector('a[href="http://localhost:8025"]')).toBeNull();
  });

  it('enables recovery once configuration is available and reports the generic email acknowledgment', async () => {
    const session = TestBed.inject(AccountSession);
    const configuration = session.config()!;
    session.config.set({ ...configuration, email_enabled: false, development_mail_inbox: null });
    const fixture = TestBed.createComponent(AuthPage);
    const http = TestBed.inject(HttpTestingController);
    fixture.componentRef.setInput('mode', 'forgot-password');
    await fixture.whenStable();

    const element: HTMLElement = fixture.nativeElement;
    element.querySelector<HTMLButtonElement>('button')!.click();
    http.expectOne('/api/auth/config').flush(configuration);
    const account = await vi.waitFor(() => http.expectOne('/api/auth/me'));
    account.flush(null, { status: 401, statusText: 'Unauthorized' });
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(element.querySelector('#auth-email')).not.toBeNull();
    });
    await fixture.whenStable();

    const email = 'engineer@example.com';
    const field = element.querySelector<HTMLInputElement>('#auth-email')!;
    field.value = email;
    field.dispatchEvent(new Event('input', { bubbles: true }));
    element.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    const request = http.expectOne({ method: 'POST', url: '/api/auth/forgot-password' });
    expect(request.request.body).toEqual({ email });
    const message = 'If the request is eligible, T360 will send an email with next steps.';
    request.flush({ message });
    await fixture.whenStable();
    expect(element.querySelector('.account-status')?.textContent).toContain(message);
  });

  it('tracks the chosen sign-in provider and releases the form after a provider failure', async () => {
    const session = TestBed.inject(AccountSession);
    session.config.update((config) => ({ ...config!, providers: ['google', 'microsoft'] }));
    const fixture = TestBed.createComponent(AuthPage);
    const http = TestBed.inject(HttpTestingController);
    fixture.componentRef.setInput('mode', 'login');
    await fixture.whenStable();

    const element: HTMLElement = fixture.nativeElement;
    const providers = element.querySelectorAll<HTMLButtonElement>('.provider-list button');
    providers[0].click();
    providers[1].click();
    const request = http.expectOne('/api/auth/oauth/google/start');
    http.expectNone('/api/auth/oauth/microsoft/start');
    expect(TestBed.inject(LoadingService).active(authFormScope)()?.message).toBe('Opening Google sign-in…');
    request.flush(null, { status: 503, statusText: 'Service Unavailable' });
    await fixture.whenStable();

    expect(providers[0].disabled).toBe(false);
    expect(element.querySelector('[role="alert"]')?.textContent).toContain(
      'Could not open this sign-in provider.',
    );
  });
});
