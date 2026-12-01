// @vitest-environment node
import { afterEach, expect, it, vi } from 'vitest';
import { getPagesPreview } from './pages';
import { createPagesSession, PAGES_SESSION_KEY, PAGES_SESSION_MS } from '../../sandbox/pagesProtocol';

afterEach(() => vi.unstubAllGlobals());

it('encodes every random byte into short URL-safe credentials', () => {
  const sizes = [];
  vi.stubGlobal('crypto', { getRandomValues: bytes => { sizes.push(bytes.length); return bytes.fill(255); } });
  const session = createPagesSession();
  expect(sizes).toEqual([8, 16]);
  expect(session.id).toBe('__________8');
  expect(session.token).toBe('_____________________w');
  expect(session.expiresAt - Date.now()).toBeGreaterThan(PAGES_SESSION_MS - 1000);
});

it('replaces UUID credentials, reuses short credentials, and rotates expired links', async () => {
  let saved = { id: crypto.randomUUID(), token: crypto.randomUUID() + crypto.randomUUID(), expiresAt: Date.now() + PAGES_SESSION_MS };
  const set = vi.fn(async value => { saved = value[PAGES_SESSION_KEY]; });
  vi.stubGlobal('chrome', { runtime: { id: 'extension' }, storage: { session: { get: async () => ({ [PAGES_SESSION_KEY]: saved }), set } } });
  const first = (await getPagesPreview(8080, '/a?x=1')).url;
  const params = new URLSearchParams(new URL(first).hash.slice(1));
  expect(params.get('session')).toMatch(/^[A-Za-z0-9_-]{11}$/);
  expect(params.get('token')).toMatch(/^[A-Za-z0-9_-]{22}$/);
  expect(params.get('path')).toBe('/a?x=1');
  expect((await getPagesPreview(8080, '/a?x=1')).url).toBe(first);
  expect(set).toHaveBeenCalledTimes(1);
  saved.expiresAt = Date.now() - 1;
  expect((await getPagesPreview(8080)).url).not.toBe(first);
  expect(set).toHaveBeenCalledTimes(2);
});
