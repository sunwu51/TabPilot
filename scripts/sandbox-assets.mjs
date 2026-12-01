import { parse } from 'acorn';
import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { mkdir, readFile, writeFile, copyFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

export const UNKERNEL_VERSION = '0.3.0-261129-61519ce';
export const DISTRO_IMAGES = Object.freeze({
  alpine: { size: 4046848, sha256: '22e7226a1025ae2bdac7bc82c3508f037c20f73056fe0c8e8b1ae8c0a93b4095' },
  debian: { size: 77791232, sha256: '3287d779063081d036e1e616ef0b41c601736ad46ad778ad048644a26eaa7450' }
});
const RELEASE = `https://github.com/pithings/unkernel/releases/download/v${UNKERNEL_VERSION}`;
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

export async function buildSandboxAssets(outDir) {
  const require = createRequire(import.meta.url);
  const pkg = dirname(require.resolve('unkernel/package.json'));
  const metadata = JSON.parse(await readFile(join(pkg, 'package.json'), 'utf8'));
  if (metadata.version !== UNKERNEL_VERSION) throw new Error('Review sandbox asset adapter before upgrading unkernel');
  const out = join(outDir, 'sandbox');
  await mkdir(join(out, 'workers'), { recursive: true });
  await mkdir(join(out, '_chunks'), { recursive: true });
  await mkdir(join(out, 'distros'), { recursive: true });
  const { source, workers } = extractWorkers(await readFile(require.resolve('unkernel/web'), 'utf8'));
  await writeFile(join(out, 'unkernel-web.mjs'), source);
  for (const [name, code] of workers) await writeFile(join(out, 'workers', `${name}.js`), code);
  await copyFile(join(pkg, 'dist/_chunks/core.mjs'), join(out, '_chunks/core.mjs'));
  await copyFile(require.resolve('unkernel/unkernel.wasm'), join(out, 'unkernel.wasm'));
  for (const name of ['LICENSE', 'LICENSE-MIT', 'THIRD-PARTY.md']) await copyFile(join(pkg, name), join(out, name));
  const cache = join(pkg, '../.cache/tabpilot-sandbox');
  await mkdir(cache, { recursive: true });
  const notices = [];
  for (const [distro, metadata] of Object.entries(DISTRO_IMAGES)) {
    const imagePath = join(cache, `${UNKERNEL_VERSION}-${distro}.erofs`);
    let image;
    try { image = await readFile(imagePath); } catch { /* First build downloads the pinned data image. */ }
    const valid = bytes => bytes && bytes.length === metadata.size && createHash('sha256').update(bytes).digest('hex') === metadata.sha256;
    if (!valid(image)) {
      console.log(`Downloading pinned ${distro} sandbox image…`);
      const response = await fetch(`${RELEASE}/${distro}.erofs`, { signal: AbortSignal.timeout(120000) });
      if (!response.ok) throw new Error(`${distro} download failed: ${response.status}`);
      image = Buffer.from(await response.arrayBuffer());
      if (!valid(image)) throw new Error(`${distro} size or SHA-256 mismatch`);
      await writeFile(imagePath, image);
  }
  await writeFile(join(out, `distros/${distro}.erofs`), image);
  notices.push(`${distro}: ${RELEASE}/${distro}.erofs\nSize: ${metadata.size}\nSHA-256: ${metadata.sha256}`);
  }
  await writeFile(join(out, 'NOTICE.txt'), `unkernel ${UNKERNEL_VERSION}\nSource: https://github.com/pithings/unkernel/tree/v${UNKERNEL_VERSION}\nKernel license: GPL-2.0-only; SDK: MIT. See included licenses and THIRD-PARTY.md.\n${notices.join('\n')}\nAlpine package sources and licenses: https://pkgs.alpinelinux.org/\nDebian package sources and licenses: https://packages.debian.org/\n`);
}
