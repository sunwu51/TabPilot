/* global chrome */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import '@xterm/xterm/css/xterm.css';
import { attachSandboxPty, sandboxRequest, sandboxStatus } from '../api/sandbox/client';
import { SANDBOX_DEFAULT_SETTINGS } from '../api/sandbox/shared';
import './webshell.css';

function App() {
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
  const text = { loading: '读取状态中', stopped: '已关机', booting: '正在开机', running: '运行中', stopping: '正在关机', error: '需要处理' };

  const refresh = useCallback(async (includeSettings = false) => {
    const next = await sandboxStatus();
    if (!mounted.current) return next;
    setStatus(next);
    if (includeSettings) setSettings(next.settings);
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

  async function action(fn) {
    setBusy(true); setError(''); setNotice('');
    try { await fn(); await refresh(); }
    catch (e) { setError(e.message); }
    finally { setBusy(false); }
  }

  const save = () => action(async () => {
    const result = await sandboxRequest('save_settings', { settings });
    setSettings(result.settings);
    setNotice('设置已保存');
    if (result.settings.enabled && supported) await connect();
  });
  const shutdown = () => action(async () => {
    connection.current?.close(); connection.current = null;
    await sandboxRequest('shutdown');
    setNotice('已同步磁盘并关机');
  });
  const reset = () => action(async () => {
    connection.current?.close(); connection.current = null;
    await sandboxRequest('destroy', { confirm: 'DELETE_SANDBOX_DATA' });
    setResetConfirm(false); setSelectedTask(null); terminal.current.reset();
    setNotice('沙盒磁盘已清空，下次开机创建全新 Alpine 环境');
  });
  const active = status.activeTasks > 0 || status.terminals > 0 || status.state === 'booting';

  return <main className="sandbox-app">
    <header className="sandbox-header"><div><div className="sandbox-eyebrow">TABPILOT / LOCAL LINUX</div><h1>Linux 沙盒</h1><p>一台保存在浏览器里的 Alpine Linux，供你和助手共同使用。</p></div><span className={`sandbox-badge ${status.state === 'running' ? 'is-running' : ''}`}>{text[status.state] || status.state}</span></header>
    {!supported && <div className="sandbox-alert" role="alert">需要 Chrome / Edge 137+，并启用 WebAssembly JSPI。请升级浏览器后重试。</div>}
    {error && <div className="sandbox-alert" role="alert">{error}</div>}
    {status.error && status.error !== error && <div className="sandbox-alert" role="alert">{status.error}</div>}
    {notice && <div className="sandbox-notice" role="status">{notice}</div>}
    <div className="sandbox-layout"><section className="sandbox-terminal-card" aria-label="Linux 终端">
      <div className="sandbox-terminal-toolbar"><span>root@tabpilot <span className="sandbox-dim">· 共享终端</span></span><div><button onClick={() => action(connect)} disabled={busy || !status.settings?.enabled || !supported}>打开 / 重连终端</button><button onClick={shutdown} disabled={busy || ['stopped', 'loading'].includes(status.state)}>同步并关机</button></div></div>
      <div className="sandbox-terminal" ref={terminalEl} />
      <footer>{status.state === 'booting' ? `开机中 · ${status.progress?.stage || '加载内核与磁盘'}` : '关闭本页后命令继续；重新打开可连接同一终端。无连接且无任务闲置 10 分钟后自动关机。'}</footer>
    </section><aside className="sandbox-sidebar">
      <section className="sandbox-card"><h2>沙盒设置</h2><label className="sandbox-check"><input type="checkbox" checked={settings.enabled} onChange={e => setSettings({ ...settings, enabled: e.target.checked })} disabled={busy || !supported} />启用 Linux 沙盒</label><p className="sandbox-muted">Alpine · 单核 · 256 MB 内存 · 2 GB 数据盘</p>
        <label className="sandbox-check"><input type="checkbox" checked={settings.networkEnabled} onChange={e => setSettings({ ...settings, networkEnabled: e.target.checked })} disabled={busy} />允许沙盒访问网络</label>
        <label className="sandbox-field">Wisp 代理地址<input type="url" placeholder="wss://your-proxy.example/wisp/" value={settings.wispUrl} onChange={e => setSettings({ ...settings, wispUrl: e.target.value })} disabled={busy} /></label>
        <p className="sandbox-muted">网络默认关闭。启用后流量经过你填写的代理，中继可见连接目标和未加密内容。安装软件需要联网。</p>
        <button className="sandbox-primary" onClick={save} disabled={busy || active}>保存设置</button>{active && <p className="sandbox-muted">先关机再修改设置。</p>}
      </section>
      <section className="sandbox-card"><h2>数据与运行</h2><p className="sandbox-muted">已同步的系统改动和文件会跨浏览器重启保留。异常断电可能丢失未同步写入。手动关机会取消运行中的命令。</p><p className="sandbox-muted">Agent 的执行、读写文件需审批。首版不向外部 MCP 和定时任务开放。</p><a href={chrome.runtime.getURL('sandbox/NOTICE.txt')} target="_blank" rel="noreferrer">开源组件与许可 ↗</a>
        {resetConfirm ? <div className="sandbox-reset"><p>永久删除整个 Linux 磁盘及所有已安装软件、文件？</p><button className="sandbox-danger" onClick={reset} disabled={busy}>确认清空全部数据</button><button onClick={() => setResetConfirm(false)}>取消</button></div> : <button className="sandbox-danger" onClick={() => setResetConfirm(true)} disabled={busy}>恢复出厂设置…</button>}
      </section>
    </aside></div>
    <section className="sandbox-card sandbox-tasks"><h2>最近的 Agent 任务 <span className="sandbox-muted">{status.activeTasks || 0} 个运行中</span></h2><p className="sandbox-muted">最近 20 个任务的结果保留到关机。页面关闭后可在这里找回执行结果。</p>
      {!status.tasks?.length && <p className="sandbox-empty">暂无任务。启用后可让助手使用 sandbox 工具执行命令。</p>}
      {status.tasks?.map(task => <div className="sandbox-task" key={task.requestId}><div><strong>{task.operation}</strong><code>{task.requestId}</code></div><span>{task.state}</span><button onClick={() => action(async () => { const result = await sandboxRequest('task', { requestId: task.requestId }); setSelectedTask(result.task); })}>查看结果</button>{['queued', 'running'].includes(task.state) && <button onClick={() => action(() => sandboxRequest('cancel', { requestId: task.requestId }))}>取消任务</button>}</div>)}
      {selectedTask && <div className="sandbox-result"><button onClick={() => setSelectedTask(null)}>收起结果</button><pre>{JSON.stringify(selectedTask, null, 2)}</pre></div>}
    </section>
  </main>;
}

createRoot(document.getElementById('root')).render(<App />);
