export const PREVIEW_LIMIT = 4 * 1024 * 1024;
export const PREVIEW_TIMEOUT = 30000;

export function guestAddress(port, path = '/') {
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid guest port');
  if (typeof path !== 'string' || !path.startsWith('/') || path.length > 8192 || [...path].some(c => c.charCodeAt(0) <= 32 || c.charCodeAt(0) === 127)) throw new Error('Invalid guest path');
  const base = new URL(`http://localhost:${port}`).origin;
  const url = new URL(base + path);
  if (url.origin !== base) throw new Error('Invalid guest origin');
  return url;
}
