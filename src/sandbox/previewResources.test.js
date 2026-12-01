import { describe, expect, it, vi } from 'vitest';
import { preparePreviewDocument } from './previewResources';

describe('opaque-origin preview resource loading', () => {
  it('resolves cyclic module graphs and styles without evaluating guest code', async () => {
    const resources = {
      '/app.js': ['import { value } from "./dep.js"; import("./dep.js"); export const app = true;', 'text/javascript'],
      '/dep.js': ['import "./app.js"; export const value = 3;', 'text/javascript'],
      '/theme.css': ['body { background: url("./pixel.png") }', 'text/css'],
      '/pixel.png': ['binary-image', 'image/png']
    };
    const fetchGuest = vi.fn(async path => new Response(resources[path][0], { headers: { 'content-type': resources[path][1] } }));
    const evalSpy = vi.spyOn(globalThis, 'eval').mockImplementation(() => { throw new Error('CSP disallows eval'); });
    let html;
    try {
      html = await preparePreviewDocument('<script type="module" src="/app.js"></script><link rel="stylesheet" href="/theme.css">', '/', 8080, fetchGuest, 'token');
    } finally { evalSpy.mockRestore(); }
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const imports = JSON.parse(doc.querySelector('script[type="importmap"]').textContent).imports;
    expect(Object.keys(imports).sort()).toEqual(['http://localhost:8080/app.js', 'http://localhost:8080/dep.js']);
    const app = atob(imports['http://localhost:8080/app.js'].split(',')[1]);
    expect(app).toContain('from "http://localhost:8080/dep.js"');
    expect(app).toContain('import("http://localhost:8080/dep.js")');
    const css = atob(doc.querySelector('link').getAttribute('href').split(',')[1]);
    expect(css).toContain('data:image/png;base64,');
    expect(doc.querySelector('meta[http-equiv="Content-Security-Policy"]').content).toContain("connect-src 'none'");
    expect(fetchGuest).toHaveBeenCalledTimes(4);
  });
  it('refuses static assets outside the selected guest port', async () => {
    const fetchGuest = vi.fn();
    await expect(preparePreviewDocument('<img src="http://localhost:9999/private">', '/', 8080, fetchGuest, 'token')).rejects.toThrow('current guest port');
    expect(fetchGuest).not.toHaveBeenCalled();
  });
});
