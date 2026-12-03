import PortsPanel from './PortsPanel';
import FilesPanel from './FilesPanel';
/* global chrome */
/* eslint-disable react-refresh/only-export-components -- Standalone extension page entry point. */
import { useCallback, useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import '@xterm/xterm/css/xterm.css';
import { attachSandboxPty, sandboxRequest, sandboxStatus } from '../api/sandbox/client';
import { SANDBOX_DEFAULT_SETTINGS, SANDBOX_DISTROS, SANDBOX_MEMORY_OPTIONS } from '../api/sandbox/shared';
import './webshell.css';
import { LocaleProvider, useI18n, tr as L } from '../i18n';
import { Badge, Card, Checkbox } from '@sunwu51/camel-ui';
import { UiButton, UiInput, UiSelect } from '../component/ui/Controls';
import { WISP_PRESETS } from '../api/sandbox/shared';
import { isVlessLink, parseVlessLink } from '../api/sandbox/vless';

function App() {
  const { locale } = useI18n();
  const [wispPreset, setWispPreset] = useState('mercury');
  const [settings, setSettings] = useState({ ...SANDBOX_DEFAULT_SETTINGS });
  const [status, setStatus] = useState({ state: 'loading', tasks: [] });
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [supported, setSupported] = useState(true);
  const [resetConfirm, setResetConfirm] = useState(false);
  const [selectedTask, setSelectedTask] = useState(null);
  const terminalEl = useRef();
  const terminal = useRef();
  const connection = useRef();
  const connecting = useRef(false);
  const mounted = useRef(true);
  const text = { loading: L("读取状态中", "Loading"), stopped: L("已关机", "Stopped"), booting: L("正在开机", "Booting"), running: L("运行中", "Running"), stopping: L("正在关机", "Shutting down"), error: L("需要处理", "Needs attention") };

  const refresh = useCallback(async (includeSettings = false) => {
    const next = await sandboxStatus();
    if (!mounted.current) return next;
    setStatus(next);
    if (includeSettings) {
      setSettings(next.settings);
      setWispPreset(Object.keys(WISP_PRESETS).find(key => WISP_PRESETS[key] === next.settings.wispUrl) || (next.settings.wispUrl ? 'custom' : 'mercury'));
    }
    return next;
  }, []);

  const connect = useCallback(async () => {
    if (connecting.current) return;
    connecting.current = true;
    connection.current?.close();
    connection.current = null;
    setError('');
    try {
      terminal.current.reset();
      const port = await attachSandboxPty({
        cols: terminal.current.cols, rows: terminal.current.rows,
        onData: data => terminal.current?.write(data),
        onState: message => { setStatus(previous => ({ ...previous, state: message.state, progress: message.progress })); },
        onError: message => { setError(message); connection.current?.close(); connection.current = null; }
      });
      if (!mounted.current) port.close();
      else { connection.current = port; terminal.current.focus(); }
    } catch (e) { setError(e.message); }
    finally { connecting.current = false; }
  }, []);

  useEffect(() => {
    mounted.current = true;
    const term = terminal.current = new Terminal({ cursorBlink: true, fontSize: 14, fontFamily: '"SFMono-Regular", Consolas, monospace', scrollback: 3000, theme: { background: '#11151d', foreground: '#e1e7ef', cursor: '#91b4ff', selectionBackground: '#394969' } });
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(terminalEl.current);
    fit.fit();
    term.onData(data => connection.current?.write(data));
    term.onResize(({ cols, rows }) => connection.current?.resize(cols, rows));
    const observer = new ResizeObserver(() => fit.fit());
    observer.observe(terminalEl.current);
    const ok = typeof WebAssembly.Suspending === 'function' && typeof WebAssembly.promising === 'function';
    setSupported(ok);
    refresh(true).then(next => { if (next.settings.enabled && ok && mounted.current) void connect(); }).catch(e => setError(e.message));
    const timer = setInterval(() => refresh().catch(e => setError(e.message)), 2000);
    return () => { mounted.current = false; clearInterval(timer); observer.disconnect(); connection.current?.close(); term.dispose(); };
  }, [connect, refresh]);

  useEffect(() => { document.documentElement.lang = locale; document.title = L('Linux 沙盒 · TabPilot', 'Linux sandbox · TabPilot'); }, [locale]);

  async function action(fn) {
    setBusy(true); setError(''); setNotice('');
    try { await fn(); await refresh(); }
    catch (e) { setError(e.message); }
    finally { setBusy(false); }
  }

  const save = () => action(async () => {
    const result = await sandboxRequest('save_settings', { settings: { ...settings, wispUrl: WISP_PRESETS[wispPreset] || settings.wispUrl } });
    setSettings(result.settings);
    setNotice(L("设置已保存", "Settings saved"));
    if (result.settings.enabled && supported) await connect();
  });
  const shutdown = () => action(async () => {
    connection.current?.close(); connection.current = null;
    await sandboxRequest('shutdown');
    setNotice(L("已同步磁盘并关机", "Disk synced and sandbox shut down"));
  });
  const reset = () => action(async () => {
    connection.current?.close(); connection.current = null;
    await sandboxRequest('destroy', { confirm: 'DELETE_SANDBOX_DATA' });
    setResetConfirm(false); setSelectedTask(null); terminal.current.reset();
    setNotice(L("Alpine 和 Debian 磁盘已清空，下次开机创建全新环境", "Alpine and Debian disks cleared. The next boot creates a fresh environment."));
  });
  const active = status.activeTasks > 0 || status.runningJobs > 0 || status.terminals > 0 || status.previews > 0 || status.transfers > 0 || status.state === 'booting';
  const imageProgress = status.state === 'booting' && ['download-image', 'verify-image'].includes(status.progress?.stage) ? status.progress : null;
  const imagePercent = imageProgress ? Math.min(100, Math.floor(imageProgress.loaded / imageProgress.total * 100)) : 0;
  const progressText = imageProgress ? `${SANDBOX_DISTROS[imageProgress.distro]} · ${imageProgress.stage === 'verify-image' ? L('校验镜像中', 'Verifying image') : L('首次下载镜像', 'Downloading image for first use')} · ${imagePercent}%` : status.progress?.stage || L('加载内核与磁盘', 'Loading kernel and disk');

  const distroOptions = Object.entries(SANDBOX_DISTROS).map(([value, label]) => ({ value, label }));
  const memoryOptions = SANDBOX_MEMORY_OPTIONS.map(value => ({ value, label: `${value} MiB` }));
  let vlessWarnings = [];
  if (isVlessLink(settings.wispUrl)) { try { vlessWarnings = parseVlessLink(settings.wispUrl).warnings; } catch { /* save reports the error */ } }
  const wispOptions = [
    { value: 'mercury', label: `Mercury Workshop (${L('公开', 'public')})` },
    { value: 'anura', label: `Anura (${L('公开', 'public')})` },
    { value: 'custom', label: L('自定义服务器', 'Custom server') }
  ];

  return <main className="sandbox-app">
    <header className="sandbox-header"><div><div className="sandbox-eyebrow">TABPILOT / LOCAL LINUX</div><h1>{L("Linux 沙盒", "Linux sandbox")}</h1><p>{L("一台保存在浏览器里的 Linux，供你和助手共同使用。", "A local Linux shared by you and your assistant.")}</p></div><Badge variant={status.state === 'running' ? 'success' : status.state === 'error' ? 'danger' : 'neutral'}>{text[status.state] || status.state}</Badge></header>
    {!supported && <div className="sandbox-alert" role="alert">{L("需要 Chrome / Edge 137+，并启用 WebAssembly JSPI。请升级浏览器后重试。", "Requires Chrome or Edge 137+ with WebAssembly JSPI.")}</div>}
    {error && <div className="sandbox-alert" role="alert">{error}</div>}
    {status.error && status.error !== error && <div className="sandbox-alert" role="alert">{status.error}</div>}
    {notice && <div className="sandbox-notice" role="status">{notice}</div>}
    {imageProgress && <div className="sandbox-notice" role="status"><span>{progressText}</span><progress aria-label={L('系统镜像下载进度', 'System image download progress')} value={imageProgress.loaded} max={imageProgress.total} /></div>}
    <div className="sandbox-layout"><div className="sandbox-workspace"><section className="sandbox-terminal-card" aria-label={L('Linux 终端', 'Linux terminal')}>
      <div className="sandbox-terminal-toolbar"><span>root@tabpilot <span className="sandbox-dim">{L("· 共享终端", "· Shared terminal")}</span></span><div className="sandbox-actions"><UiButton onClick={() => action(connect)} disabled={busy || !status.settings?.enabled || !supported}>{L("打开 / 重连终端", "Open / reconnect terminal")}</UiButton><UiButton onClick={shutdown} disabled={busy || ['stopped', 'loading'].includes(status.state)}>{L("同步并关机", "Sync and shut down")}</UiButton></div></div>
      <div className="sandbox-terminal" ref={terminalEl} />
      <footer>{status.state === 'booting' ? `${L('开机中', 'Booting')} · ${progressText}` : L("关闭本页后命令继续；重新打开可连接同一终端。无连接且无任务闲置 10 分钟后自动关机。", "Commands continue after this page closes. Reopen to reconnect. Shuts down after 10 idle minutes without activity.")}</footer>
    </section><PortsPanel running={status.state === 'running'} enabled={!!status.settings?.enabled} /><FilesPanel key={status.settings?.distro} enabled={!!status.settings?.enabled} /></div><aside className="sandbox-sidebar">
      <Card className="sandbox-card"><h2>{L("沙盒设置", "Sandbox settings")}</h2><div className="sandbox-stack">
        <Checkbox isSelected={settings.enabled} onChange={enabled => setSettings({ ...settings, enabled })} isDisabled={busy || !supported}>{L("启用 Linux 沙盒", "Enable Linux sandbox")}</Checkbox>
        <p className="sandbox-muted">{L('单核 · 每个镜像独立 2 GiB 数据盘', '1 CPU · Separate 2 GiB disk per image')}</p>
        <UiSelect label={L('系统镜像', 'System image')} value={settings.distro} options={distroOptions} onChange={distro => setSettings({ ...settings, distro })} />
        <UiSelect label={L('内存规格', 'Memory size')} value={settings.memoryMiB} options={memoryOptions} onChange={memoryMiB => setSettings({ ...settings, memoryMiB })} />
        <p className="sandbox-muted">{L('关机后可更换镜像或内存，保存后下次启动生效。Alpine / Debian 各自保留文件和 Skills；内存调整不影响磁盘。', 'Change image or memory after shutdown, then save for the next boot. Alpine and Debian retain separate files and Skills. Memory changes preserve disk data.')}</p>
        <p className="sandbox-muted">{L('首次使用镜像需联网下载并校验：Alpine 约 4 MB，Debian 约 78 MB。缓存后可离线启动；镜像下载独立于下方的沙盒联网开关。', 'Images download and verify on first use: Alpine about 4 MB, Debian about 78 MB. Cached images work offline. Image downloads are independent of guest network access below.')}</p>
        <Checkbox isSelected={settings.networkEnabled} onChange={networkEnabled => setSettings({ ...settings, networkEnabled })} isDisabled={busy}>{L("允许沙盒访问网络", "Allow network access")}</Checkbox>
        <UiSelect label={L('网络代理', 'Network proxy')} value={wispPreset} options={wispOptions} onChange={setWispPreset} />
        {wispPreset === 'custom' && <UiInput type="text" label={L('Wisp 地址或 VLESS 链接', 'Wisp URL or VLESS link')} placeholder="wss://your-proxy.example/wisp/  |  vless://uuid@host:443?type=ws&security=tls&path=/ws" value={settings.wispUrl} onChange={wispUrl => setSettings({ ...settings, wispUrl })} />}
        {wispPreset === 'custom' && vlessWarnings.map(warning => <p key={warning} className="sandbox-muted">{warning}</p>)}
        <p className="sandbox-muted">{L("网络默认关闭。启用后流量经过你填写的代理（Wisp 或 VLESS+WebSocket+TLS），中继可见连接目标和未加密内容。VLESS 链接含 UUID，等同密码。安装软件需要联网。", "Network is off by default. The selected proxy (Wisp, or VLESS over WebSocket+TLS) can see destinations and unencrypted data. A VLESS link contains a UUID that acts like a password. Installing packages requires networking.")}</p>
        <UiButton variant="primary" onClick={save} disabled={busy || active}>{L("保存设置", "Save settings")}</UiButton>{active && <p className="sandbox-muted">{L("先关机再修改设置。", "Shut down before changing settings.")}</p>}
      </div></Card>
      <Card className="sandbox-card"><h2>{L("数据与运行", "Data and runtime")}</h2><div className="sandbox-stack"><p className="sandbox-muted">{L("已同步的系统改动和文件会跨浏览器重启保留。异常断电可能丢失未同步写入。手动关机会取消运行中的命令。", "Synced files survive browser restarts. Abrupt shutdown may lose unsynced writes. Manual shutdown cancels running commands.")}</p><p className="sandbox-muted">{L("Agent 调用沙盒工具无需审批。暂不支持外部 MCP 和定时任务。", "Agent tools run without approval inside the sandbox. External MCP and scheduled tasks are unavailable.")}</p><a href={chrome.runtime.getURL('sandbox/NOTICE.txt')} target="_blank" rel="noreferrer">{L("开源组件与许可 ↗", "Open source and licenses ↗")}</a>
        {resetConfirm ? <div className="sandbox-reset"><p>{L("永久删除 Alpine 和 Debian 两套磁盘及所有软件、文件？两套环境中保存的 Skills 也会消失。", "Permanently delete both Alpine and Debian disks, installed packages, files and Skills?")}</p><div className="sandbox-actions"><UiButton variant="danger" onClick={reset} disabled={busy}>{L("确认清空全部数据", "Delete all sandbox data")}</UiButton><UiButton onClick={() => setResetConfirm(false)}>{L("取消", "Cancel")}</UiButton></div></div> : <UiButton variant="danger" onClick={() => setResetConfirm(true)} disabled={busy}>{L("恢复出厂设置…", "Factory reset…")}</UiButton>}
      </div></Card>

    </aside></div>
    <Card className="sandbox-card sandbox-tasks"><h2>{L('最近的 Agent 任务', 'Recent Agent tasks')} <span className="sandbox-muted">{status.activeTasks || 0} {L('个运行中', 'running')}</span></h2><p className="sandbox-muted">{L("最近 20 个任务的结果保留到关机。页面关闭后可在这里找回执行结果。", "Results for the last 20 tasks are kept until shutdown. Find them here after reopening the page.")}</p>
      {!status.tasks?.length && <p className="sandbox-empty">{L("暂无任务。启用后可让助手使用 sandbox 工具执行命令。", "No tasks yet. Enable the sandbox and ask the assistant to use its tools.")}</p>}
      {status.tasks?.map(task => <div className="sandbox-task" key={task.requestId}><div><strong>{task.operation}</strong><code>{task.requestId}</code></div><Badge variant={task.state === 'completed' ? 'success' : task.state === 'failed' ? 'danger' : 'neutral'}>{task.state}</Badge><UiButton onClick={() => action(async () => { const result = await sandboxRequest('task', { requestId: task.requestId }); setSelectedTask(result.task); })}>{L("查看结果", "View result")}</UiButton>{['queued', 'running'].includes(task.state) && <UiButton onClick={() => action(() => sandboxRequest('cancel', { requestId: task.requestId }))}>{L("取消任务", "Cancel task")}</UiButton>}</div>)}
      {selectedTask && <div className="sandbox-result"><UiButton onClick={() => setSelectedTask(null)}>{L("收起结果", "Hide result")}</UiButton><pre>{JSON.stringify(selectedTask, null, 2)}</pre></div>}
    </Card>
  </main>;
}

createRoot(document.getElementById('root')).render(<LocaleProvider><App /></LocaleProvider>);
