export const SANDBOX_TOOL_NAMES = ['sandbox_exec', 'sandbox_read_file', 'sandbox_write_file'];
export const SANDBOX_MEMORY_OPTIONS = Object.freeze([128, 256, 512, 1024, 2048]);
export const SANDBOX_DISTROS = Object.freeze({ alpine: 'Alpine', debian: 'Debian' });
export const SANDBOX_DEFAULT_SETTINGS = Object.freeze({ enabled: false, networkEnabled: false, wispUrl: '', distro: 'alpine', memoryMiB: 256 });
export const SANDBOX_DISK = Object.freeze({ name: 'unk-tabpilot-alpine', version: 'v1', backend: 'opfs' });
export const sandboxDisk = distro => ({ ...SANDBOX_DISK, name: `unk-tabpilot-${distro}` });
export const SANDBOX_IDLE_MS = 10 * 60 * 1000;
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
    let url;
    try { url = new URL(wispUrl); } catch { /* Report the same error for malformed URLs. */ }
    if (url?.protocol !== 'wss:' || url.username || url.password || url.hash) throw new Error('Network access requires a secure wss:// Wisp proxy URL without credentials or a fragment');
  }
  return { enabled: settings.enabled === true, networkEnabled: settings.networkEnabled === true, wispUrl, distro: settings.distro, memoryMiB: settings.memoryMiB };
}

export function sandboxTimeoutMs(value) {
  if (value === undefined) return 60000;
  if (!Number.isInteger(value) || value < 100 || value > 600000) throw new Error('timeoutMs must be an integer between 100 and 600000');
  return value;
}

export function validateSandboxOperation(action, args = {}) {
  if (action === 'exec') {
    if (typeof args.command !== 'string' || !args.command.trim() || args.command.length > 65536) throw new Error('command must contain 1–65536 characters');
  } else if (action === 'read_file' || action === 'write_file') {
    if (typeof args.path !== 'string' || !args.path.startsWith('/') || args.path.includes('\0') || args.path.length > 4096) throw new Error('path must be an absolute Linux path');
    if (args.encoding !== undefined && !['utf8', 'base64'].includes(args.encoding)) throw new Error('encoding must be utf8 or base64');
    if (action === 'write_file') {
      if (typeof args.content !== 'string' || args.content.length > SANDBOX_MAX_FILE_BYTES * 4 / 3 + 4) throw new Error('File content exceeds the 1 MiB limit');
      const bytes = args.encoding === 'base64' ? base64ToBytes(args.content) : new TextEncoder().encode(args.content);
      if (bytes.length > SANDBOX_MAX_FILE_BYTES) throw new Error('File content exceeds the 1 MiB limit');
    }
  } else throw new Error(`Unknown sandbox operation: ${action}`);
  if (args.cwd !== undefined && (typeof args.cwd !== 'string' || !args.cwd.startsWith('/') || args.cwd.includes('\0'))) throw new Error('cwd must be an absolute Linux path');
  if (args.user !== undefined && (typeof args.user !== 'string' || !/^[a-zA-Z0-9_-]{1,64}$/.test(args.user))) throw new Error('Invalid Linux user');
  sandboxTimeoutMs(args.timeoutMs);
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
