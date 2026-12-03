import { bytesToBase64, base64ToBytes, SANDBOX_MAX_UPLOAD_BYTES } from '../api/sandbox/shared';

export function validateFilePath(path) {
  if (typeof path !== 'string' || !path.startsWith('/') || path.includes('\0') || path.length > 4096) throw new Error('Expected an absolute Linux path');
  return path;
}

// NUL separators preserve spaces, quotes, tabs and newlines in Linux filenames.
export function parseFileList(stdout) {
  const fields = stdout.split('\0');
  const path = fields.shift();
  const entries = [];
  for (let i = 0; i + 2 < fields.length; i += 3) {
    const [type, size, name] = fields.slice(i, i + 3);
    entries.push({ type, size: Number(size), name, path: (path === '/' ? '' : path) + '/' + name });
  }
  entries.sort((a, b) => (b.type === 'directory') - (a.type === 'directory') || a.name.localeCompare(b.name));
  return { path, entries };
}

export async function listFiles(host, path) {
  validateFilePath(path);
  return withTransfer(host, async signal => {
    const vm = await host.boot();
    const result = await vm.exec('/bin/sh', ['-c', `cd -P -- "$1" || exit 1
printf '%s\\0' "$PWD"
for file in .[!.]* ..?* *; do
  [ -e "$file" ] || [ -L "$file" ] || continue
  if [ -d "$file" ]; then kind=directory; size=0
  elif [ -f "$file" ]; then kind=file; size=$(stat -Lc %s -- "$file") || exit 1
  else kind=special; size=0; fi
  printf '%s\\0%s\\0%s\\0' "$kind" "$size" "$file"
done`, 'list-files', path], { user: 'root', signal: AbortSignal.any([signal, AbortSignal.timeout(10000)]), timeout: 10000, maxBuffer: 1024 * 1024 });
    if (result.exitCode !== 0) throw new Error(result.stderr || 'Unable to list directory');
    return parseFileList(result.stdout);
  });
}

export function withTransfer(host, operation) {
  if (host.stopping) return Promise.reject(new Error('Sandbox is shutting down'));
  if (host.transfers.size >= 4) return Promise.reject(new Error('Too many file transfers'));
  const abort = new AbortController();
  const transfer = { abort: () => abort.abort() };
  host.transfers.add(transfer);
  host.touch();
  transfer.done = Promise.resolve().then(() => operation(abort.signal)).finally(() => {
    host.transfers.delete(transfer);
    host.touch();
  });
  return transfer.done;
}

// Direct UI/offscreen Port, with one acknowledged chunk in flight. No SW payload limit.
export async function exportFile(host, port, path, disconnected) {
  validateFilePath(path);
  return withTransfer(host, async signal => {
    let process, ack, timer;
    const cancel = () => { process?.close().catch(() => {}); ack?.(new Error('Download cancelled')); };
    const acknowledge = message => { if (message.kind === 'ack') ack?.(); };
    const onDisconnect = () => cancel();
    signal.addEventListener('abort', cancel);
    port.onDisconnect.addListener(onDisconnect);
    port.onMessage.addListener(acknowledge);
    let reader;
    try {
      const vm = await host.boot();
      if (signal.aborted || disconnected()) throw new Error('Download cancelled');
      process = await vm.spawn('/bin/sh', ['-c', 'test -f "$1" || { echo "Select a regular file; zip folders first" >&2; exit 1; }; exec cat -- "$1"', 'export-file', path], { user: 'root', pty: false, signal, timeout: 10000 });
      if (signal.aborted || disconnected()) throw new Error('Download cancelled');
      await process.stdin.close();
      // Drain stderr alongside stdout so errors never block the child.
      const errors = new Response(process.stderr).text().catch(error => error.message);
      reader = process.stdout.getReader();
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        for (let offset = 0; offset < value.length; offset += 192 * 1024) {
          if (signal.aborted || disconnected()) throw new Error('Download cancelled');
          await new Promise((resolve, reject) => {
            ack = error => { clearTimeout(timer); ack = null; error ? reject(error) : resolve(); };
            timer = setTimeout(() => ack?.(new Error('Download receiver timed out')), 30000);
            port.postMessage({ kind: 'chunk', data: bytesToBase64(value.subarray(offset, offset + 192 * 1024)) });
          });
        }
      }
      const end = await process.ended;
      const error = await errors;
      if (end.type !== 'exit' || end.code !== 0) throw new Error(error || 'File export failed');
      port.postMessage({ kind: 'complete' });
    } finally {
      clearTimeout(timer);
      signal.removeEventListener('abort', cancel);
      port.onDisconnect.removeListener(onDisconnect);
      port.onMessage.removeListener(acknowledge);
      reader?.releaseLock();
      await process?.close().catch(() => {});
    }
  });
}

// Stage uploads beside the destination; publish only after all bytes arrive.
export function validateUploadSize(size) {
  if (!Number.isSafeInteger(size) || size < 0 || size > SANDBOX_MAX_UPLOAD_BYTES) throw new Error('Upload files must not exceed 512 MiB');
}

export async function importFile(host, port, path, disconnected, size) {
  validateUploadSize(size);
  validateFilePath(path);
  return withTransfer(host, async signal => {
    let process, writer, pending, timer;
    let received = 0;
    const cancel = () => { pending?.reject(new Error('Upload cancelled')); void process?.close().catch(() => {}); };
    const receive = message => {
      if (!pending) return;
      const waiter = pending; pending = null; clearTimeout(timer); waiter.resolve(message);
    };
    const next = () => new Promise((resolve, reject) => {
      pending = { resolve, reject };
      timer = setTimeout(() => reject(new Error('Upload sender timed out')), 30000);
    });
    signal.addEventListener('abort', cancel);
    port.onDisconnect.addListener(cancel);
    port.onMessage.addListener(receive);
    try {
      const vm = await host.boot();
      if (signal.aborted || disconnected()) throw new Error('Upload cancelled');
      process = await vm.spawn('/bin/sh', ['-c', `tmp=$(mktemp "$1.tabpilot-upload-XXXXXX") || exit 1
trap 'rm -f -- "$tmp"' EXIT
cat > "$tmp" && ln -T -- "$tmp" "$1"`, 'import-file', path], { user: 'root', pty: false, signal });
      writer = process.stdin.getWriter();
      const errors = new Response(process.stderr).text().catch(error => error.message);
      const output = new Response(process.stdout).text().catch(() => '');
      for (;;) {
        if (signal.aborted || disconnected()) throw new Error('Upload cancelled');
        const messagePromise = next();
        port.postMessage({ kind: 'ack' });
        const message = await messagePromise;
        if (message.kind === 'end') {
          if (received !== size) throw new Error('Upload size does not match declared file size');
          break;
        }
        if (message.kind !== 'chunk' || typeof message.data !== 'string' || message.data.length > 262144) throw new Error('Invalid upload chunk');
        const chunk = base64ToBytes(message.data);
        validateUploadSize(received + chunk.length);
        if (received + chunk.length > size) throw new Error('Upload exceeds declared file size');
        await writer.write(chunk);
        received += chunk.length;
      }
      await writer.close();
      const end = await process.ended;
      const error = await errors;
      await output;
      if (end.type !== 'exit' || end.code !== 0) throw new Error(error || 'File upload failed (destination may already exist)');
      if (!await vm.sync({ timeout: 10000 })) throw new Error('File uploaded but disk sync failed');
      port.postMessage({ kind: 'complete' });
    } finally {
      clearTimeout(timer);
      signal.removeEventListener('abort', cancel);
      port.onDisconnect.removeListener(cancel);
      port.onMessage.removeListener(receive);
      writer?.releaseLock();
      await process?.close().catch(() => {});
    }
  });
}
