import { Switch } from "@sunwu51/camel-ui";
import { useState, useCallback, useEffect } from "react";
import {
  getProfileSummary,
  analyzeRecentHistory,
  isProfileEnabled,
  setProfileEnabled,
} from "../../api/agent/userProfile";
import toast from "react-hot-toast";
import { useLocalizedDom, tr } from "../../i18n";

/** Browsing-preference profile, shown as a section of the system prompt dialog. */
export default function UserProfilePanel() {
  const rootRef = useLocalizedDom();
  const [summary, setSummary] = useState("");
  const [enabled, setEnabled] = useState(true);
  const [analyzing, setAnalyzing] = useState(false);

  const loadData = useCallback(async () => {
    const [s, en] = await Promise.all([getProfileSummary(), isProfileEnabled()]);
    setSummary(s);
    setEnabled(en);
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData]);

  async function handleAnalyze() {
    setAnalyzing(true);
    try {
      const updated = await analyzeRecentHistory();
      if (!updated) toast(tr("无浏览记录或未配置 LLM", "No browsing history or LLM not configured"), { duration: 2500 });
    } catch (e) {
      console.error("[UserProfile] analyze error:", e);
      toast.error(tr("分析失败：", "Analysis failed: ") + (e?.message || String(e)));
    }
    await loadData();
    setAnalyzing(false);
  }

  async function handleToggle(next) {
    await setProfileEnabled(next);
    setEnabled(next);
    toast(next ? tr("画像注入已开启", "Profile injection enabled") : tr("画像注入已关闭", "Profile injection disabled"), { duration: 2000 });
  }

  return (
    <div ref={rootRef} className="system-prompt-profile">
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "8px", marginBottom: "8px" }}>
        <div style={{ display: "flex", alignItems: "baseline", gap: "6px", minWidth: 0 }}>
          <div className="schedule-dialog-title">浏览偏好画像</div>
          <button
            type="button"
            onClick={handleAnalyze}
            disabled={analyzing}
            style={{
              fontSize: "11px",
              color: "var(--c-fg-muted)",
              background: "none",
              border: "none",
              cursor: analyzing ? "default" : "pointer",
              padding: "0 4px",
              opacity: analyzing ? 0.5 : 1,
            }}
            title="分析近 48h 浏览记录并更新画像"
          >
            {analyzing ? "分析中…" : "↻ 立即分析"}
          </button>
        </div>
        <Switch
          isSelected={enabled}
          onChange={handleToggle}
          round
          aria-label={enabled ? "关闭画像注入" : "开启画像注入"}
          className="!text-xs"
          style={{ flexShrink: 0, display: "inline-flex", alignItems: "center" }}
        >
          <span className="text-xs" style={{ display: "inline-flex", alignItems: "center", minHeight: "24px", color: "var(--c-fg-muted)" }}>
            {enabled ? "已开启" : "已关闭"}
          </span>
        </Switch>
      </div>

      {!enabled && (
        <div className="text-xs mb-2" style={{ color: "var(--c-fg-muted)" }}>画像注入已关闭，对话不会包含画像信息。已有画像数据仍保留。</div>
      )}

      <div
        style={{
          padding: "8px 10px",
          border: "2px solid var(--c-line)",
          borderRadius: "var(--r-md)",
          background: "var(--c-muted)",
          fontSize: "12px",
          lineHeight: "1.6",
          color: summary ? "var(--c-fg)" : "var(--c-fg-muted)",
          overflowY: "auto",
          maxHeight: "160px",
          whiteSpace: "pre-wrap",
        }}
      >
        {summary || "暂无画像。点击「↻ 立即分析」分析近 48h 浏览记录生成（需要配置 LLM）。"}
      </div>
    </div>
  );
}
