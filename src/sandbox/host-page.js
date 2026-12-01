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
      case 'configure': return host.configure(message.settings);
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
