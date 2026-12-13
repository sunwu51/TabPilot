/* eslint-disable react/prop-types */
import { useEffect, useRef, useState } from "react";
import { Button, Input } from "@sunwu51/camel-ui";
import { fetchModelIds, modelsUrl } from "../api/llm/core/modelProviders";
import { tr } from "../i18n";

export default function ModelImport({ apiType, baseUrl, apiKey, existing, model, onModel, onSave, saving }) {
  const [ids, setIds] = useState(null);
  const [selected, setSelected] = useState(new Set());
  const [query, setQuery] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const request = useRef(null);
  const search = useRef(null);
  useEffect(() => {
    if (ids) search.current?.focus();
  }, [ids]);

  useEffect(() => {
    setIds(null);
    setSelected(new Set());
    setQuery("");
    setError("");
    setLoading(false);
    return () => request.current?.abort();
  }, [apiType, baseUrl, apiKey]);

  async function load() {
    const controller = new AbortController();
    request.current = controller;
    setLoading(true);
    setError("");
    try {
      const result = await fetchModelIds({ apiType, baseUrl, apiKey }, AbortSignal.any([
        controller.signal, AbortSignal.timeout(20000)
      ]));
      if (controller.signal.aborted) return;
      if (!result.length) {
        setError(tr("接口没有返回可用模型，可手动输入。", "No models returned. Enter a model manually."));
        return;
      }
      setIds(result);
      setSelected(current => new Set(result.filter(id => current.has(id) && !existing.has(id))));
    } catch (err) {
      if (controller.signal.aborted) return;
      const status = /^HTTP \d+$/.test(err.message) ? " (" + err.message + ")" : "";
      setError(tr("拉取失败，请检查地址和密钥，或手动输入模型。", "Check the URL and key or enter a model manually.") + status);
    } finally {
      if (!controller.signal.aborted) setLoading(false);
    }
  }

  const visible = ids?.filter(id => id.toLowerCase().includes(query.trim().toLowerCase())) || [];
  const available = visible.filter(id => !existing.has(id));
  const all = available.length > 0 && available.every(id => selected.has(id));
  function toggle(items, checked) {
    const next = new Set(selected);
    for (const id of items) {
      if (checked) next.add(id);
      else next.delete(id);
    }
    setSelected(next);
  }

  let endpoint = "";
  try {
    endpoint = modelsUrl(baseUrl).href;
  } catch {
    // The address may still be incomplete while typing.
  }

  return (
    <>
      <div className="provider-actions">
        <button type="button" disabled={loading || !endpoint || !apiKey} title={endpoint} onClick={load}>
          {loading ? tr("正在拉取…", "Loading…") : ids ? tr("刷新列表", "Refresh") : tr("拉取模型", "Fetch models")}
        </button>
        {(ids || loading) && <button type="button" onClick={() => {
          request.current?.abort();
          setLoading(false);
          setIds(null);
          setError("");
          setQuery("");
        }}>{tr("手动输入", "Enter manually")}</button>}
      </div>
      {error && <div role="alert" className="text-xs text-red-600">{error}</div>}
      {ids ? (
        <div className="provider-catalog">
          <input ref={search} type="search" value={query} placeholder={tr("搜索模型", "Search models")}
            onChange={event => setQuery(event.target.value)} />
          <div className="provider-actions">
            <label><input type="checkbox" checked={all} disabled={!available.length}
              onChange={event => toggle(available, event.target.checked)} />
              {query.trim() ? tr("全选搜索结果", "Select results") : tr("全选", "Select all")}
            </label>
            <span aria-live="polite">{tr("已选", "Selected")} {selected.size} / {ids.length}</span>
            {selected.size > 0 && <button type="button" onClick={() => setSelected(new Set())}>{tr("清空", "Clear")}</button>}
          </div>
          <div className="provider-results" key={query}>
            {!visible.length && <p>{tr("没有匹配的模型", "No matching models")}</p>}
            {visible.map(id => (
              <label key={id}>
                <input type="checkbox" checked={existing.has(id) || selected.has(id)} disabled={existing.has(id)}
                  onChange={event => toggle([id], event.target.checked)} />
                <span>{id}</span>
                {existing.has(id) && <small>{tr("已添加", "Added")}</small>}
              </label>
            ))}
          </div>
        </div>
      ) : <Input size="sm" label="模型" defaultValue={model} onChange={onModel} placeholder="gpt-5.4" />}
      <Button className="settings-model-add-button bg-[var(--w-indigo)]"
        isDisabled={saving || loading || (ids && !selected.size)}
        onPress={() => onSave(ids ? ids.filter(id => selected.has(id)) : [model.trim()])}>
        {ids ? tr(`添加 ${selected.size} 个模型`, `Add ${selected.size} models`) : tr("添加", "Add")}
      </Button>
    </>
  );
}
