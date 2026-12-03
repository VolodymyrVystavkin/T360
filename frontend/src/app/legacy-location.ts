import { authTitles } from './accounts/auth-routes';
import { protectedPaths } from './workspace-paths';

export function legacyRoute(hash: string): string | null {
  const [path, query] = hash.replace(/^#\/?/, '').split('?', 2);
  if (!protectedPaths.includes(path) && !Object.hasOwn(authTitles, path)) return null;
  const params = new URLSearchParams(query);
  const token = params.get('token');
  params.delete('token');
  const fragment = token && (path === 'verify-email' || path === 'reset-password')
    ? '#' + new URLSearchParams({ token })
    : '';
  return `/${path}${params.size ? '?' + params : ''}${fragment}`;
}
