import { Routes } from '@angular/router';
import { AuthGuard, GuestGuard, WorkspaceChildGuard } from './accounts/guards';
import { AuthMode, authTitles } from './accounts/auth-routes';
import { matchWorkspace } from './workspace-paths';

export const appRoutes: Routes = [
  {
    path: '',
    pathMatch: 'full',
    title: 'T360 | Browser CAD & Tolerance Analysis',
    data: { publicLanding: true },
    loadComponent: () => import('./landing/landing').then((page) => page.LandingPage),
  },
  ...(Object.keys(authTitles) as AuthMode[]).map((mode) => ({
    path: mode,
    title: `${authTitles[mode]} | T360`,
    data: { mode },
    canActivate: mode === 'login' || mode === 'register' ? [GuestGuard] : [],
    loadComponent: () => import('./accounts/account-route').then((page) => page.AccountRoute),
  })),
  {
    path: 'access-denied',
    title: 'Access denied | T360',
    loadComponent: () => import('./accounts/account-route').then((page) => page.AccessDenied),
  },
  {
    path: '',
    canActivate: [AuthGuard],
    canActivateChild: [WorkspaceChildGuard],
    children: [
      {
        matcher: matchWorkspace,
        data: { protectedWorkspace: true },
        runGuardsAndResolvers: 'always',
        title: 'T360 Workbench',
        loadComponent: () => import('./workbench').then((page) => page.Workbench),
      },
    ],
  },
  { path: '**', redirectTo: '' },
];
