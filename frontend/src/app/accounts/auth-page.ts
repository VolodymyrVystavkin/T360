import { Component, computed, effect, inject, input, output, signal } from '@angular/core';
import { FormsModule, NgForm } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { AuthMode, authTitles } from './auth-routes';
import { rememberReturnDestination } from './return-destination';
import { AccountSession, Provider, errorCode, errorMessage, providerName } from './session';

@Component({
  selector: 'account-auth',
  imports: [FormsModule, RouterLink],
  templateUrl: './auth-page.html',
  styleUrl: './account.scss',
})
export class AuthPage {
  readonly session = inject(AccountSession);
  readonly mode = input.required<AuthMode>();
  readonly token = input('');
  readonly status = input('');
  readonly returnUrl = input('');
  readonly returnParams = computed(() => this.returnUrl() ? { returnUrl: this.returnUrl() } : null);
  readonly signedIn = output<void>();
  readonly usedLink = output<string>();
  readonly title = computed(() => authTitles[this.mode()]);
  readonly login = computed(() => this.mode() === 'login');
  readonly signup = computed(() => this.mode() === 'register');
  readonly reset = computed(() => this.mode() === 'reset-password');
  readonly verify = computed(() => this.mode() === 'verify-email');
  readonly emailEnabled = computed(() => this.session.config()?.email_enabled === true);
  readonly emailActionUnavailable = computed(
    () =>
      !this.emailEnabled() &&
      (this.signup() ||
        this.mode() === 'forgot-password' ||
        (!this.token() && (this.verify() || this.reset()))),
  );
  readonly showProviders = computed(
    () => (this.login() || this.signup()) && !!this.session.config()?.providers.length,
  );
  readonly providerName = providerName;
  readonly busy = signal(false);
  readonly error = signal('');
  readonly notice = signal('');
  readonly done = signal(false);
  readonly show = signal(false);
  readonly showConfirm = signal(false);
  readonly resend = signal(false);
  readonly verificationNeedsPassword = signal(false);
  readonly mailRequested = signal(false);
  readonly developmentInbox = computed(() =>
    this.mailRequested() || this.resend() || (this.verify() && this.status() === 'sent')
      ? this.session.config()?.development_mail_inbox
      : null,
  );
  email = '';
  firstName = '';
  lastName = '';
  password = '';
  confirmation = '';
  remember = false;
  accepted = false;

  constructor() {
    effect(() => {
      this.token();
      const mode = this.mode(),
        status = this.status();
      this.error.set(
        status === 'provider-error'
          ? 'Provider sign-in could not be completed. If you already have an account, sign in and link the provider in Account settings.'
          : '',
      );
      this.notice.set(
        mode === 'verify-email' && status === 'required'
          ? 'Verify your email to open your workspace.'
          : mode === 'verify-email' && status === 'sent'
            ? 'Check your email for a verification link.'
            : '',
      );
      this.done.set(false);
      this.resend.set(false);
      this.verificationNeedsPassword.set(false);
      this.mailRequested.set(false);
      this.show.set(false);
      this.showConfirm.set(false);
      this.password = this.confirmation = '';
    });
  }

  async submit(form: NgForm) {
    if (this.busy() || form.invalid) return;
    this.error.set('');
    this.notice.set('');
    this.resend.set(false);
    if ((this.signup() || this.reset()) && this.password !== this.confirmation) {
      this.error.set('Enter the same password in both fields.');
      return;
    }
    const mode = this.mode();
    const token = this.token();
    const credentials = { password: this.password, confirm_password: this.confirmation };
    const email = this.email.trim();
    this.busy.set(true);
    try {
      if (mode === 'login') {
        await this.session.signIn(email, this.password, this.remember);
        this.signedIn.emit();
      } else if (mode === 'register') {
        const result = await this.session.request<{ message: string }>(
          'POST',
          '/api/auth/register',
          {
            ...credentials,
            email,
            first_name: this.firstName,
            last_name: this.lastName,
            accept_terms: this.accepted,
          },
        );
        this.notice.set(result.message);
        this.mailRequested.set(true);
        this.done.set(true);
      } else if (mode === 'reset-password' || (mode === 'verify-email' && token)) {
        await this.session.request(
          'POST',
          `/api/auth/${mode}`,
          this.reset()
            ? { ...credentials, token }
            : this.verificationNeedsPassword()
              ? { token, password: this.password }
              : { token },
        );
        this.usedLink.emit(token);
        this.notice.set(
          this.reset()
            ? 'Your password has been reset. Sign in with your new password.'
            : 'Email verified. You can now sign in.',
        );
        this.done.set(true);
      } else {
        await this.emailLink(mode === 'verify-email' ? 'resend-verification' : 'forgot-password');
      }
    } catch (error) {
      this.error.set(errorMessage(error, 'Could not complete the request. Please try again.'));
      const code = errorCode(error);
      this.resend.set(code === 'verification_required');
      if (
        mode === 'verify-email' &&
        this.token() === token &&
        (code === 'verification_password_required' || code === 'verification_password_incorrect')
      ) {
        this.verificationNeedsPassword.set(true);
      }
    } finally {
      this.password = this.confirmation = '';
      this.busy.set(false);
    }
  }

  async resendEmail() {
    if (this.busy()) return;
    this.busy.set(true);
    try {
      this.error.set('');
      await this.emailLink('resend-verification');
      this.resend.set(false);
    } catch (error) {
      this.error.set(errorMessage(error, 'Could not request an email. Please try again.'));
    } finally {
      this.busy.set(false);
    }
  }

  private async emailLink(route: 'resend-verification' | 'forgot-password') {
    const result = await this.session.request<{ message: string }>('POST', `/api/auth/${route}`, {
      email: this.email.trim(),
    });
    this.notice.set(result.message);
    this.mailRequested.set(true);
  }

  async external(provider: Provider) {
    if (this.busy()) return;
    this.error.set('');
    if (this.session.config()?.terms_version && !this.accepted) {
      this.error.set('Accept the terms before continuing.');
      return;
    }
    this.busy.set(true);
    try {
      rememberReturnDestination(this.returnUrl() || null);
      await this.session.external(provider, 'sign_in', this.remember, this.accepted);
    } catch (error) {
      rememberReturnDestination(null);
      this.error.set(errorMessage(error, 'Could not open this sign-in provider.'));
      this.busy.set(false);
    }
  }
}
