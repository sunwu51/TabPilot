import { parse } from 'acorn';
import { createRequire } from 'node:module';
import { mkdir, readFile, writeFile, copyFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

import { UNKERNEL_VERSION, DISTRO_IMAGES, distroImageUrl } from '../src/sandbox/images.js';

const WORKERS = { inlineWorkerUrl: 'web', inlineCpuUrl: 'cpu', inlineWasiUrl: 'wasi' };

// Parse JS string literals instead of regex-unescaping executable source.
export function extractWorkers(source) {
  const ast = parse(source, { ecmaVersion: 'latest', sourceType: 'module' });
  const edits = [];
  const workers = new Map();
  const visit = node => {
    if (!node || typeof node !== 'object') return;
    if (node.type === 'CallExpression' && WORKERS[node.callee?.name]) {
      const name = WORKERS[node.callee.name];
      const code = node.arguments[0]?.value;
      if (typeof code !== 'string' || !code.startsWith('/*unkernel-worker:')) throw new Error(`Invalid ${name} worker`);
      if (workers.has(name)) throw new Error(`Duplicate ${name} worker`);
      workers.set(name, code);
      // This expression runs in the extension document; nested workers below use import.meta.url.
      edits.push([node.start, node.end, `new URL('./workers/${name}.js', import.meta.url)`]);
    }
    for (const value of Object.values(node)) {
      if (Array.isArray(value)) value.forEach(visit);
      else if (value && typeof value === 'object') visit(value);
    }
  };
  visit(ast);
  if (workers.size !== 3) throw new Error('unkernel worker layout changed; expected exactly 3 workers');
  // The kernel worker embeds its own CPU factory. Keep that path CSP-safe too.
  const cpuMarker = '/*unkernel-worker:webcpu*/';
  const web = workers.get('web');
  const nested = [];
  const nestedAst = parse(web, { ecmaVersion: 'latest', sourceType: 'module' });
  const findNested = node => {
    if (!node || typeof node !== 'object') return;
    if (node.type === 'CallExpression' && node.arguments?.[0]?.type === 'Literal' &&
        typeof node.arguments[0].value === 'string' && node.arguments[0].value.startsWith(cpuMarker)) {
      if (node.arguments[0].value !== workers.get('cpu')) throw new Error('Nested CPU worker changed');
      nested.push([node.start, node.end, "new URL('./cpu.js', import.meta.url)"]);
    }
    for (const value of Object.values(node)) {
      if (Array.isArray(value)) value.forEach(findNested);
      else if (value && typeof value === 'object') findNested(value);
    }
  };
  findNested(nestedAst);
  if (nested.length !== 1) throw new Error('unkernel nested CPU worker layout changed');
  const replace = (s, changes) => changes.sort((a, b) => b[0] - a[0]).reduce((s, [a, b, text]) => s.slice(0, a) + text + s.slice(b), s);
  workers.set('web', replace(web, nested));
  return { source: replace(source, edits), workers };
}

// unkernel registers net backends in an object inside the kernel worker, which cannot be extended from outside.
// Add the VLESS backend (src/sandbox/vless-backend.js, one self-contained function) to that source at build time.
const VLESS_FN = '__unkVlessBackend';
export function injectVlessBackend(webWorker, backendSource) {
  const anchor = 'backends:{wisp:';
  if (webWorker.split(anchor).length !== 2) throw new Error('unkernel net backend registry changed; review the VLESS injection');
  const fn = backendSource.replace(/^\/\/.*\n/gm, '').trim().replace(/^export function vlessBackend\(/, `function ${VLESS_FN}(`);
  if (!fn.startsWith(`function ${VLESS_FN}(`) || /^export\b/m.test(fn)) throw new Error('vless-backend.js must be a single exported function vlessBackend');
  const at = webWorker.indexOf(anchor) + 'backends:{'.length;
  return `${webWorker.slice(0, at)}vless:(e,t)=>${VLESS_FN}(e,t),${webWorker.slice(at)}
;${fn}
`;
}

export async function buildSandboxAssets(outDir) {
  const require = createRequire(import.meta.url);
  const pkg = dirname(require.resolve('unkernel/package.json'));
  const metadata = JSON.parse(await readFile(join(pkg, 'package.json'), 'utf8'));
  if (metadata.version !== UNKERNEL_VERSION) throw new Error('Review sandbox asset adapter before upgrading unkernel');
  const out = join(outDir, 'sandbox');
  await mkdir(join(out, 'workers'), { recursive: true });
  await mkdir(join(out, '_chunks'), { recursive: true });
  const { source, workers } = extractWorkers(await readFile(require.resolve('unkernel/web'), 'utf8'));
  await writeFile(join(out, 'unkernel-web.mjs'), source);
  workers.set('web', injectVlessBackend(workers.get('web'), await readFile(new URL('../src/sandbox/vless-backend.js', import.meta.url), 'utf8')));
  for (const [name, code] of workers) await writeFile(join(out, 'workers', `${name}.js`), code);
  await copyFile(join(pkg, 'dist/_chunks/core.mjs'), join(out, '_chunks/core.mjs'));
  await copyFile(require.resolve('unkernel/unkernel.wasm'), join(out, 'unkernel.wasm'));
  for (const name of ['LICENSE', 'LICENSE-MIT', 'THIRD-PARTY.md']) await copyFile(join(pkg, name), join(out, name));
  const notices = Object.entries(DISTRO_IMAGES).map(([distro, metadata]) => `${distro}: ${distroImageUrl(distro)}\nSize: ${metadata.size}\nSHA-256: ${metadata.sha256}`);
  await writeFile(join(out, 'NOTICE.txt'), `unkernel ${UNKERNEL_VERSION}\nSource: https://github.com/pithings/unkernel/tree/v${UNKERNEL_VERSION}\nKernel license: GPL-2.0-only; SDK: MIT. See included licenses and THIRD-PARTY.md.\n${notices.join('\n')}\nAlpine package sources and licenses: https://pkgs.alpinelinux.org/\nDebian package sources and licenses: https://packages.debian.org/\n`);
}
