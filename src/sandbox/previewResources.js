import shimSource from './previewShim.js?raw';
import { parseExpressionAt } from 'acorn';
import { init, parse } from 'es-module-lexer';
import { PREVIEW_LIMIT } from './previewProtocol';

// Guest pages are opaque-origin documents and cannot be controlled by an extension
// service worker. Resolve their static assets in the trusted wrapper, then embed
// data URLs; runtime HTTP and WebSocket go through narrow MessageChannel brokers.
export async function preparePreviewDocument(source, path, port, fetchGuest, token) {
  await init;
  const origin = new URL('http://localhost:' + port).origin;
  const base = new URL(path, origin);
  const modules = new Map();
  const cache = new Map();
  let total = source.length;
  let count = 0;
  const resolve = (value, from = base) => {
    const url = new URL(value, from);
    if (url.origin !== origin) throw new Error('Preview assets must use the current guest port');
    return url;
  };
  const read = async url => {
    if (!cache.has(url.href)) cache.set(url.href, (async () => {
      if (++count > 128) throw new Error('Preview exceeds 128 static resources');
      const response = await fetchGuest(url.pathname + url.search);
      if (!response.ok) throw new Error('Guest resource failed: ' + url.pathname);
      const bytes = new Uint8Array(await response.arrayBuffer());
      total += bytes.length;
      if (total > 16 * PREVIEW_LIMIT) throw new Error('Preview resources exceed 64 MiB');
      return { bytes, type: response.headers.get('content-type') || 'application/octet-stream' };
    })());
    return cache.get(url.href);
  };
  const dataUrl = (bytes, type) => {
    let binary = '';
    for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
    return 'data:' + type + ';base64,' + btoa(binary);
  };
  const asset = async (value, from) => {
    if (/^(data:|#)/.test(value)) return value;
    const url = resolve(value, from);
    const { bytes, type } = await read(url);
    return dataUrl(bytes, type);
  };
  const module = async (code, url) => {
    if (modules.has(url.href)) return;
    modules.set(url.href, ''); // Break cycles; import maps resolve the complete graph.
    const [imports] = parse(code);
    for (const entry of [...imports].reverse()) {
      if (entry.d === -2) continue;
      // es-module-lexer uses eval to decode names, which extension CSP forbids.
      // Parse just the literal without executing guest code.
      let name = entry.n;
      if (!name) {
        const literal = parseExpressionAt(code, entry.d < 0 ? entry.s - 1 : entry.s, { ecmaVersion: 'latest' });
        if (literal.type !== 'Literal' || typeof literal.value !== 'string') continue;
        name = literal.value;
      }
      if (!/^(\.|\/|https?:)/.test(name)) throw new Error('Guest module has an unresolved bare import: ' + name);
      const target = resolve(name, url);
      const resource = await read(target);
      await module(new TextDecoder().decode(resource.bytes), target);
      const replacement = entry.d >= 0 ? JSON.stringify(target.href) : target.href;
      code = code.slice(0, entry.s) + replacement + code.slice(entry.e);
    }
    modules.set(url.href, dataUrl(new TextEncoder().encode(code), 'text/javascript'));
  };
  const css = async (code, url, seen = new Set()) => {
    if (seen.has(url.href)) return '';
    seen = new Set([...seen, url.href]);
    const pattern = /@import\s+(?:url\(\s*)?["']([^"']+)["']\s*\)?\s*([^;]*);|url\(\s*["']?([^"')]+)["']?\s*\)/gi;
    const matches = [...code.matchAll(pattern)];
    for (const match of matches.reverse()) {
      let replacement;
      if (match[1]) {
        const target = resolve(match[1], url);
        const nested = await read(target);
        const text = await css(new TextDecoder().decode(nested.bytes), target, seen);
        replacement = match[2].trim() ? '@media ' + match[2] + '{' + text + '}' : text;
      } else replacement = 'url("' + await asset(match[3].trim(), url) + '")';
      code = code.slice(0, match.index) + replacement + code.slice(match.index + match[0].length);
    }
    return code;
  };
  const doc = new DOMParser().parseFromString(source, 'text/html');
  // Ignore guest base tags. All asset resolution uses the actual guest request URL.
  for (const node of doc.querySelectorAll('base')) node.remove();
  for (const node of doc.querySelectorAll('script')) {
    if (node.type === 'importmap') { node.remove(); continue; }
    if (node.type === 'module') {
      const url = node.hasAttribute('src') ? resolve(node.getAttribute('src')) : new URL(base.href + (base.search ? '&' : '?') + '__inline=' + modules.size);
      const code = node.hasAttribute('src') ? new TextDecoder().decode((await read(url)).bytes) : node.textContent;
      await module(code, url);
      node.removeAttribute('src');
      node.textContent = 'import ' + JSON.stringify(url.href);
    } else if (node.hasAttribute('src')) node.setAttribute('src', await asset(node.getAttribute('src'), base));
    node.removeAttribute('integrity');
    node.removeAttribute('crossorigin');
  }
  for (const node of doc.querySelectorAll('link[href]')) {
    if (node.rel === 'stylesheet') {
      const url = resolve(node.getAttribute('href'));
      const resource = await read(url);
      node.href = dataUrl(new TextEncoder().encode(await css(new TextDecoder().decode(resource.bytes), url)), 'text/css');
      node.removeAttribute('integrity');
      node.removeAttribute('crossorigin');
    } else node.remove();
  }
  for (const node of doc.querySelectorAll('style')) node.textContent = await css(node.textContent, base);
  for (const node of doc.querySelectorAll('[style]')) node.setAttribute('style', await css(node.getAttribute('style'), base));
  for (const node of doc.querySelectorAll('img[src],source[src],audio[src],video[src],input[type=image][src]')) node.setAttribute('src', await asset(node.getAttribute('src'), base));
  for (const node of doc.querySelectorAll('[srcset]')) node.removeAttribute('srcset');
  for (const node of doc.querySelectorAll('iframe,object,embed')) node.remove();
  const map = doc.createElement('script');
  map.type = 'importmap';
  map.textContent = JSON.stringify({ imports: Object.fromEntries(modules) }).replaceAll('<', '\\u003c');
  doc.head.prepend(map);
  const shim = doc.createElement('script');
  shim.textContent = '(' + shimSource.replace('export function', 'function') + ')(' + JSON.stringify({ port, token, path }) + ')';
  doc.head.prepend(shim);
  const policy = doc.createElement('meta');
  policy.httpEquiv = 'Content-Security-Policy';
  policy.content = "default-src 'none'; script-src data: 'unsafe-inline' 'unsafe-eval'; style-src data: 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:; connect-src 'none'; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'";
  doc.head.prepend(policy);
  return '<!doctype html>' + doc.documentElement.outerHTML;
}
