const rawBasePath = process.env.NEXT_PUBLIC_BASE_PATH || "";
export const BASE_PATH = rawBasePath.endsWith("/")
  ? rawBasePath.slice(0, -1)
  : rawBasePath;

/**
 * Prefixes an app-relative path (e.g. "/api/health" or "/login") with the
 * configured Next.js basePath (e.g. "/brasil" in production, "" in local dev).
 */
export function withBasePath(path: string): string {
  if (!path) return BASE_PATH || "/";
  if (!path.startsWith("/")) return path;
  if (!BASE_PATH) return path;
  if (path === BASE_PATH || path.startsWith(`${BASE_PATH}/`)) return path;
  return `${BASE_PATH}${path}`;
}

/**
 * Cookie path matching the active basePath (defaults to "/").
 */
export const COOKIE_PATH = BASE_PATH || "/";
