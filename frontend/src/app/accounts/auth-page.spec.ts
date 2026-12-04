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

  it('asks for the original registration password only when verification requires it', async () => {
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
