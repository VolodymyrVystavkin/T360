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

const workspaceTitles: Record<(typeof workspaces)[keyof typeof workspaces], string> = {
  dashboard: 'Dashboard',
  dxf: 'Sketch',
  '3d': '3D Model',
  tolerance: 'Tolerance Analysis',
  dimensions: 'Dimensions & GD&T',
  reports: 'Engineering Reports',
  projects: 'Projects',
  profile: 'Profile',
  settings: 'Workspace Settings',
  'settings/account': 'Account Settings',
};

export function workspaceTitle(workspace: string | null): string {
  return workspace && Object.hasOwn(workspaceTitles, workspace)
    ? workspaceTitles[workspace as keyof typeof workspaceTitles]
    : 'Workbench';
}

// Use one route configuration so moving between workspaces keeps the open analysis form.
export const matchWorkspace: UrlMatcher = (segments) => {
  const path = segments.map((segment) => segment.path).join('/');
  if (!Object.hasOwn(workspaces, path)) return null;
  return {
    consumed: segments,
    posParams: { workspace: new UrlSegment(workspaces[path as keyof typeof workspaces], {}) },
  };
};
