import { Routes } from '@angular/router';
import { AuthGuard, GuestGuard, WorkspaceChildGuard } from './accounts/guards';
import { AuthMode, authTitles } from './accounts/auth-routes';
import { LANDING_TITLE, brandedTitle } from './ui/brand';
import { matchWorkspace, workspaceTitle } from './workspace-paths';

export const appRoutes: Routes = [
  {
    path: '',
    pathMatch: 'full',
    title: LANDING_TITLE,
    data: { publicLanding: true },
    loadComponent: () => import('./landing/landing').then((page) => page.LandingPage),
  },
  ...(Object.keys(authTitles) as AuthMode[]).map((mode) => ({
    path: mode,
    title: brandedTitle(authTitles[mode]),
    data: { mode },
    canActivate: mode === 'login' || mode === 'register' ? [GuestGuard] : [],
    loadComponent: () => import('./accounts/account-route').then((page) => page.AccountRoute),
  })),
  {
    path: 'access-denied',
    title: brandedTitle('Access denied'),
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
        title: (route) => brandedTitle(workspaceTitle(route.paramMap.get('workspace'))),
        loadComponent: () => import('./workbench').then((page) => page.Workbench),
      },
    ],
  },
  { path: '**', redirectTo: '' },
];
