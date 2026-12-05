import { UrlMatcher, UrlSegment } from '@angular/router';

const workspaces = {
  dashboard: 'dashboard',
  cad: 'cad',
  sketch: 'cad',
  dxf: 'cad',
  '3d': 'cad',
  '3d-model': 'cad',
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
  cad: 'CAD Workspace',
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
  const workspace = workspaces[path as keyof typeof workspaces];
  const posParams = { workspace: new UrlSegment(workspace, {}) };
  return {
    consumed: segments,
    posParams: workspace === 'cad' ? { ...posParams, cadPath: new UrlSegment(path, {}) } : posParams,
  };
};
