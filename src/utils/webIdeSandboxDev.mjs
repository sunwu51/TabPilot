/* global process, Buffer */
// Runs with Node inside the Linux sandbox, uploaded as raw source by the WebIDE host.
// Keep it self-contained: it may only import Node built-ins, plus vite and
// @vitejs/plugin-react and @vitejs/plugin-vue from the toolchain directory it is stored in.
//
//   node dev.mjs sync <manifest.json>
//     Write project files from the VFS into the sandbox. The manifest is
//     { projectDir, entry, files: { path: text }, removed: [path], full: boolean }.
//     A full sync also deletes VFS-managed files that are gone, which restores a
//     sandbox copy that was edited or deleted by hand.
//   node dev.mjs serve <projectDir> <preferredPort>
//     Install dependencies when package.json changed, then run the Vite dev server
//     and print a READY marker with the port it listens on.
//   node dev.mjs build <projectDir> <outFile>
//     Run vite build and inline the scripts, styles and assets into one HTML file
//     for share links. The file is split into parts the host can read back; a
//     BUILT marker lists them.
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

export const READY_MARKER = "@@TABPILOT_WEBIDE_READY@@";
export const ERROR_MARKER = "@@TABPILOT_WEBIDE_ERROR@@";
export const SYNCED_MARKER = "@@TABPILOT_WEBIDE_SYNCED@@";
export const BUILT_MARKER = "@@TABPILOT_WEBIDE_BUILT@@";
// Below the 1 MiB sandbox read_file limit.
const OUTPUT_PART_BYTES = 700 * 1024;
const ASSET_PATTERN = /\.(svg|png|jpe?g|gif|webp|avif|ico|woff2?|ttf|otf)$/i;
const FILE_LIST = ".tabpilot-files.json";
const DEPS_STAMP = ".tabpilot-deps.json";
const TOOLCHAIN_PACKAGES = ["vite", "@vitejs/plugin-react", "@vitejs/plugin-vue"];
const CONFIG_FILES = ["vite.config.js", "vite.config.mjs", "vite.config.cjs", "vite.config.ts", "vite.config.mts", "vite.config.cts"];
const toolchainDir = () => path.dirname(fileURLToPath(import.meta.url));

function insideDir(dir, relativePath) {
  const target = path.resolve(dir, relativePath);
  if (target === dir || !target.startsWith(dir + path.sep)) throw new Error(`Path escapes the project: ${relativePath}`);
  return target;
}

// The WebIDE VFS stores binary assets as data URLs; Vite needs the real bytes.
export function fileContent(relativePath, text) {
  const match = /^data:([^,]*),([\s\S]*)$/.exec(String(text).trim());
  if (!match || !ASSET_PATTERN.test(relativePath)) return text;
  return match[1].endsWith(";base64")
    ? Buffer.from(match[2], "base64")
    : Buffer.from(decodeURIComponent(match[2]), "utf8");
}

// WebIDE projects normally leave the entry out of index.html (the browser runtime
// appends it). Vite needs a real script tag, so add one unless it is already there.
export function withEntryScript(html, entry) {
  if (!entry) return html;
  const escaped = entry.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  if (new RegExp(`<script\\b[^>]*\\bsrc\\s*=\\s*["']?(?:\\.?/)?${escaped}["'\\s>]`, "i").test(html)) return html;
  const tag = `<script type="module" src="/${entry}"></script>`;
  return /<\/body>/i.test(html) ? html.replace(/<\/body>/i, () => `${tag}\n</body>`) : `${html}\n${tag}\n`;
}

async function readJson(file, fallback) {
  try {
    return JSON.parse(await fs.readFile(file, "utf8"));
  } catch {
    return fallback;
  }
}

async function exists(target) {
  try {
    await fs.access(target);
    return true;
  } catch {
    return false;
  }
}

export async function syncProject({ projectDir, entry = "", files = {}, removed = [], full = false }) {
  const dir = path.resolve(projectDir);
  const cleanEntry = String(entry).replace(/^\/+/, "");
  await fs.mkdir(dir, { recursive: true });
  const listPath = path.join(dir, FILE_LIST);
  const previous = new Set(await readJson(listPath, []));
  const toRemove = new Set(removed);
  if (full) for (const oldPath of previous) if (!Object.prototype.hasOwnProperty.call(files, oldPath)) toRemove.add(oldPath);
  for (const oldPath of toRemove) {
    await fs.rm(insideDir(dir, oldPath), { force: true });
    previous.delete(oldPath);
  }
  for (const [relativePath, text] of Object.entries(files)) {
    const target = insideDir(dir, relativePath);
    await fs.mkdir(path.dirname(target), { recursive: true });
    const content = relativePath === "index.html" ? withEntryScript(String(text), cleanEntry) : fileContent(relativePath, text);
    await fs.writeFile(target, content);
    previous.add(relativePath);
  }
  const managed = full ? Object.keys(files) : [...previous];
  await fs.writeFile(listPath, JSON.stringify(managed));
  return { written: Object.keys(files).length, removed: toRemove.size };
}

async function installDependencies(dir, pkg) {
  const wanted = JSON.stringify({ dependencies: pkg.dependencies || {}, devDependencies: pkg.devDependencies || {} });
  const count = Object.keys(pkg.dependencies || {}).length + Object.keys(pkg.devDependencies || {}).length;
  if (!count) return;
  const stampPath = path.join(dir, DEPS_STAMP);
  const current = await fs.readFile(stampPath, "utf8").catch(() => "");
  if (current === wanted && await exists(path.join(dir, "node_modules"))) return;
  console.log("Installing project dependencies...");
  // The sandbox is Linux; the shell branch only lets the script be tested on Windows (npm.cmd).
  const result = spawnSync("npm", ["install", "--no-audit", "--no-fund", "--loglevel=error", "--no-package-lock"], {
    cwd: dir,
    stdio: "inherit",
    shell: process.platform === "win32"
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error("npm install failed. Check that the sandbox network is enabled and the package names and versions exist.");
  }
  await fs.writeFile(stampPath, wanted);
}

// Let the project's own vite.config import "vite" and the framework plugins without
// installing them per project. npm install prunes these links, so redo it each start.
async function linkToolchain(dir) {
  for (const name of TOOLCHAIN_PACKAGES) {
    const target = path.join(dir, "node_modules", name);
    if (await exists(target)) continue;
    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.rm(target, { force: true });
    // "junction" only matters on Windows (local testing), where dir links need privileges.
    await fs.symlink(path.join(toolchainDir(), "node_modules", name), target, process.platform === "win32" ? "junction" : "dir");
  }
}

// Install dependencies and pick the Vite config: the project's own vite.config, or
// the React plugin when the project depends on react.
async function prepareProject(dir) {
  const pkg = await readJson(path.join(dir, "package.json"), {});
  await installDependencies(dir, pkg);
  await linkToolchain(dir);
  for (const name of CONFIG_FILES) {
    if (await exists(path.join(dir, name))) return { configFile: path.join(dir, name), plugins: [] };
  }
  const plugins = [];
  const uses = name => Boolean(pkg.dependencies?.[name] || pkg.devDependencies?.[name]);
  if (uses("react")) {
    const { default: react } = await import("@vitejs/plugin-react");
    plugins.push(react());
  }
  if (uses("vue")) {
    // Single-file components (.vue) need this plugin; the project installs vue itself.
    const { default: vue } = await import("@vitejs/plugin-vue");
    plugins.push(vue());
  }
  return { configFile: false, plugins };
}

async function serve(projectDir, preferredPort) {
  const dir = path.resolve(projectDir);
  const { configFile, plugins } = await prepareProject(dir);
  const { createServer } = await import("vite");
  // Inline options win over the project's config: the preview forwards to this port
  // from outside the guest, so the server must listen on all interfaces.
  const server = await createServer({
    root: dir,
    configFile,
    clearScreen: false,
    plugins,
    server: { host: "0.0.0.0", port: preferredPort, strictPort: false }
  });
  await server.listen();
  const address = server.httpServer?.address();
  console.log(`${READY_MARKER}${JSON.stringify({ port: typeof address === "object" ? address.port : preferredPort })}`);
  const close = () => {
    server.close().finally(() => process.exit(0));
  };
  process.on("SIGTERM", close);
  process.on("SIGINT", close);
}

// Shared pages load npm packages from esm.sh instead of bundling them: bundling react-dom
// and friends takes minutes in the emulated sandbox CPU, while the project's own code is tiny.
const CDN = "https://esm.sh/";
const CDN_SAFE_VERSION = /^[\w.^~*<>=| -]+$/;
const STYLE_IMPORT = /\.(css|less|scss|sass|styl)(\?|$)/;
// Frameworks whose single instance every other package must share (hooks, reactivity).
const FRAMEWORK_PEERS = ["react", "react-dom", "vue"];

// Dependencies the shared page can load from the CDN. Git, file and workspace specs stay bundled.
export function cdnDependencies(pkg) {
  const result = {};
  for (const [name, version] of Object.entries(pkg?.dependencies || {})) {
    if (CDN_SAFE_VERSION.test(String(version)) && /^(@[a-z0-9-~][a-z0-9-._~]*\/)?[a-z0-9-~][a-z0-9-._~]*$/.test(name)) result[name] = String(version).trim();
  }
  return result;
}

// Import map for the CDN dependencies. Packages other than the frameworks themselves are
// asked to use the project's framework copy (?external), so hooks and reactivity keep
// working; their deep imports are not mapped.
export function buildShareImportMap(dependencies) {
  const imports = {};
  const peers = FRAMEWORK_PEERS.filter(name => name in dependencies);
  for (const [name, version] of Object.entries(dependencies)) {
    const root = `${CDN}${name}@${encodeURIComponent(version)}`;
    const isPeer = FRAMEWORK_PEERS.includes(name);
    const needsExternal = !isPeer && peers.length > 0;
    imports[name] = needsExternal ? `${root}?external=${peers.join(",")}` : root;
    if (!needsExternal) imports[`${name}/`] = `${root}/`;
  }
  return imports;
}

export function isCdnImport(id, dependencies) {
  if (STYLE_IMPORT.test(id)) return false; // CSS from packages is bundled; it cannot be imported from JS in a page.
  return Object.keys(dependencies).some(name => id === name || id.startsWith(`${name}/`));
}

export function withImportMap(html, imports) {
  if (!Object.keys(imports).length) return html;
  const tag = `<script type="importmap">${JSON.stringify({ imports }).replace(/</g, "\\u003c")}</script>`;
  // The import map must come before every module script.
  return /<head\b[^>]*>/i.test(html) ? html.replace(/<head\b[^>]*>/i, match => `${match}${tag}`) : `${tag}${html}`;
}

const LOCAL_REF = /^\.\/(?!\/)[^?#]+$/;

// Replace the built entry script and stylesheet links with inline copies, so the
// page works as a single document (the share link has no server behind it).
export async function inlineBuiltHtml(outDir, html) {
  const read = ref => fs.readFile(path.join(outDir, ref), "utf8");
  const scripts = [];
  for (const match of html.matchAll(/<script\b([^>]*)\bsrc="([^"]+)"([^>]*)><\/script>/gi)) {
    if (LOCAL_REF.test(match[2])) scripts.push({ tag: match[0], code: await read(match[2]), module: /type="module"/i.test(match[0]) });
  }
  const styles = [];
  for (const match of html.matchAll(/<link\b[^>]*\brel="stylesheet"[^>]*>/gi)) {
    const href = /\bhref="([^"]+)"/i.exec(match[0])?.[1];
    if (href && LOCAL_REF.test(href)) styles.push({ tag: match[0], code: await read(href) });
  }
  for (const { tag, code, module } of scripts) {
    const inline = `<script${module ? " type=\"module\"" : ""}>${code.replace(/<\/script/gi, "<\\/script")}</script>`;
    html = html.replace(tag, () => inline);
  }
  for (const { tag, code } of styles) {
    html = html.replace(tag, () => `<style>${code.replace(/<\/style/gi, "<\\/style")}</style>`);
  }
  return html;
}

async function buildForShare(projectDir, outFile) {
  const dir = path.resolve(projectDir);
  const timings = {};
  let mark = Date.now();
  const lap = name => {
    const now = Date.now();
    timings[name] = now - mark;
    mark = now;
  };
  const { configFile, plugins } = await prepareProject(dir);
  const cdn = cdnDependencies(await readJson(path.join(dir, "package.json"), {}));
  lap("prepareMs");
  const outDir = await fs.mkdtemp(path.join(os.tmpdir(), "tabpilot-webide-build-"));
  try {
    const { build } = await import("vite");
    lap("loadViteMs");
    await build({
      root: dir,
      configFile,
      plugins,
      base: "./",
      clearScreen: false,
      logLevel: "warn",
      build: {
        outDir,
        emptyOutDir: true,
        // Everything becomes data URLs or inline code inside the one HTML file.
        assetsInlineLimit: Number.MAX_SAFE_INTEGER,
        cssCodeSplit: false,
        modulePreload: false,
        // Gzip-measuring every asset only feeds the log, and is slow in the emulated VM.
        reportCompressedSize: false,
        rollupOptions: { external: id => isCdnImport(id, cdn), output: { inlineDynamicImports: true } }
      }
    });
    lap("buildMs");
    const html = withImportMap(await inlineBuiltHtml(outDir, await fs.readFile(path.join(outDir, "index.html"), "utf8")), buildShareImportMap(cdn));
    const bytes = Buffer.from(html, "utf8");
    const parts = [];
    for (let offset = 0; offset < bytes.length || !parts.length; offset += OUTPUT_PART_BYTES) {
      const part = `${outFile}.part${String(parts.length).padStart(3, "0")}`;
      await fs.writeFile(part, bytes.subarray(offset, offset + OUTPUT_PART_BYTES));
      parts.push(part);
    }
    lap("inlineMs");
    return { parts, bytes: bytes.length, timings };
  } finally {
    await fs.rm(outDir, { recursive: true, force: true });
  }
}

async function main() {
  const [command, first, second] = process.argv.slice(2);
  if (command === "sync") {
    const result = await syncProject(JSON.parse(await fs.readFile(first, "utf8")));
    console.log(`${SYNCED_MARKER}${JSON.stringify(result)}`);
  } else if (command === "build") {
    const result = await buildForShare(first, second);
    console.log(`${BUILT_MARKER}${JSON.stringify(result)}`);
  } else if (command === "serve") {
    await serve(first, Number(second) || 5173);
  } else {
    throw new Error(`Unknown command: ${command}`);
  }
}

if (process.argv[1] && import.meta.url.endsWith(path.basename(process.argv[1]))) {
  main().catch(error => {
    console.log(`${ERROR_MARKER}${JSON.stringify({ message: error?.message || String(error) })}`);
    process.exit(1);
  });
}
