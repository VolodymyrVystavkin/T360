import { DOCUMENT } from '@angular/common';
import { Component, HostListener, afterNextRender, effect, inject, signal } from '@angular/core';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { Meta } from '@angular/platform-browser';
import {
  GuardsCheckEnd,
  NavigationCancel,
  NavigationCancellationCode,
  NavigationEnd,
  NavigationError,
  NavigationSkipped,
  NavigationStart,
  Router,
  RouterOutlet,
} from '@angular/router';
import { filter, map } from 'rxjs';
import { accessRedirect, hasVerifiedAccess, safeReturnUrl } from './accounts/guards';
import { AccountSession, accountSessionMarker } from './accounts/session';
import { GlobalLoader } from './loading/global-loader';
import { GLOBAL_LOADING_SCOPE, LoadingHandle, LoadingService } from './loading/loading.service';
import { BrandLogo } from './ui/brand-logo';
import { UiPreferences } from './ui/preferences';

@Component({
  selector: 'app-root',
  imports: [RouterOutlet, GlobalLoader, BrandLogo],
  template: `
    <t360-global-loader [operation]="globalLoading()" />
    @if (navigationFailed()) {
      <div class="navigation-error" role="alert">
        <t360-brand-logo [size]="24" variant="mark" aria-hidden="true" />
        <span>T360 could not finish opening this page.</span>
        @if (session.account()) {
          <span>Retry reloads the page and clears unsaved work in this tab.</span>
        }
        <button class="ui-button" type="button" (click)="retryNavigation()">Try again</button>
      </div>
    }
    <div
      class="route-content"
      [attr.inert]="globalLoading()?.blocking ? '' : null"
      [attr.aria-busy]="globalLoading()?.blocking ? 'true' : null"
    >
      <router-outlet />
    </div>
  `,
  styles: `
    .route-content {
      display: contents;
    }
    .navigation-error {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 12px;
      padding: 1rem;
      background: var(--error-bg);
      color: var(--error-text);
    }
  `,
})
export class App {
  readonly session = inject(AccountSession);
  private readonly router = inject(Router);
  private readonly document = inject(DOCUMENT);
  private readonly meta = inject(Meta);
  private readonly loading = inject(LoadingService);
  readonly globalLoading = this.loading.visible(GLOBAL_LOADING_SCOPE);
  readonly navigationFailed = signal<string | null>(null);
  private startup?: LoadingHandle;
  private enteringWorkspace?: { id: number; operation: LoadingHandle };
  private readonly activeWorkspace = toSignal(
    this.router.events.pipe(
      filter((event): event is NavigationEnd => event instanceof NavigationEnd),
      map((event) => {
        let route = this.router.routerState.snapshot.root;
        while (route.firstChild) route = route.firstChild;
        this.meta.updateTag({
          name: 'robots',
          content: route.data['publicLanding'] ? 'index, follow' : 'noindex, nofollow',
        });
        return route.data['protectedWorkspace'] ? event.urlAfterRedirects : null;
      }),
    ),
    { initialValue: null },
  );

  constructor() {
    inject(UiPreferences);
    if (this.document.getElementById('t360-bootstrap')) {
      this.startup = this.beginGlobal('startup', 'Starting T360…');
      afterNextRender(() => {
        this.updateLoadingVisibility();
        this.document.defaultView?.dispatchEvent(new Event('t360:bootstrap-ready'));
      });
    }

    this.router.events.pipe(takeUntilDestroyed()).subscribe((event) => {
      if (event instanceof NavigationStart) {
        const isWorkspace = safeReturnUrl(this.router, event.url) !== null;
        this.navigationFailed.set(null);
        this.startup?.update({ message: isWorkspace ? 'Checking your session…' : 'Opening T360…' });
        if (isWorkspace && !this.startup && !this.activeWorkspace()) {
          this.enteringWorkspace = {
            id: event.id,
            operation: this.beginGlobal('workspace', 'Checking your session…'),
          };
        }
      } else if (event instanceof GuardsCheckEnd && event.shouldActivate) {
        const isWorkspace = safeReturnUrl(this.router, event.urlAfterRedirects) !== null;
        const operation = this.startup ?? this.workspaceNavigation(event.id);
        if (isWorkspace) operation?.update({ message: 'Opening your workspace…' });
      } else if (
        event instanceof NavigationEnd ||
        event instanceof NavigationCancel ||
        event instanceof NavigationError ||
        event instanceof NavigationSkipped
      ) {
        if (event instanceof NavigationError) this.navigationFailed.set(event.url);
        const operation = this.workspaceNavigation(event.id);
        this.finishNavigationLoading(operation, event);
        if (operation) this.enteringWorkspace = undefined;
        if (
          this.startup &&
          !(
            event instanceof NavigationCancel &&
            (event.code === NavigationCancellationCode.Redirect ||
              event.code === NavigationCancellationCode.SupersededByNewNavigation)
          )
        ) {
          this.finishNavigationLoading(this.startup, event);
          this.startup = undefined;
        }
      }
    });

    effect(() => {
      const workspace = this.activeWorkspace();
      if (
        !workspace ||
        this.router.currentNavigation() ||
        this.session.checking() ||
        hasVerifiedAccess(this.session)
      )
        return;
      void this.router.navigateByUrl(accessRedirect(this.router, this.session, workspace), {
        replaceUrl: true,
      });
    });
  }

  private beginGlobal(type: 'startup' | 'workspace', message: string) {
    return this.loading.start({
      scope: GLOBAL_LOADING_SCOPE,
      type,
      message,
      variant: 'assembly',
      blocking: true,
      visibleAfter: type === 'startup' ? 0 : undefined,
    });
  }

  private workspaceNavigation(id: number) {
    return id === this.enteringWorkspace?.id ? this.enteringWorkspace.operation : undefined;
  }

  private finishNavigationLoading(
    operation: LoadingHandle | undefined,
    event: NavigationEnd | NavigationCancel | NavigationError | NavigationSkipped,
  ) {
    if (!operation) return;
    if (event instanceof NavigationError) {
      operation.fail(event.error);
    } else if (event instanceof NavigationCancel) {
      operation.cancel();
    } else {
      operation.succeed();
    }
  }

  retryNavigation() {
    const url = this.navigationFailed();
    if (!url) return;
    const target = new URL(url, this.document.location.href);
    if (target.origin === this.document.location.origin) {
      this.document.location.assign(target.href);
    }
  }

  @HostListener('document:visibilitychange') updateLoadingVisibility() {
    const root = this.document.documentElement;
    if (this.document.hidden) root.dataset['loadingPaused'] = 'true';
    else delete root.dataset['loadingPaused'];
  }

  @HostListener('window:storage', ['$event']) onSharedSessionChange(event: StorageEvent) {
    if (!accountSessionMarker(event.key)) return;
    if (event.newValue === null && this.session.account()) this.session.setAccount(null);
    void this.session.reload();
  }

  @HostListener('window:pageshow', ['$event']) onRestore(event: PageTransitionEvent) {
    if (event.persisted) this.refreshActiveSession();
  }

  @HostListener('window:focus') refreshActiveSession() {
    if (this.session.account() || this.session.hasSessionMarker()) void this.session.reload();
  }
}
