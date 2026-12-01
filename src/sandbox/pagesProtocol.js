import { guestAddress } from './previewProtocol';

export const PAGES_PREVIEW_URL = 'https://sunwu51.github.io/TabPilot/preview/';
export const PAGES_SESSION_KEY = 'sandbox-pages-session';
export const PAGES_SESSION_MS = 24 * 60 * 60 * 1000;

// URL-safe encoding keeps all 64 / 128 random bits without UUID punctuation.
export function createPagesSession() {
  const random = size => btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(size))))
    .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  return { id: random(8), token: random(16), expiresAt: Date.now() + PAGES_SESSION_MS };
}

export function isPagesSender(sender) {
  try {
    const url = new URL(sender.url);
    const base = new URL(PAGES_PREVIEW_URL);
    return url.origin === base.origin && url.pathname.startsWith(base.pathname) && sender.frameId === 0;
  } catch { return false; }
}

export function pagesLaunchUrl(extensionId, session, port, path = '/') {
  if (port !== 'PORT') guestAddress(port, path);
  const hash = new URLSearchParams({ extension: extensionId, session: session.id, token: session.token, port: String(port), path });
  return PAGES_PREVIEW_URL + '?v=6#' + hash.toString();
}
