export function isOriginAllowed(
  requestOrigin: string | undefined,
  allowedOrigins: string[],
): boolean {
  if (!requestOrigin) return true; // Non-browser server/CLI calls
  if (!allowedOrigins || allowedOrigins.length === 0 || allowedOrigins.includes('*')) {
    return true;
  }

  let parsedHost = '';
  try {
    parsedHost = new URL(requestOrigin).host.toLowerCase();
  } catch {
    return false;
  }

  const normalizedOrigin = requestOrigin.toLowerCase().replace(/\/$/, '');

  for (const patternRaw of allowedOrigins) {
    const pattern = patternRaw.trim().toLowerCase().replace(/\/$/, '');
    if (pattern === '*') return true;
    if (pattern === normalizedOrigin) return true;
    if (pattern.startsWith('*.')) {
      const suffix = pattern.slice(1); // ".example.com"
      if (parsedHost.endsWith(suffix) && parsedHost.length > suffix.length) {
        return true;
      }
    }
  }
  return false;
}
