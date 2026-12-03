import { Component, HostListener, computed, effect, inject } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { Meta } from '@angular/platform-browser';
import { NavigationEnd, Router, RouterOutlet } from '@angular/router';
import { filter, map } from 'rxjs';
import { accessRedirect, hasVerifiedAccess } from './accounts/guards';
import { AccountSession, accountSessionMarker } from './accounts/session';
import { UiPreferences } from './ui/preferences';

@Component({
  selector: 'app-root',
  imports: [RouterOutlet],
  template: `
    @if (showSessionStatus()) {
      <p class="session-status" role="status">Checking your session…</p>
    }
    <router-outlet />
  `,
  styles: `.session-status { margin: 0; padding: 1rem; color: var(--text-secondary); }`,
})
export class App {
  readonly session = inject(AccountSession);
  private readonly router = inject(Router);
  private readonly meta = inject(Meta);
  readonly showSessionStatus = computed(() => {
    if (!this.session.checking()) return false;
    const navigation = this.router.currentNavigation();
    const url = navigation?.finalUrl ?? navigation?.initialUrl ?? this.router.parseUrl(this.router.url);
    return url.root.hasChildren();
  });
  private readonly activeWorkspace = toSignal(
    this.router.events.pipe(
      filter((event): event is NavigationEnd => event instanceof NavigationEnd),
      map((event) => {
        let route = this.router.routerState.snapshot.root;
        while (route.firstChild) route = route.firstChild;
        this.meta.updateTag({ name: 'robots', content: route.data['publicLanding'] ? 'index, follow' : 'noindex, nofollow' });
        return route.data['protectedWorkspace'] ? event.urlAfterRedirects : null;
      }),
    ),
    { initialValue: null },
  );

  constructor() {
    inject(UiPreferences);
    effect(() => {
      const workspace = this.activeWorkspace();
      if (!workspace || this.router.currentNavigation() || this.session.checking()
          || hasVerifiedAccess(this.session)) return;
      void this.router.navigateByUrl(accessRedirect(this.router, this.session, workspace), {
        replaceUrl: true,
      });
    });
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
