import { inject } from '@angular/core';
import { PRIMARY_OUTLET, Router } from '@angular/router';
import type { CanActivateChildFn, CanActivateFn, Navigation, UrlTree } from '@angular/router';
import { protectedPaths } from '../workspace-paths';
import { takeReturnDestination } from './return-destination';
import { AccountSession } from './session';

export function safeReturnUrl(router: Router, value: string | null | undefined): UrlTree | null {
  if (!value?.startsWith('/') || /[\\\u0000-\u001f\u007f]/u.test(value)) return null;
  if (value.split(/[?#]/, 1)[0].includes('//')) return null;

  const target = router.parseUrl(value);
  const primary = target.root.children[PRIMARY_OUTLET];
  if (!primary || Object.keys(target.root.children).length !== 1 || primary.hasChildren())
    return null;

  const segments = primary.segments.map((segment) => segment.path);
  if (segments.some((segment) => segment.includes('/') || segment.includes('\\'))) return null;
  return protectedPaths.includes(segments.join('/')) ? target : null;
}

const navigationChecks = new WeakMap<Navigation, Promise<void>>();

function checkForNavigation(router: Router, session: AccountSession) {
  const navigation = router.currentNavigation();
  if (!navigation) return session.ensureLoaded();

  const pending = navigationChecks.get(navigation);
  if (pending) return pending;
  const check = session.account()?.is_email_verified ? session.reload() : session.ensureLoaded();
  navigationChecks.set(navigation, check);
  return check;
}

export function accessRedirect(router: Router, session: AccountSession, url: string): UrlTree {
  const account = session.account();
  const destination = safeReturnUrl(router, url);
  const returnUrl = destination ? router.serializeUrl(destination) : undefined;
  if ((account && !account.is_email_verified) || session.verificationRequired()) {
    return router.createUrlTree(['/verify-email'], {
      queryParams: { status: 'required', returnUrl },
    });
  }
  if (session.sessionDenied()) {
    return router.createUrlTree(['/access-denied'], { queryParams: { returnUrl } });
  }
  return router.createUrlTree(['/login'], { queryParams: { returnUrl } });
}

export function hasVerifiedAccess(session: AccountSession): boolean {
  return (
    session.account()?.is_email_verified === true &&
    !session.unavailable() &&
    !session.sessionDenied() &&
    !session.verificationRequired()
  );
}

async function requireVerifiedWorkspace(url: string) {
  const session = inject(AccountSession);
  const router = inject(Router);
  await checkForNavigation(router, session);

  return hasVerifiedAccess(session) || accessRedirect(router, session, url);
}

export const AuthGuard: CanActivateFn = (_route, state) => requireVerifiedWorkspace(state.url);

export const WorkspaceChildGuard: CanActivateChildFn = (_child, state) =>
  requireVerifiedWorkspace(state.url);

export const GuestGuard: CanActivateFn = async (route) => {
  const session = inject(AccountSession);
  const router = inject(Router);
  await checkForNavigation(router, session);

  if (!hasVerifiedAccess(session)) return true;
  const returnUrl =
    route.queryParamMap.get('returnUrl') ??
    (route.queryParamMap.get('status') === 'provider-success' ? takeReturnDestination() : null);
  return safeReturnUrl(router, returnUrl) ?? router.parseUrl('/dashboard');
};
