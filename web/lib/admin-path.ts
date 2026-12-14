/**
 * Server-only helper for the secret admin entry path.
 *
 * The value is deliberately read from a server environment variable (not
 * NEXT_PUBLIC_*), so it never appears in public links, the sitemap, search,
 * robots metadata or the client bundle of public pages.
 */

const ENTRY_PATH_PATTERN =
  /^\/[A-Za-z0-9][A-Za-z0-9._~-]*(?:\/[A-Za-z0-9][A-Za-z0-9._~-]*)*$/;

const RESERVED_PREFIXES = ["/admin", "/api", "/gate", "/_next", "/images"];

const RESERVED_EXACT = new Set([
  "/favicon.ico",
  "/icon.png",
  "/apple-icon.png",
  "/robots.txt",
]);

/**
 * Accepts a normal absolute path such as `/entry-<random>` and rejects empty,
 * relative, multi-segment-with-dots, reserved and query-bearing values.
 * Returns an empty string when the value cannot be used, which disables the
 * secret entry entirely (fail closed).
 */
export function normalizeAdminEntryPath(value: string | undefined | null): string {
  if (typeof value !== "string") {
    return "";
  }

  const path = value.trim().replace(/\/+$/, "");
  if (!path || !ENTRY_PATH_PATTERN.test(path)) {
    return "";
  }

  const lowered = path.toLowerCase();
  if (
    RESERVED_EXACT.has(lowered) ||
    RESERVED_PREFIXES.some(
      (prefix) => lowered === prefix || lowered.startsWith(`${prefix}/`),
    )
  ) {
    return "";
  }

  return path;
}

/** Secret base path for the current deployment, or an empty string if unset. */
export function getAdminEntryPath(): string {
  return normalizeAdminEntryPath(process.env.ADMIN_ENTRY_PATH);
}

/** Login URL for a validated admin base path. */
export function adminLoginPath(basePath: string): string {
  return basePath ? `${basePath}/login` : "/";
}

/** Panel root for a validated admin base path. */
export function adminHomePath(basePath: string): string {
  return basePath || "/";
}
