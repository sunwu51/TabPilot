/* global chrome */
/* eslint-disable react/prop-types */
import { useEffect, useRef, useState } from 'react';
import { sandboxRequest } from '../api/sandbox/client';
import { base64ToBytes } from '../api/sandbox/shared';
import { Card } from '@sunwu51/camel-ui';
import { UiButton, UiInput } from '../component/ui/Controls';
import { tr as L } from '../i18n';

const sizeLabel = bytes => bytes < 1024 ? `${bytes} B` : bytes < 1024 ** 2 ? `${(bytes / 1024).toFixed(1)} KiB` : `${(bytes / 1024 ** 2).toFixed(1)} MiB`;

export default function FilesPanel({ enabled }) {
  const [open, setOpen] = useState(false);
  const [path, setPath] = useState('/root');
  const [directory, setDirectory] = useState(null);
  const [selected, setSelected] = useState(null);
  const [busy, setBusy] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const mounted = useRef(true);
  const transfer = useRef(null);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; transfer.current?.cancel(); };
  }, []);

  const browse = async nextPath => {
    setBusy(true); setError(''); setNotice('');
    try {
      const result = await sandboxRequest('list_files', { path: nextPath });
      if (mounted.current) { setDirectory(result); setPath(result.path); setSelected(null); }
    } catch (error) { if (mounted.current) setError(error.message); }
    finally { if (mounted.current) setBusy(false); }
  };

  const download = async () => {
    if (!selected || downloading) return;
    setDownloading(true); setError(''); setNotice(''); setProgress(0);
    let writable, port, rejectTransfer;
    let cancelled = false;
    transfer.current = { cancel: () => { cancelled = true; rejectTransfer?.(new Error('Download cancelled')); port?.disconnect(); void writable?.abort().catch(() => {}); } };
    try {
      // Invoke the native picker during the click gesture, before any guest work.
      if (window.showSaveFilePicker) {
        let handle;
        try { handle = await window.showSaveFilePicker({ suggestedName: selected.name }); }
        catch (error) { if (!['SecurityError', 'NotSupportedError'].includes(error.name)) throw error; }
        if (cancelled) return;
        if (handle) writable = await handle.createWritable();
      }
      if (cancelled) return;
      await sandboxRequest('ensure');
      if (cancelled) return;
      port = chrome.runtime.connect({ name: 'sandbox-export' });
      const parts = [];
      let bytes = 0;
      await new Promise((resolve, reject) => {
        rejectTransfer = reject;
        let complete = false;
        port.onDisconnect.addListener(() => { if (!complete) reject(new Error(L('下载已取消或连接中断', 'Download cancelled or connection lost'))); });
        port.onMessage.addListener(message => {
          if (message.kind === 'error') { reject(new Error(message.error)); return; }
          if (message.kind === 'complete') { complete = true; resolve(); return; }
          if (message.kind !== 'chunk') return;
          void (async () => {
            const data = base64ToBytes(message.data);
            if (writable) await writable.write(data);
            else parts.push(data);
            bytes += data.length;
            if (mounted.current) setProgress(bytes);
            port.postMessage({ kind: 'ack' });
          })().catch(reject);
        });
        port.postMessage({ kind: 'export', path: selected.path });
      });
      if (cancelled) return;
      if (writable) { await writable.close(); writable = null; }
      else {
        const url = URL.createObjectURL(new Blob(parts, { type: 'application/octet-stream' }));
        const link = document.createElement('a');
        link.href = url; link.download = selected.name; link.click();
        setTimeout(() => URL.revokeObjectURL(url), 60000);
      }
      if (mounted.current) setNotice(L('文件已导出', 'File exported') + ` · ${sizeLabel(bytes)}`);
    } catch (error) {
      if (mounted.current && !cancelled && error.name !== 'AbortError') setError(error.message);
    } finally {
      port?.disconnect();
      await writable?.abort().catch(() => {});
      transfer.current = null;
      if (mounted.current) setDownloading(false);
    }
  };

  return <Card className="sandbox-card sandbox-files" aria-label={L('文件导出', 'Export files')}>
    <div className="sandbox-files-header"><div><h2>{L('文件导出', 'Export files')}</h2><p className="sandbox-muted">{L('浏览沙盒文件，选择单个文件下载。文件夹请先在终端打包为 zip。', 'Browse sandbox files and download a single file. Zip folders in the terminal first.')}</p></div><UiButton disabled={!enabled || busy || downloading} onClick={() => { setOpen(!open); if (!open) void browse(path); }}>{open ? L('收起', 'Collapse') : L('浏览文件', 'Browse files')}</UiButton></div>
    {error && <p className="sandbox-ports-error" role="alert">{error}</p>}
    {notice && <p className="sandbox-notice" role="status">{notice}</p>}
    {open && <>
      <form className="sandbox-file-path" onSubmit={event => { event.preventDefault(); void browse(path); }}><UiInput size="sm" ariaLabel={L('目录路径', 'Directory path')} value={path} onChange={setPath} /><UiButton type="submit" disabled={busy || downloading}>{busy ? L('读取中…', 'Loading…') : L('前往', 'Go')}</UiButton><UiButton disabled={busy || downloading || !directory || directory.path === '/'} onClick={() => browse(directory.path.slice(0, directory.path.lastIndexOf('/')) || '/')}>{L('上级', 'Up')}</UiButton></form>
      <div className="sandbox-file-list" aria-busy={busy}>
        {directory?.entries.map(entry => <div className={'sandbox-file-row' + (selected?.path === entry.path ? ' is-selected' : '')} key={entry.path}><span aria-hidden="true">{entry.type === 'directory' ? '▸' : '·'}</span><button className="sandbox-file-name" disabled={busy || downloading || entry.type === 'special'} onClick={() => entry.type === 'directory' ? browse(entry.path) : setSelected(entry)} title={entry.name}>{entry.name}{entry.type === 'directory' ? '/' : ''}</button><span>{entry.type === 'file' ? sizeLabel(entry.size) : entry.type === 'directory' ? L('文件夹', 'Folder') : L('特殊文件', 'Special file')}</span></div>)}
        {directory?.entries.length === 0 && <p className="sandbox-empty">{L('空文件夹', 'Empty folder')}</p>}
      </div>
      <div className="sandbox-file-footer"><span>{downloading ? L('已传输', 'Transferred') + ' ' + sizeLabel(progress) : selected?.name || L('请选择一个文件', 'Select a file')}</span>{downloading ? <UiButton onClick={() => transfer.current?.cancel()}>{L('取消下载', 'Cancel download')}</UiButton> : <UiButton variant="primary" disabled={!selected || busy || !enabled} onClick={download}>{L('下载选中文件', 'Download selected file')}</UiButton>}</div>
    </>}
  </Card>;
}
