import { guestHttp } from './previewHttp';
import { attachPagesPreview } from './pagesHost';
import { listFiles, exportFile, importFile } from './files';
import { bridgeGuestWebSocket } from './guestWebSocket';
/* global chrome */
import { SandboxController } from './controller';

const host = new SandboxController({
  assetUrl: path => chrome.runtime.getURL(path),
  loadSdk: () => import(/* @vite-ignore */ chrome.runtime.getURL('sandbox/unkernel-web.mjs')),
  onIdle: () => chrome.runtime.sendMessage({ type: 'sandbox_manager', action: 'idle_shutdown' })
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.type !== 'sandbox_host') return false;
  if (sender.id !== chrome.runtime.id || sender.url !== chrome.runtime.getURL('service_worker.js')) {
    sendResponse({ error: 'Sandbox host only accepts commands from its service worker' });
    return false;
  }
  Promise.resolve().then(() => {
    switch (message.action) {
      case 'http': return guestHttp(host, message);
      case 'configure': return host.configure(message.settings);
      case 'ports': return host.scanPorts();
      case 'list_files': return listFiles(host, message.path);
      case 'status': return host.status();
      case 'submit': return host.submit(message.operation, message.args, message.requestId);
      case 'task': return host.getTask(message.requestId);
      case 'cancel': return host.cancel(message.requestId);
      case 'shutdown': return host.shutdown();
      case 'idle_shutdown': return host.shutdown({ idle: true });
      case 'destroy': return host.shutdown({ destroy: true });
      default: throw new Error('Unknown sandbox host action');
    }
  }).then(sendResponse, error => sendResponse({ error: error.message }));
  return true;
});

chrome.runtime.onConnect.addListener(port => {
  if (port.name === 'sandbox-pages-preview') {
    if (port.sender?.id !== chrome.runtime.id || port.sender?.url !== chrome.runtime.getURL('service_worker.js')) { port.disconnect(); return; }
    attachPagesPreview(host, port);
    return;
  }
  if (['sandbox-export', 'sandbox-import'].includes(port.name)) {
    if (port.sender?.id !== chrome.runtime.id || port.sender?.url !== chrome.runtime.getURL('webshell.html')) { port.disconnect(); return; }
    let started = false, disconnected = false;
    port.onDisconnect.addListener(() => { disconnected = true; });
    port.onMessage.addListener(message => {
      if (message.kind !== (port.name === 'sandbox-import' ? 'import' : 'export') || started) return;
      started = true;
      (port.name === 'sandbox-import' ? importFile : exportFile)(host, port, message.path, () => disconnected, message.size)
        .catch(error => { try { if (!disconnected) port.postMessage({ kind: 'error', error: error.message }); } catch { /* Page closed. */ } })
        .finally(() => port.disconnect());
    });
    return;
  }
  if (['sandbox-preview-lease', 'sandbox-preview-ws'].includes(port.name)) {
    if (port.sender?.id !== chrome.runtime.id || port.sender?.url?.split(/[?#]/)[0] !== chrome.runtime.getURL('sandbox-preview.html') || port.sender?.origin === 'null') { port.disconnect(); return; }
    if (host.previews.size >= 32) { port.disconnect(); return; }
    const abort = new AbortController();
    const lease = { abort: () => { abort.abort(); port.disconnect(); } };
    host.previews.add(lease);
    host.touch();
    let connected = false;
    port.onMessage.addListener(message => {
      if (message.kind !== 'connect' || connected || port.name !== 'sandbox-preview-ws') return;
      connected = true;
      host.boot().then(vm => bridgeGuestWebSocket(vm, message.port, message, port, abort.signal))
        .catch(error => { try { port.postMessage({ kind: 'error', error: error.message }); } catch { /* Closed. */ } })
        .finally(() => port.disconnect());
    });
    port.onDisconnect.addListener(() => { abort.abort(); host.previews.delete(lease); host.touch(); });
    return;
  }
  if (port.name !== 'sandbox-pty') return;
  if (port.sender?.id !== chrome.runtime.id || port.sender?.url !== chrome.runtime.getURL('webshell.html')) { port.disconnect(); return; }
  let attached = false;
  const fail = error => { try { port.postMessage({ kind: 'error', error: error.message }); } catch { /* Disconnected. */ } };
  port.onMessage.addListener(message => {
    Promise.resolve().then(async () => {
      if (message.kind === 'attach' && !attached) {
        attached = true;
        host.terminalResize(message.cols, message.rows);
        await host.attach(port, message.cols, message.rows);
      } else if (attached && message.kind === 'in') await host.terminalInput(message.data);
      else if (attached && message.kind === 'resize') host.terminalResize(message.cols, message.rows);
    }).catch(fail);
  });
  port.onDisconnect.addListener(() => host.detach(port));
});

setInterval(() => host.checkIdle().catch(console.error), 30000);
