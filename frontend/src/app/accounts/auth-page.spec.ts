import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { AuthPage } from './auth-page';
import { AccountSession } from './session';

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

    const form: HTMLFormElement = fixture.nativeElement.querySelector('form');
    form.dispatchEvent(new Event('submit', { cancelable: true, bubbles: true }));
    const initial = http.expectOne('/api/auth/verify-email');
    expect(initial.request.body).toEqual({ token });
    initial.flush(
      {
        detail: {
          code: 'verification_password_required',
          message: 'Enter your registration password.',
        },
      },
      { status: 400, statusText: 'Bad Request' },
    );
    await fixture.whenStable();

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
});
