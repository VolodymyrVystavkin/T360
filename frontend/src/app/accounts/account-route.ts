import { Location } from '@angular/common';
import { Component, computed, inject } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { BrandLogo } from '../ui/brand-logo';
import { AuthPage } from './auth-page';
import { AuthMode } from './auth-routes';
import { safeReturnUrl } from './guards';
import { rememberReturnDestination } from './return-destination';
import { AccountSession } from './session';

@Component({
  selector: 'account-route',
  imports: [AuthPage],
  template: `
    <account-auth [mode]="mode" [token]="token()" [status]="status()" [returnUrl]="returnUrl()"
      (signedIn)="afterSignIn()" (usedLink)="clearUsedLink($event)" />
  `,
})
export class AccountRoute {
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly location = inject(Location);
  private readonly params = toSignal(this.route.queryParamMap, { requireSync: true });
  private readonly fragment = toSignal(this.route.fragment, { requireSync: true });
  readonly mode = this.route.snapshot.data['mode'] as AuthMode;
  readonly status = computed(() => this.params().get('status') ?? '');
  readonly returnUrl = computed(() => {
    const target = safeReturnUrl(this.router, this.params().get('returnUrl'));
    return target ? this.router.serializeUrl(target) : '';
  });
  readonly token = computed(() => this.mode === 'verify-email' || this.mode === 'reset-password'
    ? new URLSearchParams(this.fragment() ?? '').get('token') ?? ''
    : '');

  constructor() {
    void inject(AccountSession).checkForAccountPage();
  }

  afterSignIn() {
    rememberReturnDestination(null);
    const target = safeReturnUrl(this.router, this.returnUrl()) ?? '/dashboard';
    void this.router.navigateByUrl(target, { replaceUrl: true });
  }

  clearUsedLink(token: string) {
    if (!token || token !== this.token()) return;
    const url = this.router.parseUrl(this.router.url);
    url.fragment = null;
    // Keep the success message on the mounted page while discarding the single-use URL.
    this.location.replaceState(this.router.serializeUrl(url), '', history.state);
  }
}

@Component({
  selector: 'account-access-denied',
  imports: [BrandLogo, RouterLink],
  styleUrl: './account.scss',
  template: `
    <main class="auth-shell">
      <section class="account-card auth-card" aria-labelledby="access-title">
        <t360-brand-logo class="account-brand" variant="full" />
        <h1 id="access-title">Access denied</h1>
        <p>Your session does not have permission to open this workspace.</p>
        <div class="account-actions">
          <a class="ui-button primary" [routerLink]="returnUrl">Try again</a>
          <a class="ui-button" routerLink="/login">Sign in</a>
        </div>
      </section>
    </main>
  `,
})
export class AccessDenied {
  private readonly router = inject(Router);
  readonly returnUrl = safeReturnUrl(this.router, inject(ActivatedRoute).snapshot.queryParamMap.get('returnUrl'))
    ?? '/dashboard';
}
