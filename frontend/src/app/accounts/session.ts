import { HttpClient, HttpContext, HttpContextToken, HttpErrorResponse } from '@angular/common/http';
import { Injectable, computed, inject, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { WorkspaceStorage } from '../core/workspace-storage';
import { LoadingService } from '../loading/loading.service';

export type Provider = 'google' | 'microsoft';
export const providerName: Record<Provider, string> = { google: 'Google', microsoft: 'Microsoft' };

export interface Account {
  id: string;
  email: string;
  first_name: string;
  last_name: string;
  avatar_url: string | null;
  has_password: boolean;
  providers: Provider[];
  is_email_verified: boolean;
  created_at: string;
  updated_at: string;
  last_login_at: string | null;
}

export interface AccountConfig {
  enabled: boolean;
  principal_work_planes?: boolean;
  email_enabled: boolean;
  development_mail_inbox: string | null;
  providers: Provider[];
  terms_version: string | null;
  terms_url: string | null;
}

export interface BrowserSession {
  id: string;
  client_label: string;
  current: boolean;
  remembered: boolean;
  created_at: string;
  last_activity_at: string;
  expires_at: string;
}

const accountMarker = 't360-signed-in';
const accountTimeout = 20_000;
export const authFormScope = 'auth-form';
export const signOutScope = 'auth-sign-out';
export const PROTECTED_REQUEST = new HttpContextToken(() => false);

type SessionState =
  | 'unresolved'
  | 'checking'
  | 'signed-out'
  | 'verified'
  | 'verification-required'
  | 'forbidden'
  | 'unavailable';

interface SessionBinding {
  readonly accountId: string | null;
  readonly revision: number;
}

export function errorCode(error: unknown) {
  return error instanceof HttpErrorResponse ? error.error?.detail?.code : undefined;
}

export function errorMessage(error: unknown, fallback: string) {
  const message = error instanceof HttpErrorResponse ? error.error?.detail?.message : undefined;
  return typeof message === 'string' ? message : fallback;
}

@Injectable({ providedIn: 'root' })
export class AccountSession {
  private readonly http = inject(HttpClient);
  private readonly storage = inject(WorkspaceStorage);
  private readonly loading = inject(LoadingService);
  private readonly accountFormPending = this.loading.pending(authFormScope);
  private readonly user = signal<Account | null>(null);
  private readonly state = signal<SessionState>('unresolved');
  private readonly denied = signal('');
  readonly account = this.user.asReadonly();
  readonly config = signal<AccountConfig | null>(null);
  readonly checking = computed(() => this.state() === 'checking');
  readonly unavailable = computed(() => this.state() === 'unavailable');
  readonly verificationRequired = computed(() => this.state() === 'verification-required');
  readonly sessionDenied = computed(() => this.state() === 'forbidden');
  readonly accessDenied = this.denied.asReadonly();
  private configRefresh?: Promise<AccountConfig>;
  private refresh?: Promise<void>;
  private revision = 0;

  hasSessionMarker() {
    try {
      return localStorage.getItem(accountMarker) === 'true';
    } catch {
      return false;
    }
  }

  loadConfig() {
    return (this.configRefresh ??= firstValueFrom(this.http.get<AccountConfig>('/api/auth/config', { timeout: accountTimeout }))
      .then((config) => {
        this.config.set(config);
        return config;
      })
      .finally(() => {
        this.configRefresh = undefined;
      }));
  }

  ensureLoaded() {
    if (this.refresh) return this.refresh;
    return this.state() === 'unresolved' ? this.reload() : Promise.resolve();
  }

  checkForAccountPage(retry = false) {
    const check = retry ? this.reload() : this.ensureLoaded();
    if (!this.checking() || this.accountFormPending()) return check;
    const operation = this.loading.start({
      scope: authFormScope,
      type: 'session',
      message: 'Checking your session…',
      variant: 'inline',
    });
    return check.then(
      () => {
        if (this.unavailable()) operation.fail('The account service is unavailable.');
        else operation.succeed();
      },
      (error) => {
        operation.fail(error);
        throw error;
      },
    );
  }

  reload() {
    if (this.refresh) return this.refresh;
    const revision = this.revision;
    this.state.set('checking');
    this.refresh = this.checkSession(revision).finally(() => {
      this.refresh = undefined;
    });
    return this.refresh;
  }

  private async checkSession(revision: number) {
    try {
      const config = await this.loadConfig();
      if (this.revision !== revision) return;
      if (!config.enabled) {
        this.updateAccount(null);
        this.state.set('unavailable');
        return;
      }
      const user = await firstValueFrom(this.http.get<Account>('/api/auth/me', { timeout: accountTimeout }));
      if (this.revision === revision) this.updateAccount(user);
    } catch (error) {
      if (this.revision !== revision) return;
      if (error instanceof HttpErrorResponse && error.status === 401) {
        this.setAccount(null);
      } else if (error instanceof HttpErrorResponse && error.status === 403) {
        if (errorCode(error) === 'verification_required') this.requireVerification();
        else {
          this.state.set('forbidden');
          this.showDenial(error);
        }
      } else {
        this.state.set('unavailable');
      }
    }
  }

  setAccount(user: Account | null) {
    this.revision += 1;
    this.updateAccount(user);
  }

  private updateAccount(user: Account | null) {
    const verified = user?.is_email_verified === true ? user : null;
    if (verified?.id !== this.user()?.id) this.revision += 1;
    this.storage.useAccount(verified?.id ?? null);
    this.user.set(verified);
    this.clearAccessDenied();
    this.state.set(verified ? 'verified' : user ? 'verification-required' : 'signed-out');
    try {
      if (verified) localStorage.setItem(accountMarker, 'true');
      else localStorage.removeItem(accountMarker);
    } catch {
      // The same-origin browser session still works when storage is disabled.
    }
  }

  requestBinding(): SessionBinding {
    return { accountId: this.user()?.id ?? null, revision: this.revision };
  }

  matchesBinding(binding: SessionBinding) {
    return this.revision === binding.revision;
  }

  protectedRequestFailed(binding: SessionBinding, error: HttpErrorResponse) {
    if (!this.matchesBinding(binding)) return;
    if (error.status === 401) this.setAccount(null);
    if (error.status === 403) {
      if (errorCode(error) === 'verification_required') this.requireVerification();
      else this.showDenial(error);
    }
  }

  clearAccessDenied() {
    this.denied.set('');
  }

  private showDenial(error: HttpErrorResponse) {
    this.denied.set(errorMessage(error, 'You do not have permission to perform this action.'));
  }

  private requireVerification() {
    this.setAccount(null);
    this.state.set('verification-required');
  }

  request<T>(method: string, path: string, body?: unknown, protectedRequest = false): Promise<T> {
    const context = protectedRequest ? new HttpContext().set(PROTECTED_REQUEST, true) : undefined;
    const timeout = path.startsWith('/api/auth/') || path.startsWith('/api/users/')
      ? accountTimeout
      : undefined;
    return firstValueFrom(this.http.request<T>(method, path, { body, context, timeout }));
  }

  async signIn(email: string, password: string, remember_me: boolean) {
    const user = await this.request<Account>('POST', '/api/auth/login', {
      email,
      password,
      remember_me,
    });
    this.setAccount(user);
  }

  signOut(all = false) {
    const binding = this.requestBinding();
    return this.loading.run(
      {
        scope: signOutScope,
        type: all ? 'all' : 'current',
        message: all ? 'Signing out all devices…' : 'Signing out…',
        variant: 'inline',
      },
      async () => {
        try {
          await this.request('POST', all ? '/api/auth/logout-all' : '/api/auth/logout', undefined, true);
        } catch (error) {
          if (!(error instanceof HttpErrorResponse && error.status === 401)) throw error;
        }
        if (this.matchesBinding(binding)) this.setAccount(null);
      },
    );
  }

  async external(
    provider: Provider,
    action: 'sign_in' | 'link',
    remember_me = false,
    accept_terms = false,
  ) {
    const { authorization_url } = await this.request<{ authorization_url: string }>(
      'POST',
      `/api/auth/oauth/${provider}/start`,
      { action, remember_me, accept_terms },
      action === 'link',
    );
    location.assign(authorization_url);
  }
}

export function accountSessionMarker(key: string | null) {
  return key === accountMarker || key === null;
}
