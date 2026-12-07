/* eslint-disable react/prop-types */
import { useEffect, useState } from "react";
import { MODEL_CONTEXT_LIMIT_OPTIONS } from "../../../../api/llm";
import { tr } from "../../../../i18n";
import { formatModelName, isCustomReasoningEffort, normalizeReasoningEffort } from "../utils/llmStats";

const REASONING_EFFORT_STEPS = [
  { value: "default", shortKey: "reasoningShortDefault" },
  { value: "low", shortKey: "reasoningShortLow" },
  { value: "medium", shortKey: "reasoningShortMedium" },
  { value: "high", shortKey: "reasoningShortHigh" },
  { value: "xhigh", shortKey: "reasoningShortXhigh" },
  { value: "max", shortKey: "reasoningShortMax" }
];

function getReasoningLabel(reasoningEffort, t) {
  if (isCustomReasoningEffort(reasoningEffort)) return reasoningEffort;
  const step = REASONING_EFFORT_STEPS.find(item => item.value === reasoningEffort) || REASONING_EFFORT_STEPS[0];
  return t(step.shortKey);
}

/**
 * Discrete slider on a native range input (keyboard + drag for free), drawn as a
 * camel-style pill track with one dot per stop.
 */
function StepSlider({ label, steps, index, onChange, inactive = false }) {
  const max = Math.max(1, steps.length - 1);
  const ratio = inactive ? 0 : index / max;
  return (
    <div className={`model-quick-slider${inactive ? " model-quick-slider-inactive" : ""}`} style={{ "--ratio": ratio }}>
      <div className="model-quick-slider-rail">
        <div className="model-quick-slider-dots" aria-hidden="true">
          {steps.map((step, stepIndex) => (
            <span key={step.key} style={{ "--pos": stepIndex / max }} className={stepIndex <= index && !inactive ? "is-filled" : ""} />
          ))}
        </div>
        <input
          type="range"
          min={0}
          max={max}
          step={1}
          value={inactive ? 0 : index}
          aria-label={label}
          aria-valuetext={inactive ? "" : steps[index]?.label}
          onChange={event => onChange(Number(event.target.value))}
        />
      </div>
      <div className="model-quick-slider-labels" aria-hidden="true">
        {steps.map((step, stepIndex) => (
          <button
            key={step.key}
            type="button"
            tabIndex={-1}
            style={{ "--pos": stepIndex / max }}
            className={stepIndex === index && !inactive ? "is-active" : ""}
            onClick={() => onChange(stepIndex)}
          >
            {step.label}
          </button>
        ))}
      </div>
    </div>
  );
}

/**
 * One status-bar button for the language model, reasoning effort, context size, and
 * image model. Clicking opens a panel: the model name opens a picker, sliders set
 * reasoning effort and context size.
 */
export default function ModelQuickSettings({
  info,
  t,
  open,
  onToggle,
  onSelectModel,
  onReasoningChange,
  onContextLimitChange
}) {
  const [view, setView] = useState("main");
  const [customDraft, setCustomDraft] = useState("");
  const reasoningEffort = info.reasoningEffort || "default";
  const customActive = isCustomReasoningEffort(reasoningEffort);
  const reasoningLabel = getReasoningLabel(reasoningEffort, t);
  const imageConfigured = info.imageToolsEnabled === true;
  const modelName = formatModelName(info.model);

  useEffect(() => {
    if (!open) return;
    setView("main");
    setCustomDraft(customActive ? reasoningEffort : "");
  // Reset only when the panel opens.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const reasoningSteps = REASONING_EFFORT_STEPS.map(step => ({ key: step.value, label: t(step.shortKey) }));
  const reasoningIndex = Math.max(0, REASONING_EFFORT_STEPS.findIndex(step => step.value === reasoningEffort));
  const contextSteps = MODEL_CONTEXT_LIMIT_OPTIONS.map(option => ({ key: option.value, label: option.label }));
  const contextIndex = Math.max(0, MODEL_CONTEXT_LIMIT_OPTIONS.findIndex(option => option.value === info.modelContextLimitTokens));
  const canApplyCustom = normalizeReasoningEffort(customDraft) !== "default";

  function applyCustom() {
    if (!canApplyCustom) return;
    onReasoningChange(normalizeReasoningEffort(customDraft));
  }

  const triggerTitle = [
    `${tr("语言模型", "Language model")}: ${modelName}`,
    `${t("reasoningEffort")}: ${reasoningLabel}`,
    `${tr("上下文", "Context")}: ${MODEL_CONTEXT_LIMIT_OPTIONS[contextIndex]?.label || ""}`,
    `${tr("生图模型", "Image model")}: ${imageConfigured ? formatModelName(info.imageModel) : tr("未配置", "Not configured")}`
  ].join("\n");

  return (
    <div className="model-quick">
      <button
        type="button"
        className={`chat-input-model-button model-quick-trigger${open ? " chat-input-model-button-open" : ""}`}
        onClick={onToggle}
        title={triggerTitle}
        aria-haspopup="dialog"
        aria-expanded={open}
      >
        <span className="model-quick-trigger-model">{modelName}</span>
        <span className="model-quick-trigger-effort">{reasoningLabel}</span>
        <span className={`model-quick-trigger-image${imageConfigured ? " is-on" : ""}`}>
          {tr("生图", "Image")}{imageConfigured ? tr("已配置", " on") : tr("未配置", " off")}
        </span>
      </button>
      {open && (
        <div className="chat-input-model-menu model-quick-panel" role="dialog" aria-label={tr("模型设置", "Model settings")}>
          {view === "main" ? (
            <>
              <div className="model-quick-head">
                <div className="model-quick-effort-title">{reasoningLabel}</div>
                <button type="button" className="model-quick-model-link" onClick={() => setView("models")}>
                  <span>{modelName}</span>
                  <span aria-hidden="true">›</span>
                </button>
                <button
                  type="button"
                  className="model-quick-reset"
                  title={tr("思考强度恢复默认", "Reset reasoning effort")}
                  aria-label={tr("思考强度恢复默认", "Reset reasoning effort")}
                  disabled={reasoningEffort === "default"}
                  onClick={() => onReasoningChange("default")}
                >
                  ↺
                </button>
              </div>

              <div className="model-quick-section-label">{t("reasoningEffort")}</div>
              <StepSlider
                label={t("reasoningEffort")}
                steps={reasoningSteps}
                index={reasoningIndex}
                inactive={customActive}
                onChange={stepIndex => onReasoningChange(REASONING_EFFORT_STEPS[stepIndex].value)}
              />
              <div className={`model-quick-custom${customActive ? " is-active" : ""}`}>
                <span>{t("reasoningCustom")}</span>
                <input
                  type="text"
                  value={customDraft}
                  maxLength={64}
                  placeholder={t("reasoningCustomPlaceholder")}
                  onChange={event => setCustomDraft(event.target.value)}
                  onKeyDown={event => {
                    if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
                    event.preventDefault();
                    applyCustom();
                  }}
                />
                <button type="button" disabled={!canApplyCustom} onClick={applyCustom}>{t("reasoningCustomApply")}</button>
              </div>

              <div className="model-quick-section-label" title={t("modelContextLimit")}>
                {tr("上下文大小", "Context size")}
                <span className="model-quick-section-hint">{tr("用于上下文告警", "for context warnings")}</span>
              </div>
              <StepSlider
                label={t("modelContextLimit")}
                steps={contextSteps}
                index={contextIndex}
                onChange={stepIndex => onContextLimitChange(MODEL_CONTEXT_LIMIT_OPTIONS[stepIndex].value)}
              />
            </>
          ) : (
            <>
              <div className="model-quick-picker-head">
                <button type="button" className="model-quick-back" onClick={() => setView("main")}>‹ {tr("返回", "Back")}</button>
              </div>
              <div className="model-quick-section-label">{tr("语言模型", "Language model")}</div>
              {info.llmModels.length === 0 ? (
                <div className="chat-input-model-menu-empty">{tr("未配置模型", "No model configured")}</div>
              ) : info.llmModels.map(item => (
                <button
                  key={item.id}
                  type="button"
                  className={`chat-input-model-menu-item${item.id === info.activeLlmModelId ? " chat-input-model-menu-item-active" : ""}`}
                  onClick={() => { void onSelectModel("llm", item.id); setView("main"); }}
                  title={`${item.name}\n${item.apiType}\n${item.baseUrl}`}
                >
                  <span>{item.name}</span>
                </button>
              ))}
              <div className="model-quick-section-label model-quick-section-label-spaced">{tr("图像模型", "Image model")}</div>
              {info.imageModels.length === 0 ? (
                <div className="chat-input-model-menu-empty">{tr("未配置图片模型", "No image model configured")}</div>
              ) : info.imageModels.map(item => (
                <button
                  key={item.id}
                  type="button"
                  className={`chat-input-model-menu-item model-quick-image-item${item.id === info.activeImageModelId ? " chat-input-model-menu-item-active" : ""}`}
                  onClick={() => { void onSelectModel("image", item.id); setView("main"); }}
                  title={`${item.name}\n${item.imageApiProtocol}\n${item.imageBaseUrl}`}
                >
                  <span>{item.name}</span>
                </button>
              ))}
            </>
          )}
        </div>
      )}
    </div>
  );
}
