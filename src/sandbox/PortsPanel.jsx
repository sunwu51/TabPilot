/* global chrome */
/* eslint-disable react/prop-types */
import { useCallback, useEffect, useRef, useState } from 'react';
import { sandboxRequest } from '../api/sandbox/client';
import { tr as L } from '../i18n';
import { previewRoute } from './previewProtocol';

const SERVICES = { 22: 'SSH', 80: 'HTTP', 443: 'HTTPS', 3000: 'Dev server', 5173: 'Vite', 5432: 'PostgreSQL', 6379: 'Redis', 8000: 'HTTP', 8080: 'HTTP', 8888: 'Jupyter' };
const valid = value => Number.isInteger(value) && value > 0 && value <= 65535;
const urlFor = port => chrome.runtime.getURL('sandbox-preview.html' + previewRoute(port));

// All discovered TCP listeners appear; only HTTP / WebSocket services can be previewed.
export default function PortsPanel({ running, enabled }) {
  const [ports, setPorts] = useState([]);
  const [manual, setManual] = useState([]);
  const [input, setInput] = useState('');
  const [auto, setAuto] = useState(true);
  const [scanning, setScanning] = useState(false);
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(null);
  const mounted = useRef(false);
  const pending = useRef(false);
  const active = useRef(running);
  active.current = running;
  const scan = useCallback(async () => {
    if (!active.current || pending.current) return;
    pending.current = true;
    setScanning(true);
    try {
      const result = await sandboxRequest('ports');
      if (mounted.current && active.current) { setPorts(result.ports); setError(''); }
    } catch (error) { if (mounted.current) setError(error.message); }
    finally { pending.current = false; if (mounted.current) setScanning(false); }
  }, []);
  useEffect(() => {
    mounted.current = true;
    chrome.storage.local.get({ sandboxPreviewPorts: [] }).then(({ sandboxPreviewPorts }) => {
      if (mounted.current) setManual(Array.isArray(sandboxPreviewPorts) ? [...new Set(sandboxPreviewPorts.filter(valid))].slice(0, 32) : []);
    }).catch(error => { if (mounted.current) setError(error.message); });
    return () => { mounted.current = false; };
  }, []);
  useEffect(() => {
    if (!running) { setPorts([]); return; }
    void scan();
    if (!auto) return;
    const timer = setInterval(scan, 4000);
    return () => clearInterval(timer);
  }, [running, auto, scan]);
  const saveManual = async next => {
    try { await chrome.storage.local.set({ sandboxPreviewPorts: next }); setManual(next); setError(''); }
    catch (error) { setError(error.message); }
  };
  const add = async event => {
    event.preventDefault();
    const port = Number(input);
    if (!valid(port)) { setError(L('请输入 1–65535 的端口号', 'Enter a port from 1 to 65535')); return; }
    if (manual.length >= 32 && !manual.includes(port)) { setError(L('最多保存 32 个端口', 'Save up to 32 ports')); return; }
    await saveManual([...new Set([...manual, port])].sort((a,b) => a-b));
    setInput('');
  };
  const copy = async port => {
    try { const { url } = await sandboxRequest('pages_preview', { port }); await navigator.clipboard.writeText(url); setCopied(port); setError(''); }
    catch (error) { setError(error.message); }
  };
  const rows = [...new Set([...ports.map(item => item.port), ...manual])].sort((a,b) => a-b);
  return <section className="sandbox-card sandbox-ports" aria-label={L('端口与服务', 'Ports and services')}>
    <div className="sandbox-ports-header"><div><h2>{L('端口与服务', 'Ports and services')} <span className="sandbox-port-count">{ports.length}</span></h2><p>{L('自动发现沙盒中监听的 TCP 服务', 'Discover TCP services listening inside the sandbox')}</p></div><div className="sandbox-ports-controls"><label><input type="checkbox" checked={auto} onChange={event => setAuto(event.target.checked)} />{L('自动刷新', 'Auto refresh')}</label><button onClick={scan} disabled={!running || scanning}>{scanning ? L('扫描中…', 'Scanning…') : L('刷新', 'Refresh')}</button></div></div>
    {error && <p className="sandbox-ports-error" role="alert">{error}</p>}
    {!rows.length && <div className="sandbox-ports-empty"><span className="sandbox-port-empty-icon" aria-hidden="true">⇄</span><strong>{running ? L('等待服务启动', 'Waiting for a service') : L('沙盒尚未运行', 'Sandbox is not running')}</strong><p>{running ? L('在终端启动 HTTP 服务后，端口会自动出现在这里。', 'Start an HTTP service in the terminal. Its port will appear here automatically.') : L('启动沙盒后自动发现监听端口。', 'Listening ports will appear when the sandbox starts.')}</p></div>}
    <div className="sandbox-port-list">{rows.map(port => {
      const info = ports.find(item => item.port === port);
      return <div className="sandbox-port-row" key={port}><span className={'sandbox-port-dot' + (info ? ' is-live' : '')} aria-hidden="true" /><div className="sandbox-port-info"><div><code>:{port}</code>{SERVICES[port] && <span className="sandbox-port-service">{SERVICES[port]}</span>}<span className="sandbox-port-state">{info ? L('监听中', 'Listening') : L('未检测到监听', 'Not detected')}</span></div><span className="sandbox-port-address">{info ? info.bindings.map(binding => binding.family === 'IPv6' ? '[' + binding.address + ']' : binding.address).join(' · ') : L('手动保存的端口', 'Manually saved port')}</span></div><div className="sandbox-port-actions"><button onClick={() => copy(port)} disabled={!enabled}>{copied === port ? L('已复制', 'Copied') : L('复制链接', 'Copy link')}</button><a className={'sandbox-port-open' + (!enabled ? ' is-disabled' : '')} href={enabled ? urlFor(port) : undefined} target="_blank" rel="noreferrer" aria-disabled={!enabled}>{L('打开', 'Open')} <span aria-hidden="true">↗</span></a>{manual.includes(port) && <button className="sandbox-port-remove" aria-label={L('移除保存的端口', 'Remove saved port') + ' ' + port} onClick={() => saveManual(manual.filter(value => value !== port))}>×</button>}</div></div>;
    })}</div>
    <details className="sandbox-port-manual"><summary>{L('本地备用预览', 'Local fallback preview')}</summary>{rows.map(port => <p key={port}><a href={chrome.runtime.getURL('sandbox-preview.html?local=1' + previewRoute(port))} target="_blank" rel="noreferrer">:{port} ↗</a></p>)}</details>
    <details className="sandbox-port-manual"><summary>{L('手动添加端口', 'Add a port manually')}</summary><form onSubmit={add}><input type="number" min="1" max="65535" placeholder="8080" aria-label={L('端口号', 'Port number')} value={input} onChange={event => setInput(event.target.value)} /><button type="submit">{L('添加', 'Add')}</button></form></details>
    <p className="sandbox-ports-note">{L('HTTP / WebSocket 通过预览链接访问；SSH、数据库等 TCP 服务仅显示监听状态。预览打开时沙盒保持唤醒。', 'Use preview links for HTTP / WebSocket. Other TCP services such as SSH and databases are listed for reference. An open preview keeps the sandbox awake.')}</p>
  </section>;
}
