import { UrlMatcher, UrlSegment } from '@angular/router';

const workspaces = {
  dashboard: 'dashboard',
  sketch: 'dxf',
  dxf: 'dxf',
  cad: 'dxf',
  '3d': '3d',
  '3d-model': '3d',
  tolerance: 'tolerance',
  'tolerance-analysis': 'tolerance',
  dimensions: 'dimensions',
  reports: 'reports',
  projects: 'projects',
  profile: 'profile',
  settings: 'settings',
  'settings/account': 'settings/account',
} as const;

export const protectedPaths: readonly string[] = Object.keys(workspaces);

// Use one route configuration so moving between workspaces keeps the open analysis form.
export const matchWorkspace: UrlMatcher = (segments) => {
  const path = segments.map((segment) => segment.path).join('/');
  if (!Object.hasOwn(workspaces, path)) return null;
  return {
    consumed: segments,
    posParams: { workspace: new UrlSegment(workspaces[path as keyof typeof workspaces], {}) },
  };
};
