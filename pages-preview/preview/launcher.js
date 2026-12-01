/* global TabPilotPreview */
(async () => {
  const status = document.getElementById('status');
  try {
    if (!window.TabPilotPreview) throw new Error('Open a fresh preview link from TabPilot. 请从 TabPilot 重新打开预览。');
    status.textContent = 'Preparing preview worker… / 正在准备预览代理…';
    await navigator.serviceWorker.register(TabPilotPreview.base + 'sw.js?v=4', { scope: TabPilotPreview.base, updateViaCache: 'none' });
    await navigator.serviceWorker.ready;
    if (!navigator.serviceWorker.controller) await new Promise(resolve => navigator.serviceWorker.addEventListener('controllerchange', resolve, { once: true }));
    navigator.serviceWorker.controller.postMessage({ kind: 'tabpilot-route', session: TabPilotPreview.session, port: TabPilotPreview.port });
    await TabPilotPreview.ready;
    status.textContent = 'Opening sandbox website… / 正在打开沙盒网站…';
    location.replace(TabPilotPreview.route(TabPilotPreview.port, TabPilotPreview.path));
  } catch (error) { status.textContent = error.message; }
})();
