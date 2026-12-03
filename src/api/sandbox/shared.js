import { isVlessLink, parseVlessLink } from './vless';

export const SANDBOX_TOOL_NAMES = ['sandbox_exec', 'sandbox_job', 'sandbox_read_file', 'sandbox_write_file', 'skill_load'];
// Skills live in the guest home so npx skills add -g installs there; one SKILL.md per skill directory.
export const SANDBOX_SKILLS_DIR = '/root/.agents/skills';
export const SANDBOX_SKILLS_SCAN_SCRIPT = [
  'd=' + SANDBOX_SKILLS_DIR,
  '[ -d "$d" ] || exit 0',
  'find -L "$d" -maxdepth 6 \\( -name node_modules -o -name .git \\) -prune -o -type f -iname SKILL.md -print 2>/dev/null | sort | head -n 100 | while IFS= read -r f; do',
  '  printf "\\n\\001SKILL\\001%s\\n" "$f"; head -c 6144 "$f"; echo',
  'done'
].join('\n');
export const SANDBOX_MEMORY_OPTIONS = Object.freeze([128, 256, 512, 1024, 2048]);
export const SANDBOX_DISTROS = Object.freeze({ alpine: 'Alpine', debian: 'Debian' });
export const SANDBOX_DEFAULT_SETTINGS = Object.freeze({ enabled: false, networkEnabled: false, wispUrl: '', distro: 'alpine', memoryMiB: 256 });
export const SANDBOX_DISK = Object.freeze({ name: 'unk-tabpilot-alpine', version: 'v1', backend: 'opfs' });
export const sandboxDisk = distro => ({ ...SANDBOX_DISK, name: `unk-tabpilot-${distro}` });
export const SANDBOX_IDLE_MS = 10 * 60 * 1000;
export const SANDBOX_MAX_UPLOAD_BYTES = 512 * 1024 * 1024;
export const SANDBOX_MAX_FILE_BYTES = 1024 * 1024;
export const SANDBOX_MAX_OUTPUT_BYTES = 512 * 1024;
export const SANDBOX_BOOT_TIMEOUT_MS = 120000;
export const SANDBOX_IMAGE_TIMEOUT_MS = 300000;

export function normalizeSandboxSettings(value = {}) {
  const settings = { ...SANDBOX_DEFAULT_SETTINGS, ...value };
  const wispUrl = String(settings.wispUrl || '').trim();
  if (!Object.hasOwn(SANDBOX_DISTROS, settings.distro)) throw new Error('Select Alpine or Debian');
  if (!SANDBOX_MEMORY_OPTIONS.includes(settings.memoryMiB)) throw new Error('Select a supported memory size (128–2048 MiB)');
  if (settings.networkEnabled) {
    if (isVlessLink(wispUrl)) {
      let endpoint;
      try { endpoint = parseVlessLink(wispUrl); } catch (error) { throw new Error(`Invalid VLESS link: ${error.message}`); }
      if (!endpoint.url.startsWith('wss://')) throw new Error('Network access requires a secure VLESS link (security=tls)');
    } else {
      let url;
      try { url = new URL(wispUrl); } catch { /* Report the same error for malformed URLs. */ }
      if (url?.protocol !== 'wss:' || url.username || url.password || url.hash) throw new Error('Network access requires a secure wss:// Wisp proxy URL without credentials or a fragment, or a vless:// link');
    }
  }
  return { enabled: settings.enabled === true, networkEnabled: settings.networkEnabled === true, wispUrl, distro: settings.distro, memoryMiB: settings.memoryMiB };
}

// The `wispUrl` setting holds either a wss:// Wisp proxy URL or a vless:// (type=ws, security=tls) link.
export function sandboxNetBackend(wispUrl) {
  if (!isVlessLink(wispUrl)) return { kind: 'wisp', servers: wispUrl };
  const endpoint = parseVlessLink(wispUrl);
  for (const warning of endpoint.warnings) console.warn(`[sandbox] vless: ${warning}`);
  return { kind: 'vless', url: endpoint.url, uuid: endpoint.uuid, dns: 'fake' };
}

export const SANDBOX_JOB_MAX_TIMEOUT_MS = 3600000;
export const SANDBOX_MAX_WAIT_MS = 120000;

// File operations keep the short default; commands are jobs and live up to 10 minutes by default.
export function sandboxTimeoutMs(value, fallback = 60000, max = 600000) {
  if (value === undefined) return fallback;
  if (!Number.isInteger(value) || value < 100 || value > max) throw new Error(`timeoutMs must be an integer between 100 and ${max}`);
  return value;
}

export function sandboxWaitMs(value, fallback) {
  if (value === undefined) return fallback;
  if (!Number.isInteger(value) || value < 0 || value > SANDBOX_MAX_WAIT_MS) throw new Error(`wait time must be an integer between 0 and ${SANDBOX_MAX_WAIT_MS} ms`);
  return value;
}

// How long the caller of an operation is kept waiting (excluding image download and boot).
export function sandboxCallBudgetMs(action, args = {}) {
  if (action === 'exec') return sandboxWaitMs(args.yieldTimeMs, args.background ? 1500 : 10000);
  if (action === 'job') return args.action === 'kill' ? 10000 : sandboxWaitMs(args.waitMs, args.action === 'read' ? 5000 : 1000);
  return sandboxTimeoutMs(args.timeoutMs);
}

export function validateSandboxOperation(action, args = {}) {
  if (action === 'exec') {
    if (typeof args.command !== 'string' || !args.command.trim() || args.command.length > 65536) throw new Error('command must contain 1–65536 characters');
    sandboxTimeoutMs(args.timeoutMs, 600000, SANDBOX_JOB_MAX_TIMEOUT_MS);
    sandboxWaitMs(args.yieldTimeMs);
    for (const key of ['background', 'interactive']) if (args[key] !== undefined && typeof args[key] !== 'boolean') throw new Error(`${key} must be a boolean`);
  } else if (action === 'skills_scan') {
    return;
  } else if (action === 'job') {
    if (!['read', 'write', 'kill', 'list'].includes(args.action)) throw new Error('action must be read, write, kill or list');
    if (args.action !== 'list' && !(typeof args.jobId === 'string' && /^[a-zA-Z0-9_-]{1,80}$/.test(args.jobId))) throw new Error('jobId is required');
    if (args.input !== undefined && (typeof args.input !== 'string' || args.input.length > 65536)) throw new Error('input must be a string up to 65536 characters');
    if (args.action === 'write' && args.input === undefined && args.eof !== true) throw new Error('write needs input or eof:true');
    sandboxWaitMs(args.waitMs);
    return;
  } else if (action === 'read_file' || action === 'write_file') {
    if (typeof args.path !== 'string' || !args.path.startsWith('/') || args.path.includes('\0') || args.path.length > 4096) throw new Error('path must be an absolute Linux path');
    if (args.encoding !== undefined && !['utf8', 'base64'].includes(args.encoding)) throw new Error('encoding must be utf8 or base64');
    if (action === 'write_file') {
      if (typeof args.content !== 'string' || args.content.length > SANDBOX_MAX_FILE_BYTES * 4 / 3 + 4) throw new Error('File content exceeds the 1 MiB limit');
      const bytes = args.encoding === 'base64' ? base64ToBytes(args.content) : new TextEncoder().encode(args.content);
      if (bytes.length > SANDBOX_MAX_FILE_BYTES) throw new Error('File content exceeds the 1 MiB limit');
    }
    sandboxTimeoutMs(args.timeoutMs);
  } else throw new Error(`Unknown sandbox operation: ${action}`);
  if (args.cwd !== undefined && (typeof args.cwd !== 'string' || !args.cwd.startsWith('/') || args.cwd.includes('\0'))) throw new Error('cwd must be an absolute Linux path');
  if (args.user !== undefined && (typeof args.user !== 'string' || !/^[a-zA-Z0-9_-]{1,64}$/.test(args.user))) throw new Error('Invalid Linux user');
}

export function base64ToBytes(value) {
  const binary = atob(value);
  return Uint8Array.from(binary, char => char.charCodeAt(0));
}

export function bytesToBase64(bytes) {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(binary);
}

// Same public options as the unkernel-linux-react demo; networking is opt-in.
export const WISP_PRESETS = Object.freeze({
  mercury: 'wss://wisp.mercurywork.shop/',
  anura: 'wss://anura.pro/'
});
