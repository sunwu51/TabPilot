/* global chrome */
import { Button, Card, Checkbox, Details, Dialog, Input, Select } from "@sunwu51/camel-ui";
import { useEffect, useRef, useState } from "react";
import SubscriptionUsage from "./SubscriptionUsage";
import ModelImport from "./ModelImport";
import { groupProviders, providerLabel, sameConnection, withProviderIds } from "../api/llm/core/modelProviders";
import MemoryManager from "./MemoryManager";
import toast from "react-hot-toast";
import { resolveLlmRequestUrl } from "../api/llm/core/endpoint";
import { normalizeStoredReasoningEffort as normalizeReasoningEffort } from "../api/llm/core/reasoning";
import {
  API_TYPES,
  DEFAULT_IMAGE_MODEL,
  DEFAULT_MODEL_CONTEXT_LIMIT_TOKENS,
  IMAGE_API_PROTOCOLS,
  captureFullPageScreenshotToTab,
  createModelProfileId,
  createImageModelProfileId,
  getDefaultApiType,
  normalizeApiType,
  normalizeImageModelProfiles,
  normalizeImageApiProtocol,
  normalizeLlmModelProfiles,
  normalizeStoredModelConfig,
  resolveSupportsImageInput,
  resolveSupportsToolImageInput,
  BUILTIN_TOOL_GROUPS,
  openHelloWorldPlayground,
  resolveImageApiRequestUrl
} from "../api/llm";
import {
  downloadSettingsBackup,
  exportSettingsBackup,
  importSettingsBackupFromText
} from "../api/settings/backup";
import { ensureSettingsMigrated } from "../api/settings/migrations";
import { SUBAGENT_TEMPLATES_STORAGE_KEY, normalizeSubagentTemplates } from "../api/agent/subagentTemplates";
import { useI18n, useLocalizedDom, tr } from "../i18n";
import {
  SUPABASE_DEFAULT_CONFIG,
  hasUsableSupabaseConfig,
  loadSupabaseConfig,
  saveSupabaseConfig
} from "../api/supabase/config";
import { overwriteSupabaseSettingsFromLocal, restoreSettingsFromSupabase, syncSessionsWithSupabase } from "../api/supabase/backup";

import { clearReuseDomainPolicies, getReuseDomainPolicies } from "../api/browser/tabReuse";
import {
  DEFAULT_WS_BRIDGE_STATUS,
  formatWsBridgeStatusTime,
  getWsBridgeStateMeta,
  WS_BRIDGE_STATUS_STORAGE_KEY
} from "../api/bridge/wsBridgeStatus";

const DEFAULT_SETTINGS = {
  llmConfig: {
    activeLlmModelId: "",
    llmModels: [],
    keywordSummaryUseCustomModel: false,
    keywordSummaryModelId: "",
    modelContextLimitTokens: DEFAULT_MODEL_CONTEXT_LIMIT_TOKENS,
    firstPacketTimeoutSeconds: 20,
    supportsImageInput: true,
    supportsToolImageInput: true,
    reasoningEffort: "default",
    omitThinkingFromRequests: false,
    activeImageModelId: "",
    imageModels: []
  },
  mcpToolTimeoutSeconds: 60,
  reuse: false,
  extractTextLimit: 8000,
  betaFeaturesEnabled: false,
  bridgeEnabled: false,
  wsServerUrl: "",
  hideCopyButton: false,
  ttsVoiceName: "",
  dangerousToolSkipApproval: false,
      postdogToolsEnabled: false,
      subagentTemplates: [],
      mcpServers: []
};

/**
 * Settings dialog for LLM API configuration, tab reuse, and auto-suspend.
 * Draft values are only persisted when the user confirms.
 */
export default function SettingsDialog() {
  const { t } = useI18n();
  return (
    <Dialog trigger={<Button className="!min-w-16 !w-auto !px-3">{t("settings")}</Button>}>
      <SettingsDialogBody />
    </Dialog>
  );
}

const ADVANCED_USAGE_URL = "https://my.feishu.cn/wiki/EyDcwiBaliWlDNkRVv0cOAVHnUd?from=from_copylink";
const DEFAULT_LLM_MODEL_DRAFT = {
  apiType: getDefaultApiType(),
  baseUrl: "",
  apiKey: "",
  model: ""
};
const DEFAULT_IMAGE_MODEL_DRAFT = {
  imageBaseUrl: "",
  imageApiKey: "",
  imageApiProtocol: IMAGE_API_PROTOCOLS.GENERATE,
  imageModel: ""
};
const OPENAI_IMAGE_GENERATION_MODELS = [
  { label: "Auto", value: "" },
  { label: "GPT Image 2.5 Sunburst", value: "gpt-image-2.5-sunburst" },
  { label: "GPT Image 2.5 Flare", value: "gpt-image-2.5-flare" },
  { label: "GPT Image 2", value: "gpt-image-2" }
];

function dedupeSubscriptionProfiles(profiles) {
  const seen = new Set();
  return profiles.filter((profile) => {
    if (profile.apiType !== API_TYPES.OPENAI_SUBSCRIPTION) return true;
    const key = `${profile.credentialId || profile.id}\n${String(profile.model || "").trim()}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function SettingsDialogBody() {
  const { locale, setLocale, t } = useI18n();
  const [apiType, setApiType] = useState(DEFAULT_LLM_MODEL_DRAFT.apiType);
  const [baseUrl, setBaseUrl] = useState(DEFAULT_LLM_MODEL_DRAFT.baseUrl);
  const [apiKey, setApiKey] = useState(DEFAULT_LLM_MODEL_DRAFT.apiKey);
  const [model, setModel] = useState(DEFAULT_LLM_MODEL_DRAFT.model);
  const [nativeWebSearch, setNativeWebSearch] = useState(false);
  const [providerName, setProviderName] = useState("");
  const [editingProviderId, setEditingProviderId] = useState("");
  const [savingModels, setSavingModels] = useState(false);
  const modelFormRef = useRef(null);
  const [llmModels, setLlmModels] = useState(DEFAULT_SETTINGS.llmConfig.llmModels);
  const [activeLlmModelId, setActiveLlmModelId] = useState(DEFAULT_SETTINGS.llmConfig.activeLlmModelId);
  const [keywordSummaryUseCustomModel, setKeywordSummaryUseCustomModel] = useState(DEFAULT_SETTINGS.llmConfig.keywordSummaryUseCustomModel);
  const [keywordSummaryModelId, setKeywordSummaryModelId] = useState(DEFAULT_SETTINGS.llmConfig.keywordSummaryModelId);
  const [llmModelFormOpen, setLlmModelFormOpen] = useState(false);
  const [editingLlmModelId, setEditingLlmModelId] = useState("");
  const [openAiLoginPending, setOpenAiLoginPending] = useState(false);
  const [subscriptionAvailableModels, setSubscriptionAvailableModels] = useState([]);
  const [selectedSubscriptionModels, setSelectedSubscriptionModels] = useState([]);
  const [subscriptionCredential, setSubscriptionCredential] = useState(null);
  const [subscriptionModelsLoading, setSubscriptionModelsLoading] = useState(false);
  const [subscriptionModelManagerOpen, setSubscriptionModelManagerOpen] = useState(false);
  const [firstPacketTimeoutSeconds, setFirstPacketTimeoutSeconds] = useState(DEFAULT_SETTINGS.llmConfig.firstPacketTimeoutSeconds);
  const [supportsImageInput, setSupportsImageInput] = useState(DEFAULT_SETTINGS.llmConfig.supportsImageInput);
  const [supportsToolImageInput, setSupportsToolImageInput] = useState(DEFAULT_SETTINGS.llmConfig.supportsToolImageInput);
  const [reasoningEffort, setReasoningEffort] = useState(DEFAULT_SETTINGS.llmConfig.reasoningEffort);
  const [omitThinkingFromRequests, setOmitThinkingFromRequests] = useState(DEFAULT_SETTINGS.llmConfig.omitThinkingFromRequests);
  const [imageBaseUrl, setImageBaseUrl] = useState(DEFAULT_IMAGE_MODEL_DRAFT.imageBaseUrl);
  const [imageApiKey, setImageApiKey] = useState(DEFAULT_IMAGE_MODEL_DRAFT.imageApiKey);
  const [imageApiProtocol, setImageApiProtocol] = useState(DEFAULT_IMAGE_MODEL_DRAFT.imageApiProtocol);
  const [imageModel, setImageModel] = useState(DEFAULT_IMAGE_MODEL_DRAFT.imageModel);
  const [imageSourceLlmModelId, setImageSourceLlmModelId] = useState("");
  const [imageGenerationModel, setImageGenerationModel] = useState("");
  const [imageModels, setImageModels] = useState(DEFAULT_SETTINGS.llmConfig.imageModels);
  const [activeImageModelId, setActiveImageModelId] = useState(DEFAULT_SETTINGS.llmConfig.activeImageModelId);
  const [imageModelFormOpen, setImageModelFormOpen] = useState(false);
  const [editingImageModelId, setEditingImageModelId] = useState("");
  const [mcpToolTimeoutSeconds, setMcpToolTimeoutSeconds] = useState(DEFAULT_SETTINGS.mcpToolTimeoutSeconds);
  const [reuse, setReuse] = useState(DEFAULT_SETTINGS.reuse);
  const [extractTextLimit, setExtractTextLimit] = useState(DEFAULT_SETTINGS.extractTextLimit);
  const [betaFeaturesEnabled, setBetaFeaturesEnabled] = useState(DEFAULT_SETTINGS.betaFeaturesEnabled);
  const [bridgeEnabled, setBridgeEnabled] = useState(DEFAULT_SETTINGS.bridgeEnabled);
  const [wsServerUrl, setWsServerUrl] = useState(DEFAULT_SETTINGS.wsServerUrl);
  const [hideCopyButton, setHideCopyButton] = useState(DEFAULT_SETTINGS.hideCopyButton);
  const [ttsVoiceName, setTtsVoiceName] = useState(DEFAULT_SETTINGS.ttsVoiceName);
  const [ttsVoices, setTtsVoices] = useState([]);
  const [dangerousToolSkipApproval, setDangerousToolSkipApproval] = useState(DEFAULT_SETTINGS.dangerousToolSkipApproval);
  const [postdogToolsEnabled, setPostdogToolsEnabled] = useState(DEFAULT_SETTINGS.postdogToolsEnabled);
  const [subagentTemplates, setSubagentTemplates] = useState([]);
  const [subagentTemplateFormOpen, setSubagentTemplateFormOpen] = useState(false);
  const [editingSubagentTemplateId, setEditingSubagentTemplateId] = useState("");
  const [subagentTemplateDraft, setSubagentTemplateDraft] = useState(createEmptySubagentTemplate());
  const [mcpServerOptions, setMcpServerOptions] = useState([]);
  const [wsBridgeStatus, setWsBridgeStatus] = useState(DEFAULT_WS_BRIDGE_STATUS);
  const [reusePolicyCount, setReusePolicyCount] = useState(0);
  const [supabaseUrl, setSupabaseUrl] = useState(SUPABASE_DEFAULT_CONFIG.url);
  const [supabaseKey, setSupabaseKey] = useState(SUPABASE_DEFAULT_CONFIG.key);
  const [supabaseBucket, setSupabaseBucket] = useState(SUPABASE_DEFAULT_CONFIG.bucket);
  const [supabaseBasePath, setSupabaseBasePath] = useState(SUPABASE_DEFAULT_CONFIG.basePath);
  const [supabaseRunning, setSupabaseRunning] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [formKey, setFormKey] = useState(0);
  const [llmFormKey, setLlmFormKey] = useState(0);
  const [imageFormKey, setImageFormKey] = useState(0);
  const rootRef = useRef(null);
  const localizedRootRef = useLocalizedDom();
  const settingsImportInputRef = useRef(null);
  const extractTextLimitOptions = [
    { label: "8k", value: 8000 },
    { label: "16k", value: 16000 },
    { label: "32k", value: 32000 },
    { label: "128k", value: 128000 }
  ];
  const providers = groupProviders(llmModels);
  const modelLabels = new Map();
  const labels = new Set();
  for (const group of providers) {
    for (const item of group.models) {
      const label = `${item.name} (${item.model})`;
      modelLabels.set(item.id, labels.has(label) ? `${label} · ${group.label}` : label);
      labels.add(label);
    }
  }
  const connection = { apiType, baseUrl: baseUrl.trim(), apiKey: apiKey.trim() };
  const matchingProvider = providers.find(group => sameConnection(group.models[0], connection));
  const editingProvider = providers.find(group => group.id === editingProviderId);
  useEffect(() => {
    if (llmModelFormOpen) modelFormRef.current?.scrollIntoView?.({ block: "nearest", behavior: "smooth" });
  }, [llmFormKey, llmModelFormOpen]);
  const apiOptions = [
    { label: "OpenAI Chat Completions", type: API_TYPES.OPENAI_CHAT_COMPLETIONS },
    { label: "OpenAI Responses", type: API_TYPES.OPENAI_RESPONSES },
    { label: "Anthropic", type: API_TYPES.ANTHROPIC }
  ];
  if (!editingLlmModelId && !editingProvider) {
    apiOptions.push({ label: "OpenAI Subscription", type: API_TYPES.OPENAI_SUBSCRIPTION });
  }
  const resolvedApiUrl = resolveLlmRequestUrl(apiType, baseUrl);
  const resolvedImageGenUrl = resolveImageApiRequestUrl(imageBaseUrl, "generations");
  const resolvedImageEditUrl = resolveImageApiRequestUrl(imageBaseUrl, "edits");
  const resolvedImageChatUrl = resolveImageApiRequestUrl(imageBaseUrl, "chat_completions");
  const imageProtocolOptions = [
    { label: "Generate / Edit API", value: IMAGE_API_PROTOCOLS.GENERATE },
    { label: "Chat Completions", value: IMAGE_API_PROTOCOLS.CHAT_COMPLETIONS },
    { label: "OpenAI Built-in Image Gen", value: IMAGE_API_PROTOCOLS.OPENAI_BUILTIN }
  ];
  const builtinImageHostModels = llmModels.filter(item => [API_TYPES.OPENAI_RESPONSES, API_TYPES.OPENAI_SUBSCRIPTION].includes(item.apiType));
  const ttsVoiceOptions = buildTtsVoiceOptions(ttsVoices);

  useEffect(() => {
    void loadDraft();
  }, []);

  useEffect(() => {
    // An async listener returns a Promise even for unrelated messages. Chrome
    // treats its resolved undefined as a response and races the actual handler
    // (including sandbox manager/host requests from other extension pages).
    const handleMessage = (message) => {
      if (message?.type !== "openai_subscription_oauth_completed") return;
      setOpenAiLoginPending(false);
      if (message.success === false) {
        toast.error(tr(`OpenAI Subscription 登录失败: ${message.error || tr("未知错误", "Unknown error")}`, `OpenAI Subscription login failed: ${message.error || tr("未知错误", "Unknown error")}`));
        return;
      }
      setApiType(API_TYPES.OPENAI_SUBSCRIPTION);
      setEditingProviderId("");
      setEditingLlmModelId("");
      setSubscriptionCredential({
        credentialId: message.profileId,
        accountId: message.accountId || "",
        email: message.email || "",
        planType: message.planType || ""
      });
      setNativeWebSearch(true);
      setLlmModelFormOpen(true);
      setSubscriptionAvailableModels(message.availableModels || []);
      setSelectedSubscriptionModels([]);
      setSubscriptionModelManagerOpen(true);
      toast.success(tr("OpenAI Subscription 登录成功", "OpenAI Subscription login succeeded"));
    };
    chrome.runtime.onMessage.addListener(handleMessage);
    return () => chrome.runtime.onMessage.removeListener(handleMessage);
  }, []);

  useEffect(() => {
    const speech = typeof window !== "undefined" ? window.speechSynthesis : null;
    if (!speech) return undefined;

    const loadVoices = () => {
      setTtsVoices(speech.getVoices());
    };

    loadVoices();
    if (typeof speech.addEventListener === "function") {
      speech.addEventListener("voiceschanged", loadVoices);
      return () => speech.removeEventListener("voiceschanged", loadVoices);
    }
    const previous = speech.onvoiceschanged;
    speech.onvoiceschanged = loadVoices;
    return () => {
      if (speech.onvoiceschanged === loadVoices) {
        speech.onvoiceschanged = previous || null;
      }
    };
  }, []);

  useEffect(() => {
    const handleStorageChange = (changes, areaName) => {
      if (areaName !== "local") return;
      if (changes[WS_BRIDGE_STATUS_STORAGE_KEY]) {
        setWsBridgeStatus({
          ...DEFAULT_WS_BRIDGE_STATUS,
          ...(changes[WS_BRIDGE_STATUS_STORAGE_KEY].newValue || {})
        });
      }
    };

    chrome.storage.onChanged.addListener(handleStorageChange);
    return () => chrome.storage.onChanged.removeListener(handleStorageChange);
  }, []);

  async function loadDraft() {
    setLoading(true);
    try {
      await ensureSettingsMigrated();
      const res = await chrome.storage.local.get({
        ...DEFAULT_SETTINGS,
        [WS_BRIDGE_STATUS_STORAGE_KEY]: DEFAULT_WS_BRIDGE_STATUS
      });
      const rawLlmConfig = res.llmConfig || {};
      const nextLlmConfig = { ...DEFAULT_SETTINGS.llmConfig, ...rawLlmConfig };
      const normalizedLlmProfiles = normalizeLlmModelProfiles(rawLlmConfig);
      const normalizedImageProfiles = normalizeImageModelProfiles(rawLlmConfig);
      const [supabaseConfig, policies] = await Promise.all([loadSupabaseConfig(), getReuseDomainPolicies()]);
      setFormKey(prev => prev + 1);
      setLlmModels(withProviderIds(normalizedLlmProfiles.profiles));
      setActiveLlmModelId(normalizedLlmProfiles.activeId);
      setKeywordSummaryUseCustomModel(nextLlmConfig.keywordSummaryUseCustomModel === true);
      setKeywordSummaryModelId(normalizedLlmProfiles.profiles.some(item => item.id === nextLlmConfig.keywordSummaryModelId)
        ? nextLlmConfig.keywordSummaryModelId
        : normalizedLlmProfiles.activeId);
      setImageModels(normalizedImageProfiles.profiles);
      setActiveImageModelId(normalizedImageProfiles.activeId);
      setApiType(DEFAULT_LLM_MODEL_DRAFT.apiType);
      setBaseUrl("");
      setApiKey("");
      setModel("");
      setFirstPacketTimeoutSeconds(Math.max(1, Number(nextLlmConfig.firstPacketTimeoutSeconds) || DEFAULT_SETTINGS.llmConfig.firstPacketTimeoutSeconds));
      setSupportsImageInput(resolveSupportsImageInput(nextLlmConfig));
      setSupportsToolImageInput(resolveSupportsToolImageInput(nextLlmConfig));
      setReasoningEffort(normalizeReasoningEffort(nextLlmConfig.reasoningEffort));
      setOmitThinkingFromRequests(nextLlmConfig.omitThinkingFromRequests === true);
      setImageBaseUrl("");
      setImageApiKey("");
      setImageApiProtocol(DEFAULT_IMAGE_MODEL_DRAFT.imageApiProtocol);
      setImageModel("");
      setImageSourceLlmModelId("");
      setImageGenerationModel("");
      setLlmModelFormOpen(false);
      setImageModelFormOpen(false);
      setEditingLlmModelId("");
      setEditingImageModelId("");
      setEditingProviderId("");
      setSubscriptionAvailableModels([]);
      setSelectedSubscriptionModels([]);
      setSubscriptionCredential(null);
      setSubscriptionModelManagerOpen(false);
      setMcpToolTimeoutSeconds(Math.max(1, Number(res.mcpToolTimeoutSeconds) || DEFAULT_SETTINGS.mcpToolTimeoutSeconds));
      setReuse(!!res.reuse);
      setExtractTextLimit(res.extractTextLimit || DEFAULT_SETTINGS.extractTextLimit);
      setBetaFeaturesEnabled(res.betaFeaturesEnabled === true);
      setBridgeEnabled(!!res.bridgeEnabled);
      setWsServerUrl(typeof res.wsServerUrl === "string" ? res.wsServerUrl : "");
      setHideCopyButton(!!res.hideCopyButton);
      setTtsVoiceName(typeof res.ttsVoiceName === "string" ? res.ttsVoiceName : "");
      setDangerousToolSkipApproval(!!res.dangerousToolSkipApproval);
      setPostdogToolsEnabled(!!res.postdogToolsEnabled);
      setSubagentTemplates(normalizeSubagentTemplates(res[SUBAGENT_TEMPLATES_STORAGE_KEY]));
      setMcpServerOptions((res.mcpServers || []).map(server => String(server.name || "").trim()).filter(Boolean));
      setWsBridgeStatus({
        ...DEFAULT_WS_BRIDGE_STATUS,
        ...(res[WS_BRIDGE_STATUS_STORAGE_KEY] || {})
      });
      setSupabaseUrl(supabaseConfig.url);
      setSupabaseKey(supabaseConfig.key);
      setSupabaseBucket(supabaseConfig.bucket);
      setSupabaseBasePath(supabaseConfig.basePath);

      setReusePolicyCount(Object.keys(policies || {}).length);
    } finally {
      setLoading(false);
    }
  }

  function closeDialog() {
    const closeButton = rootRef.current?.closest(".dialog-backdrop")?.querySelector(".dialog-close-button");
    closeButton?.click();
  }

  async function handleConfirm() {
    if (hasPendingSettingsDraft()) {
      const shouldDiscardDraft = window.confirm(buildPendingModelDraftMessage());
      if (!shouldDiscardDraft) return;
    }

    setSaving(true);
    try {
      const normalizedWsServerUrl = normalizeWsServerUrlInput(wsServerUrl);
      if (bridgeEnabled && !normalizedWsServerUrl) {
        toast.error(tr("WS Server 地址必须是合法的 ws:// 或 wss:// URL", "WS Server address must be a valid ws:// or wss:// URL"));
        return;
      }

      const { llmConfig: previousLlmConfig = {} } = await chrome.storage.local.get({ llmConfig: {} });
      const nextLlmConfig = normalizeStoredModelConfig({
          ...previousLlmConfig,
          activeLlmModelId,
          llmModels,
          keywordSummaryUseCustomModel,
          keywordSummaryModelId,
          firstPacketTimeoutSeconds: Math.max(1, Number(firstPacketTimeoutSeconds) || DEFAULT_SETTINGS.llmConfig.firstPacketTimeoutSeconds),
          supportsImageInput,
          supportsToolImageInput: supportsImageInput && supportsToolImageInput,
          reasoningEffort: normalizeReasoningEffort(reasoningEffort),
          omitThinkingFromRequests,
          imageApiProtocol: normalizeImageApiProtocol(imageApiProtocol),
          activeImageModelId,
          imageModels
      });
      const nextSubscriptionIds = new Set(nextLlmConfig.llmModels
        .filter(item => item.apiType === API_TYPES.OPENAI_SUBSCRIPTION)
        .map(item => item.credentialId || item.id));
      const removedSubscriptionIds = normalizeLlmModelProfiles(previousLlmConfig).profiles
        .filter(item => item.apiType === API_TYPES.OPENAI_SUBSCRIPTION && !nextSubscriptionIds.has(item.credentialId || item.id))
        .map(item => item.credentialId || item.id)
        .filter((id, index, all) => all.indexOf(id) === index);

      await chrome.storage.local.set({
        llmConfig: nextLlmConfig,
        mcpToolTimeoutSeconds: Math.max(1, Number(mcpToolTimeoutSeconds) || DEFAULT_SETTINGS.mcpToolTimeoutSeconds),
        reuse,
        extractTextLimit,
        betaFeaturesEnabled,
        bridgeEnabled,
        wsServerUrl: bridgeEnabled ? normalizedWsServerUrl : null,
        hideCopyButton,
        ttsVoiceName,
        dangerousToolSkipApproval,
        postdogToolsEnabled,
        [SUBAGENT_TEMPLATES_STORAGE_KEY]: normalizeSubagentTemplates(subagentTemplates)
      });
      await Promise.all(removedSubscriptionIds.map(profileId => chrome.runtime.sendMessage({
        type: "openai_subscription_oauth",
        action: "remove",
        profileId
      })));
      await saveSupabaseConfig(currentSupabaseConfig());
      toast.success(t("settingsSaved"));
      closeDialog();
    } catch (error) {
      toast.error(tr(`保存失败: ${error?.message || String(error)}`, `Save failed: ${error?.message || String(error)}`));
    } finally {
      setSaving(false);
    }
  }

  function hasPendingSettingsDraft() {
    return hasPendingLlmModelDraft() || hasPendingImageModelDraft() || subagentTemplateFormOpen;
  }

  function hasPendingLlmModelDraft() {
    return llmModelFormOpen && hasAnyTextValue(baseUrl, apiKey, model);
  }

  function hasPendingImageModelDraft() {
    return imageModelFormOpen && hasAnyTextValue(imageBaseUrl, imageApiKey, imageModel);
  }

  function buildPendingModelDraftMessage() {
    const draftNames = [];
    if (hasPendingLlmModelDraft()) draftNames.push(t("pendingLlmModelDraft"));
    if (hasPendingImageModelDraft()) draftNames.push(t("pendingImageModelDraft"));
    if (subagentTemplateFormOpen) draftNames.push(t("pendingSubagentTemplateDraft"));
    return t("confirmDiscardSettingsDrafts", { names: draftNames.join(locale === "zh" ? "和" : ", ") });
  }

  function currentSupabaseConfig() {
    return {
      url: supabaseUrl,
      key: supabaseKey,
      bucket: supabaseBucket,
      basePath: supabaseBasePath
    };
  }

  async function handleSyncSessionsWithSupabase() {
    setSupabaseRunning(true);
    try {
      await saveSupabaseConfig(currentSupabaseConfig());
      const result = await syncSessionsWithSupabase();
      toast.success(t("supabaseSessionSyncComplete", {
        uploaded: result.uploadedCount,
        downloaded: result.downloadedCount
      }));
    } catch (error) {
      toast.error(t("supabaseSessionSyncFailed", { message: error?.message || String(error) }));
    } finally {
      setSupabaseRunning(false);
    }
  }

  async function handleRestoreSettingsFromSupabase() {
    if (!window.confirm(t("confirmRestoreSettingsFromSupabase"))) return;
    setSupabaseRunning(true);
    try {
      await saveSupabaseConfig(currentSupabaseConfig());
      await restoreSettingsFromSupabase();
      toast.success(t("supabaseSettingsRestoreComplete"));
    } catch (error) {
      toast.error(t("supabaseSettingsRestoreFailed", { message: error?.message || String(error) }));
    } finally {
      setSupabaseRunning(false);
    }
  }

  async function handleOverwriteSupabaseSettings() {
    if (!window.confirm(t("confirmOverwriteSupabaseSettings"))) return;
    setSupabaseRunning(true);
    try {
      await saveSupabaseConfig(currentSupabaseConfig());
      await overwriteSupabaseSettingsFromLocal();
      toast.success(t("supabaseSettingsOverwriteComplete"));
    } catch (error) {
      toast.error(t("supabaseSettingsOverwriteFailed", { message: error?.message || String(error) }));
    } finally {
      setSupabaseRunning(false);
    }
  }

  function handleSupportsImageInputChange(checked) {
    setSupportsImageInput(checked);
    if (!checked) setSupportsToolImageInput(false);
  }

  function handleCancel() {
    void loadDraft();
    closeDialog();
  }

  function handleToggleLlmModelForm() {
    if (!llmModelFormOpen) return handleEditLlmModel(DEFAULT_LLM_MODEL_DRAFT);
    setLlmModelFormOpen(false);
    setEditingLlmModelId("");
    setEditingProviderId("");
  }

  function handleToggleImageModelForm() {
    setImageModelFormOpen(prev => {
      const nextOpen = !prev;
      setEditingImageModelId("");
      if (nextOpen) {
        const activeProfile = imageModels.find(item => item.id === activeImageModelId);
        if (activeProfile) {
          setImageBaseUrl(activeProfile.imageBaseUrl || "");
          setImageApiKey(activeProfile.imageApiKey || "");
          setImageApiProtocol(normalizeImageApiProtocol(activeProfile.imageApiProtocol));
          setImageModel(activeProfile.imageModel || "");
          setImageSourceLlmModelId(activeProfile.sourceLlmModelId || "");
          setImageGenerationModel(activeProfile.imageGenerationModel || "");
        }
      }
      return nextOpen;
    });
  }

  function handleEditLlmModel(profile, providerId = "") {
    setEditingProviderId(providerId);
    setProviderName(providerId ? profile.providerName || "" : "");
    setApiType(normalizeApiType(profile.apiType));
    setBaseUrl(profile.baseUrl || "");
    setApiKey(profile.apiKey || "");
    setModel(profile.model || "");
    setNativeWebSearch(profile.nativeWebSearch === true);
    setEditingLlmModelId(profile.id || "");
    setSubscriptionCredential(normalizeApiType(profile.apiType) === API_TYPES.OPENAI_SUBSCRIPTION ? {
      credentialId: profile.credentialId || profile.id,
      accountId: profile.accountId || "",
      email: profile.email || "",
      planType: profile.planType || ""
    } : null);
    setLlmModelFormOpen(true);
    setSubscriptionModelManagerOpen(false);
    setLlmFormKey(prev => prev + 1);
    if (normalizeApiType(profile.apiType) !== API_TYPES.OPENAI_SUBSCRIPTION) {
      setSubscriptionAvailableModels([]);
      setSelectedSubscriptionModels([]);
    }
  }

  async function loadSubscriptionModels(profile, refresh = false) {
    setSubscriptionModelsLoading(true);
    try {
      const response = await chrome.runtime.sendMessage({
        type: "openai_subscription_oauth",
        action: "models",
        credentialId: profile.credentialId || profile.id,
        refresh
      });
      if (!response?.success) throw new Error(response?.error || "无法读取模型列表");
      const models = Array.isArray(response.result) ? response.result : [];
      const credentialId = profile.credentialId || profile.id;
      const configured = new Set(llmModels
        .filter(item => item.apiType === API_TYPES.OPENAI_SUBSCRIPTION && (item.credentialId || item.id) === credentialId)
        .map(item => item.model));
      setSubscriptionAvailableModels(models);
      setSelectedSubscriptionModels(models.filter(item => configured.has(item.id)).map(item => item.id));
    } catch (error) {
      toast.error(tr(`读取 OpenAI 模型失败: ${error?.message || String(error)}`, `Failed to load OpenAI models: ${error?.message || String(error)}`));
    } finally {
      setSubscriptionModelsLoading(false);
    }
  }

  async function handleAddSelectedSubscriptionModels() {
    const sourceProfile = llmModels.find(item => item.id === editingLlmModelId);
    const source = sourceProfile || subscriptionCredential;
    if (!source) return;
    const selected = subscriptionAvailableModels.filter(item => selectedSubscriptionModels.includes(item.id));
    if (selected.length === 0) {
      toast.error(tr("请至少选择一个模型", "Select at least one model"));
      return;
    }
    const credentialId = source.credentialId || source.id;
    const accountProfiles = llmModels.filter(item =>
      item.apiType === API_TYPES.OPENAI_SUBSCRIPTION && (item.credentialId || item.id) === credentialId);
    const existingModels = new Set(accountProfiles
      .map(item => item.model));
    const additions = selected.filter(item => !existingModels.has(item.id)).map(item => ({
      id: createModelProfileId("llm"),
      name: `OpenAI · ${item.name || item.id}`,
      apiType: API_TYPES.OPENAI_SUBSCRIPTION,
      baseUrl: "",
      apiKey: "",
      model: item.id,
      nativeWebSearch: true,
      credentialId,
      accountId: source.accountId || "",
      email: source.email || "",
      planType: source.planType || "",
      requiresApiKey: false
    }));
    const selectedModelIds = new Set(selected.map(item => item.id));
    const listedModelIds = new Set(subscriptionAvailableModels.map(item => item.id));
    function updateAccount(profiles, activeId) {
      const retained = profiles.filter(item =>
        item.apiType !== API_TYPES.OPENAI_SUBSCRIPTION ||
        (item.credentialId || item.id) !== credentialId ||
        !listedModelIds.has(item.model) || selectedModelIds.has(item.model));
      const models = dedupeSubscriptionProfiles([...retained, ...additions]);
      const fallback = models.find(item => item.apiType === API_TYPES.OPENAI_SUBSCRIPTION &&
        (item.credentialId || item.id) === credentialId);
      return {
        llmModels: models,
        activeLlmModelId: models.some(item => item.id === activeId) ? activeId : fallback?.id || models[0]?.id || ""
      };
    }
    setSavingModels(true);
    try {
      const { llmConfig = {} } = await chrome.storage.local.get({ llmConfig: {} });
      const stored = normalizeLlmModelProfiles(llmConfig);
      await chrome.storage.local.set({
        llmConfig: normalizeStoredModelConfig({ ...llmConfig, ...updateAccount(stored.profiles, stored.activeId) })
      });
      const draft = updateAccount(llmModels, activeLlmModelId);
      setLlmModels(draft.llmModels);
      setActiveLlmModelId(draft.activeLlmModelId);
    } catch (error) {
      toast.error(tr("保存模型失败", "Failed to save models") + " " + error.message);
      return;
    } finally {
      setSavingModels(false);
    }
    setLlmModelFormOpen(false);
    setEditingLlmModelId("");
    toast.success(tr(`已保存 ${selected.length} 个订阅模型`, `Saved ${selected.length} subscription models`));
  }

  function handleEditImageModel(profile) {
    setImageBaseUrl(profile.imageBaseUrl || "");
    setImageApiKey(profile.imageApiKey || "");
    setImageApiProtocol(normalizeImageApiProtocol(profile.imageApiProtocol));
    setImageModel(profile.imageModel || "");
    setImageSourceLlmModelId(profile.sourceLlmModelId || "");
    setImageGenerationModel(profile.imageGenerationModel || "");
    setEditingImageModelId(profile.id);
    setImageModelFormOpen(true);
    setImageFormKey(prev => prev + 1);
  }

  async function handleAddLlmModel(modelIds = [model.trim()]) {
    const subscription = apiType === API_TYPES.OPENAI_SUBSCRIPTION;
    const profileId = editingLlmModelId || createModelProfileId("llm");
    const existingProfile = llmModels.find(item => item.id === editingLlmModelId);
    if (subscription && !subscriptionCredential?.credentialId && !existingProfile?.accountId) {
      setOpenAiLoginPending(true);
      try {
        const response = await chrome.runtime.sendMessage({
          type: "openai_subscription_oauth",
          action: "authorize",
          profileId
        });
        if (!response?.success) throw new Error(response?.error || "无法开始 OAuth 登录");
        toast.success(tr("已打开 OpenAI 登录页面", "Opened the OpenAI login page"));
      } catch (error) {
        setOpenAiLoginPending(false);
        toast.error(tr(`OpenAI 登录失败: ${error?.message || String(error)}`, `OpenAI login failed: ${error?.message || String(error)}`));
      }
      return;
    }
    if (subscription) {
      toast.error(tr("请从订阅模型列表中勾选要添加的模型", "Select the models to add from the subscription list"));
      return;
    }
    if (!connection.baseUrl || !connection.apiKey || (!editingProvider && !modelIds[0])) {
      toast.error(tr("请填写 API 地址、API Key 和模型", "Enter the API URL, API key and model"));
      return;
    }
    const provider = editingProvider || matchingProvider;
    const shared = {
      ...connection,
      providerId: provider?.id || createModelProfileId("provider"),
      providerName: provider?.name || providerName.trim() || providerLabel(connection.baseUrl) || "API"
    };
    if (editingProvider) {
      shared.providerName = providerName.trim() || providerLabel(connection.baseUrl) || editingProvider.name;
      if (matchingProvider && matchingProvider.id !== editingProvider.id) {
        toast.error(tr("该连接已属于其他供应商", "Another provider already uses this connection"));
        return;
      }
    }
    setSavingModels(true);
    try {
      const { llmConfig = {} } = await chrome.storage.local.get({ llmConfig: {} });
      const stored = withProviderIds(normalizeLlmModelProfiles(llmConfig).profiles);
      const configured = new Set(stored.filter(item => item.id !== editingLlmModelId && sameConnection(item, connection))
        .map(item => item.model));
      const additions = editingProvider ? [] : modelIds.filter(id => !configured.has(id)).map((id, index) => ({
        ...existingProfile,
        ...shared,
        id: index === 0 ? profileId : createModelProfileId("llm"),
        name: existingProfile?.model === id ? existingProfile.name : id,
        model: id,
        nativeWebSearch: [API_TYPES.OPENAI_RESPONSES, API_TYPES.ANTHROPIC].includes(apiType) && nativeWebSearch
      }));
      if (!editingProvider && !additions.length) {
        toast.error(tr("该供应商已添加所选模型", "Selected models already added"));
        return;
      }
      const update = profiles => {
        if (editingProvider) {
          return profiles.map(item => item.providerId === editingProvider.id ? { ...item, ...shared } : item);
        }
        if (editingLlmModelId) return profiles.map(item => item.id === editingLlmModelId ? additions[0] : item);
        return [...profiles, ...additions];
      };
      const nextLlmConfig = normalizeStoredModelConfig({ ...llmConfig, llmModels: update(stored) });
      await chrome.storage.local.set({ llmConfig: nextLlmConfig });
      setLlmModels(update(llmModels));
      if (!activeLlmModelId) setActiveLlmModelId(additions[0]?.id || nextLlmConfig.activeLlmModelId);
      toast.success(editingProvider || editingLlmModelId ? tr("修改已保存", "Changes saved")
        : tr(`已添加 ${additions.length} 个模型`, `Added ${additions.length} models`));
    } catch (error) {
      toast.error(tr("保存模型失败", "Failed to save models") + " " + error.message);
      return;
    } finally {
      setSavingModels(false);
    }
    setEditingProviderId("");
    setApiType(DEFAULT_LLM_MODEL_DRAFT.apiType);
    setBaseUrl("");
    setApiKey("");
    setModel("");
    setNativeWebSearch(false);
    setSubscriptionModelManagerOpen(false);
    setLlmModelFormOpen(false);
    setEditingLlmModelId("");
    setLlmFormKey(prev => prev + 1);
  }

  function handleRemoveLlmModels(items) {
    const removed = new Set(items.map(item => item.id));
    const next = llmModels.filter(item => !removed.has(item.id));
    setLlmModels(next);
    if (removed.has(activeLlmModelId)) setActiveLlmModelId(next[0]?.id || "");
    if (removed.has(editingLlmModelId) || editingProvider?.models.some(item => removed.has(item.id))) {
      handleToggleLlmModelForm();
    }
  }

  async function handleAddImageModel() {
    const trimmedBaseUrl = String(imageBaseUrl || "").trim();
    const trimmedApiKey = String(imageApiKey || "").trim();
    const trimmedModel = String(imageModel || "").trim();
    const builtin = imageApiProtocol === IMAGE_API_PROTOCOLS.OPENAI_BUILTIN;
    const sourceProfile = builtinImageHostModels.find(item => item.id === imageSourceLlmModelId);
    if ((builtin && !sourceProfile) || (!builtin && (!trimmedBaseUrl || !trimmedApiKey || !trimmedModel))) {
      toast.error(tr("Image API 地址、Token 和模型不能为空", "Image API URL, token and model are required"));
      return;
    }
    const effectiveModel = builtin ? (imageGenerationModel || `${sourceProfile.model}-built-in`) : trimmedModel;
    const profile = {
      id: editingImageModelId || createImageModelProfileId(effectiveModel),
      name: effectiveModel,
      imageBaseUrl: builtin ? "" : trimmedBaseUrl,
      imageApiKey: builtin ? "" : trimmedApiKey,
      imageApiProtocol: normalizeImageApiProtocol(imageApiProtocol),
      imageModel: effectiveModel,
      ...(builtin ? { sourceLlmModelId: sourceProfile.id, imageGenerationModel } : {})
    };
    try {
      const res = await chrome.storage.local.get({ llmConfig: DEFAULT_SETTINGS.llmConfig });
      const rawStoredConfig = res.llmConfig || {};
      const storedConfig = { ...DEFAULT_SETTINGS.llmConfig, ...rawStoredConfig };
      const storedProfiles = normalizeImageModelProfiles(rawStoredConfig);
      const nextModels = editingImageModelId
        ? storedProfiles.profiles.map(item => item.id === editingImageModelId ? profile : item)
        : [...storedProfiles.profiles, profile];
      const nextActiveImageModelId = storedProfiles.activeId || profile.id;
      const nextLlmConfig = normalizeStoredModelConfig({
        ...storedConfig,
        imageModels: nextModels,
        activeImageModelId: nextActiveImageModelId
      });
      await chrome.storage.local.set({ llmConfig: nextLlmConfig });
      setImageModels(prev => editingImageModelId
        ? prev.map(item => item.id === editingImageModelId ? profile : item)
        : [...prev, profile]);
      if (!activeImageModelId) setActiveImageModelId(profile.id);
      toast.success(editingImageModelId ? tr("图片模型已修改", "Image model updated") : tr("图片模型已添加", "Image model added"));
    } catch (error) {
      toast.error(tr(`${editingImageModelId ? tr("修改", "update") : tr("添加", "add")}图片模型失败: ${error?.message || String(error)}`, `Failed to ${editingImageModelId ? tr("修改", "update") : tr("添加", "add")} image model: ${error?.message || String(error)}`));
      return;
    }
    setImageBaseUrl("");
    setImageApiKey("");
    setImageApiProtocol(DEFAULT_IMAGE_MODEL_DRAFT.imageApiProtocol);
    setImageModel("");
    setImageSourceLlmModelId("");
    setImageGenerationModel("");
    setImageModelFormOpen(false);
    setEditingImageModelId("");
    setImageFormKey(prev => prev + 1);
  }

  function handleRemoveImageModel(id) {
    setImageModels(prev => {
      const next = prev.filter(item => item.id !== id);
      if (activeImageModelId === id) {
        setActiveImageModelId(next[0]?.id || "");
      }
      return next;
    });
    if (editingImageModelId === id) {
      setEditingImageModelId("");
      setImageModelFormOpen(false);
    }
  }

  async function handleClearReusePolicies() {
    await clearReuseDomainPolicies();
    setReusePolicyCount(0);
    toast.success(tr("已清空域名复用记忆", "Cleared remembered domain reuse choices"));
  }

  async function handleScreenshotCurrentPage() {
    const toastId = toast.loading(tr("正在截取当前页面...", "Capturing the current page..."));
    try {
      const result = await captureFullPageScreenshotToTab({ fullPage: true });
      toast.dismiss(toastId);
      if (result?.error) {
        toast.error(result.error);
        return;
      }
      toast.success(tr("截图完成", "Screenshot captured"));
    } catch (error) {
      toast.dismiss(toastId);
      toast.error(error?.message || tr("截图失败", "Screenshot failed"));
    }
  }

  async function handleOpenPlayground() {
    try {
      const result = await openHelloWorldPlayground();
      if (result?.error) {
        toast.error(result.error);
        return;
      }
      toast.success(tr("已打开 Playground", "Opened Playground"));
    } catch (error) {
      toast.error(error?.message || tr("打开 Playground 失败", "Failed to open Playground"));
    }
  }

  async function handleOpenStash() {
    try {
      await chrome.tabs.create({ url: chrome.runtime.getURL("stash.html") });
      toast.success(tr("已打开 Stash", "Opened Stash"));
    } catch (error) {
      toast.error(error?.message || tr("打开 Stash 失败", "Failed to open Stash"));
    }
  }

  async function handleOpenAdvancedUsage() {
    try {
      await chrome.tabs.create({ url: ADVANCED_USAGE_URL });
      toast.success(tr("已打开高级用法", "Opened Advanced usage"));
    } catch (error) {
      toast.error(error?.message || tr("打开高级用法失败", "Failed to open Advanced usage"));
    }
  }

  async function handleOpenPostdog() {
    try {
      await chrome.tabs.create({ url: chrome.runtime.getURL("postdog.html") });
      closeDialog();
      toast.success(tr("已打开 Postdog", "Opened Postdog"));
    } catch (error) {
      toast.error(error?.message || tr("打开 Postdog 失败", "Failed to open Postdog"));
    }
  }

  async function handleOpenHooks() {
    try {
      await chrome.tabs.create({ url: chrome.runtime.getURL("hooks.html") });
    } catch (error) {
      toast.error(error?.message || tr("打开 Hook 设置失败", "Failed to open Hook settings"));
    }
  }

  function openNewSubagentTemplateForm() {
    setEditingSubagentTemplateId("");
    setSubagentTemplateDraft(createEmptySubagentTemplate());
    setSubagentTemplateFormOpen(true);
  }

  function openEditSubagentTemplateForm(template) {
    setEditingSubagentTemplateId(template.id);
    setSubagentTemplateDraft({ ...template, allowedBuiltinDomains: [...template.allowedBuiltinDomains], allowedMcpServers: [...template.allowedMcpServers] });
    setSubagentTemplateFormOpen(true);
  }

  async function saveSubagentTemplateDraft() {
    const templateName = String(subagentTemplateDraft.templateName || "").trim();
    if (!/^[A-Za-z][A-Za-z0-9_]*$/.test(templateName)) {
      toast.error("Template name must start with an English letter and contain only English letters, numbers, or underscores.");
      return;
    }
    if (subagentTemplates.some(item => item.templateName === templateName && item.id !== editingSubagentTemplateId)) {
      toast.error("Template name must be unique.");
      return;
    }
    const normalized = normalizeSubagentTemplates([{ ...subagentTemplateDraft, id: editingSubagentTemplateId || subagentTemplateDraft.templateName }])[0];
    if (!normalized?.templateName) {
      toast.error(t("subagentTemplateNameRequired"));
      return;
    }
    if (!normalized.description) {
      toast.error(t("subagentTemplateDescriptionRequired"));
      return;
    }
    const nextTemplates = normalizeSubagentTemplates(editingSubagentTemplateId
      ? subagentTemplates.map(item => item.id === editingSubagentTemplateId ? normalized : item)
      : [...subagentTemplates, normalized]
    );
    try {
      await chrome.storage.local.set({ [SUBAGENT_TEMPLATES_STORAGE_KEY]: nextTemplates });
      setSubagentTemplates(nextTemplates);
      toast.success(t("subagentTemplateSaved"));
    } catch (error) {
      toast.error(t("subagentTemplateSaveFailed", { message: error?.message || String(error) }));
      return;
    }
    setSubagentTemplateFormOpen(false);
    setEditingSubagentTemplateId("");
  }

  function removeSubagentTemplate(id) {
    setSubagentTemplates(current => current.filter(item => item.id !== id));
    if (editingSubagentTemplateId === id) setSubagentTemplateFormOpen(false);
  }

  async function handleExportSettings() {
    try {
      const backup = await exportSettingsBackup();
      downloadSettingsBackup(backup);
      toast.success(tr("配置已导出", "Settings exported"));
    } catch (error) {
      toast.error(tr(`导出配置失败: ${error?.message || String(error)}`, `Failed to export settings: ${error?.message || String(error)}`));
    }
  }

  function handleImportSettingsClick() {
    settingsImportInputRef.current?.click();
  }

  async function handleImportSettingsFile(e) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;

    try {
      const text = await file.text();
      const result = await importSettingsBackupFromText(text);
      await loadDraft();
      const updatedCount = result.updatedKeys.length;
      toast.success(updatedCount > 0 ? tr(`配置已导入（${updatedCount} 项）`, `Settings imported (${updatedCount} items)`) : tr("未发现可导入的配置项", "No importable settings found"));
    } catch (error) {
      toast.error(tr(`导入配置失败: ${error?.message || String(error)}`, `Failed to import settings: ${error?.message || String(error)}`));
    }
  }

  const wsBridgeStateMeta = getWsBridgeStateMeta(wsBridgeStatus.state);
  const wsBridgeLastHeartbeat = formatWsBridgeStatusTime(wsBridgeStatus.lastHeartbeatAckAt);

  return (
    <div ref={(node) => {
      rootRef.current = node;
      localizedRootRef(node);
    }} key={formKey} className="settings-dialog-body">
      <div className="settings-dialog-scroll">
        <Card
          className="settings-card" stack
          expandLabel={tr("更多设置", "More settings")}
          collapseLabel={tr("收起", "Collapse")}
          collapsible={(
            <>
              <div className="mt-3">
                <Checkbox isSelected={keywordSummaryUseCustomModel} onChange={setKeywordSummaryUseCustomModel}>
                  <span className="text-sm">使用自定义关键词总结模型</span>
                </Checkbox>
              </div>
              {keywordSummaryUseCustomModel && (
                <Select
                  size="sm"
                  label="关键词总结模型"
                  items={llmModels.map(item => modelLabels.get(item.id))}
                  defaultIndex={Math.max(0, llmModels.findIndex(item => item.id === keywordSummaryModelId))}
                  onSelectedItemChange={(changes) => {
                    const selected = llmModels.find(item => modelLabels.get(item.id) === changes.selectedItem);
                    if (selected) setKeywordSummaryModelId(selected.id);
                  }}
                />
              )}
              {!keywordSummaryUseCustomModel && (
                <div className="settings-api-url-hint">关键词总结默认使用当前聊天模型</div>
              )}
              <Input
                label="LLM 首包超时（秒）"
                labelClassName="!text-sm !font-medium !text-gray-500"
                size="sm"
                defaultValue={String(firstPacketTimeoutSeconds)}
                onChange={(value) => {
                  setFirstPacketTimeoutSeconds(Math.max(1, parseInt(value || String(DEFAULT_SETTINGS.llmConfig.firstPacketTimeoutSeconds), 10) || DEFAULT_SETTINGS.llmConfig.firstPacketTimeoutSeconds));
                }}
                placeholder="20"
              />
              <div className="mt-2">
                <Checkbox isSelected={omitThinkingFromRequests} onChange={setOmitThinkingFromRequests}>
                  <span className="text-sm">思考内容不回传（需供应商支持）</span>
                </Checkbox>
              </div>
              <Input
                label="MCP 工具超时（秒）"
                labelClassName="!text-sm !font-medium !text-gray-500"
                size="sm"
                defaultValue={String(mcpToolTimeoutSeconds)}
                onChange={(value) => {
                  setMcpToolTimeoutSeconds(Math.max(1, parseInt(value || String(DEFAULT_SETTINGS.mcpToolTimeoutSeconds), 10) || DEFAULT_SETTINGS.mcpToolTimeoutSeconds));
                }}
                placeholder="60"
              />
              <Select
                size="sm"
                label="页面内容读取的最大长度"
                items={extractTextLimitOptions.map((item) => item.label)}
                defaultIndex={Math.max(0, extractTextLimitOptions.findIndex((item) => item.value === extractTextLimit))}
                onSelectedItemChange={(changes) => {
                  const selected = extractTextLimitOptions.find((item) => item.label === changes.selectedItem);
                  setExtractTextLimit(selected ? selected.value : DEFAULT_SETTINGS.extractTextLimit);
                }}
              />
              <div className="mt-2">
                <Checkbox isSelected={supportsImageInput} onChange={handleSupportsImageInputChange}>
                  <span className="text-sm">模型支持用户图片输入</span>
                </Checkbox>
              </div>
              <div className="mt-2">
                <Checkbox
                  isSelected={supportsImageInput && supportsToolImageInput}
                  onChange={(checked) => setSupportsToolImageInput(checked && supportsImageInput)}
                >
                  <span className="text-sm">模型支持工具图片输入</span>
                </Checkbox>
                {!supportsImageInput && (
                  <div className="text-xs text-gray-500 mt-1">需要先开启用户图片输入。</div>
                )}
              </div>
              <div className="settings-inline-section-title">Image API 配置</div>
              <div className="settings-model-badges" aria-label="已保存图片模型">
                {imageModels.length === 0 ? (
                  <span className="settings-model-empty">暂无图片模型</span>
                ) : imageModels.map(item => (
                  <button
                    key={item.id}
                    type="button"
                    className={`settings-model-badge settings-image-model-badge${item.id === activeImageModelId ? " settings-model-badge-active" : ""}${item.id === editingImageModelId ? " settings-model-badge-editing" : ""}`}
                    onClick={() => setActiveImageModelId(item.id)}
                    title={`${item.name}\n${item.imageApiProtocol}\n${item.imageBaseUrl}`}
                  >
                    <span className="settings-model-badge-name">{item.name}</span>
                    <span
                      role="button"
                      tabIndex={0}
                      className="settings-model-badge-remove"
                      onClick={(event) => {
                        event.stopPropagation();
                        handleRemoveImageModel(item.id);
                      }}
                      onKeyDown={(event) => {
                        if (event.key !== "Enter" && event.key !== " ") return;
                        event.preventDefault();
                        event.stopPropagation();
                        handleRemoveImageModel(item.id);
                      }}
                      aria-label={tr(`删除 ${item.name}`, `Delete ${item.name}`)}
                      title="删除"
                    >
                      ×
                    </span>
                    <span
                      role="button"
                      tabIndex={0}
                      className="settings-model-badge-edit"
                      onClick={(event) => {
                        event.stopPropagation();
                        handleEditImageModel(item);
                      }}
                      onKeyDown={(event) => {
                        if (event.key !== "Enter" && event.key !== " ") return;
                        event.preventDefault();
                        event.stopPropagation();
                        handleEditImageModel(item);
                      }}
                      aria-label={tr(`编辑 ${item.name}`, `Edit ${item.name}`)}
                      title="编辑"
                    >
                      <svg viewBox="0 0 24 24" aria-hidden="true">
                        <path d="M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L8 18l-4 1 1-4Z" />
                      </svg>
                    </span>
                  </button>
                ))}
              </div>
              <Button
                className="settings-model-add-toggle bg-[var(--w-green)]"
                onPress={handleToggleImageModelForm}
              >
                {imageModelFormOpen ? (editingImageModelId ? "取消编辑" : "收起添加图片模型") : "添加图片模型"}
              </Button>
              {imageModelFormOpen && (
                <div key={`image-form-${imageFormKey}`} className="settings-model-form">
                  <Select
                    size="sm"
                    label="Image API 规范"
                    items={imageProtocolOptions.map((item) => item.label)}
                    defaultIndex={Math.max(0, imageProtocolOptions.findIndex((item) => item.value === imageApiProtocol))}
                    onSelectedItemChange={(changes) => {
                      const selected = imageProtocolOptions.find((item) => item.label === changes.selectedItem);
                      const nextProtocol = selected ? selected.value : DEFAULT_IMAGE_MODEL_DRAFT.imageApiProtocol;
                      setImageApiProtocol(nextProtocol);
                      if (nextProtocol === IMAGE_API_PROTOCOLS.OPENAI_BUILTIN && !imageSourceLlmModelId) {
                        setImageSourceLlmModelId(builtinImageHostModels[0]?.id || "");
                      }
                    }}
                  />
                  {imageApiProtocol === IMAGE_API_PROTOCOLS.OPENAI_BUILTIN ? (
                    <>
                      <Select
                        size="sm"
                        label="OpenAI 宿主模型"
                        items={builtinImageHostModels.map(item => modelLabels.get(item.id))}
                        defaultIndex={Math.max(0, builtinImageHostModels.findIndex(item => item.id === imageSourceLlmModelId))}
                        onSelectedItemChange={(changes) => {
                          const selected = builtinImageHostModels.find(item => modelLabels.get(item.id) === changes.selectedItem);
                          setImageSourceLlmModelId(selected?.id || "");
                        }}
                      />
                      <Select
                        size="sm"
                        label="图片生成模型"
                        items={OPENAI_IMAGE_GENERATION_MODELS.map(item => item.label)}
                        defaultIndex={Math.max(0, OPENAI_IMAGE_GENERATION_MODELS.findIndex(item => item.value === imageGenerationModel))}
                        onSelectedItemChange={(changes) => {
                          const selected = OPENAI_IMAGE_GENERATION_MODELS.find(item => item.label === changes.selectedItem);
                          setImageGenerationModel(selected?.value || "");
                        }}
                      />
                      <div className="settings-api-url-hint">{t("imageGenerationModelAccountHint")}</div>
                      {builtinImageHostModels.length === 0 && (
                        <div className="settings-api-url-hint">请先添加 OpenAI Responses 或 OpenAI Subscription 模型。</div>
                      )}
                      <div className="settings-api-url-hint">
                        {t("openAiBuiltinImageGenHint")}
                      </div>
                    </>
                  ) : (<>
                  <Input
                    label="Image API 地址"
                    labelClassName="!text-sm !font-medium !text-gray-500"
                    size="sm"
                    defaultValue={imageBaseUrl}
                    onChange={setImageBaseUrl}
                    placeholder="https://api.openai.com/v1"
                  />
                  <div className="settings-api-url-hint">
                    {imageApiProtocol === IMAGE_API_PROTOCOLS.CHAT_COMPLETIONS
                      ? `Chat Completions ${resolvedImageChatUrl || "—"}`
                      : `gen: ${resolvedImageGenUrl || "—"}; edit: ${resolvedImageEditUrl || "—"}`}
                  </div>
                  <Input
                    label="Image API Token"
                    labelClassName="!text-sm !font-medium !text-gray-500"
                    size="sm"
                    type="password"
                    value={imageApiKey}
                    onChange={setImageApiKey}
                    placeholder="sk-..."
                    autoComplete="off"
                    spellCheck={false}
                    showPasswordLabel="显示 Image API Token"
                    hidePasswordLabel="隐藏 Image API Token"
                  />
                  <Input
                    label="Image 模型"
                    labelClassName="!text-sm !font-medium !text-gray-500"
                    size="sm"
                    defaultValue={imageModel}
                    onChange={setImageModel}
                    placeholder={DEFAULT_IMAGE_MODEL}
                  />
                  </>)}
                  <Button className="settings-model-add-button bg-[var(--w-green)]" onPress={handleAddImageModel}>
                    {editingImageModelId ? "保存修改" : "添加"}
                  </Button>
                </div>
              )}
              <div className="mt-2">
                <Checkbox isSelected={hideCopyButton} onChange={setHideCopyButton}>
                  <span className="text-sm">隐藏助手消息的操作按钮（复制 / 播报）</span>
                </Checkbox>
              </div>
              <Select
                size="sm"
                label="助手消息播报音色"
                items={ttsVoiceOptions.map((item) => item.label)}
                defaultIndex={Math.max(0, ttsVoiceOptions.findIndex((item) => item.value === ttsVoiceName))}
                onSelectedItemChange={(changes) => {
                  const selected = ttsVoiceOptions.find((item) => item.label === changes.selectedItem);
                  setTtsVoiceName(selected ? selected.value : DEFAULT_SETTINGS.ttsVoiceName);
                }}
              />
              <div className="settings-api-url-hint">
                使用浏览器内置语音合成；不同系统和浏览器可用音色不同。
              </div>
              <div className="mt-2">
                <Checkbox isSelected={postdogToolsEnabled} onChange={setPostdogToolsEnabled}>
                  <span className="text-sm">开启 Postdog 工具</span>
                </Checkbox>
              </div>
            </>
          )}
        >
          <div className="settings-card-title">LLM 配置</div>
          <div className="provider-list" aria-label="已保存 LLM 模型">
            {!providers.length && <span className="settings-model-empty">暂无模型</span>}
            {providers.map(group => {
              const first = group.models[0];
              const active = group.models.find(item => item.id === activeLlmModelId);
              return (
                <details key={group.id} open={!!active} className="provider-group">
                  <summary>
                    <strong>{group.label}</strong>
                    <span>{group.models.length}</span>
                    {active && <small>✓ {active.model}</small>}
                  </summary>
                  <div className="settings-model-badges">
                    {group.models.map(item => (
                      <div key={item.id}
                        className={`settings-model-badge${item.id === activeLlmModelId ? " settings-model-badge-active" : ""}${item.id === editingLlmModelId ? " settings-model-badge-editing" : ""}`}>
                        <button type="button" className="settings-model-badge-name" onClick={() => setActiveLlmModelId(item.id)}
                          title={[item.name, item.apiType, item.baseUrl].join("\n")}>{item.model || item.name}</button>
                        <button type="button" className="settings-model-badge-remove"
                          onClick={() => handleRemoveLlmModels([item])}
                          aria-label={tr(`删除 ${item.name}`, `Delete ${item.name}`)}>×</button>
                        <button type="button" className="settings-model-badge-edit"
                          onClick={() => handleEditLlmModel(item)}
                          aria-label={tr(`编辑 ${item.name}`, `Edit ${item.name}`)}>
                          <svg viewBox="0 0 24 24" aria-hidden="true">
                            <path d="M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L8 18l-4 1 1-4Z" />
                          </svg>
                        </button>
                      </div>
                    ))}
                  </div>
                  <div className="provider-actions">
                    {group.subscription ? (
                      <button type="button" onClick={() => handleEditLlmModel(first)}>{tr("管理订阅", "Manage subscription")}</button>
                    ) : (
                      <>
                        <button type="button" onClick={() => handleEditLlmModel({ ...first, id: "", model: "" })}>
                          {tr("＋ 添加模型", "+ Add models")}
                        </button>
                        <button type="button" onClick={() => handleEditLlmModel({ ...first, id: "" }, group.id)}>
                          {tr("编辑供应商", "Edit provider")}
                        </button>
                      </>
                    )}
                    <button type="button" className="provider-remove" onClick={() => {
                      if (window.confirm(tr(`删除 ${group.label} 下的 ${group.models.length} 个模型？保存设置后生效。`,
                        `Remove all ${group.models.length} models from ${group.label} when settings are saved?`))) {
                        handleRemoveLlmModels(group.models);
                      }
                    }}>{tr("删除供应商", "Remove provider")}</button>
                  </div>
                </details>
              );
            })}
          </div>
          <Button
            className="settings-model-add-toggle bg-[var(--w-indigo)]"
            onPress={handleToggleLlmModelForm}
          >
            {llmModelFormOpen ? (editingLlmModelId || editingProvider ? "取消编辑" : "收起添加模型") : "添加模型"}
          </Button>
          {llmModelFormOpen && (
            <div ref={modelFormRef} key={`llm-form-${llmFormKey}`} className="settings-model-form">
              {editingProvider && <strong className="text-sm">{tr(
                `编辑 ${editingProvider.label} · 同时修改 ${editingProvider.models.length} 个模型`,
                `Edit ${editingProvider.label} · Update ${editingProvider.models.length} models`
              )}</strong>}
              {(!editingLlmModelId || apiType !== API_TYPES.OPENAI_SUBSCRIPTION) && <Select
                size="sm"
                label="API 类型"
                items={apiOptions.map(option => option.label)}
                defaultIndex={apiOptions.findIndex(option => option.type === apiType)}
                onSelectedItemChange={({ selectedItem }) => {
                  const option = apiOptions.find(item => item.label === selectedItem);
                  if (!option) return;
                  setApiType(option.type);
                  if (option.type === API_TYPES.OPENAI_SUBSCRIPTION) setNativeWebSearch(true);
                }}
              />}
              {apiType === API_TYPES.OPENAI_SUBSCRIPTION ? (
                <div className="settings-api-url-hint">
                  使用 ChatGPT 订阅登录，API 地址由 OpenAI 固定提供，不需要填写 API Key。
                  {editingLlmModelId && llmModels.find(item => item.id === editingLlmModelId)?.email
                    ? tr(` 当前账号：${llmModels.find(item => item.id === editingLlmModelId)?.email}`, ` Current account: ${llmModels.find(item => item.id === editingLlmModelId)?.email}`)
                    : ""}
                </div>
              ) : (<>
                <Input
                  label="API 地址"
                  labelClassName="!text-sm !font-medium !text-gray-500"
                  size="sm"
                  defaultValue={baseUrl}
                  onChange={setBaseUrl}
                  placeholder={apiType === API_TYPES.ANTHROPIC ? "https://api.deepseek.com/anthropic/messages" : (apiType === API_TYPES.OPENAI_RESPONSES ? "https://api.openai.com/v1/responses" : "https://api.deepseek.com/chat/completions")}
                />
                <div className="settings-api-url-hint">
                  finalURL: {resolvedApiUrl || "—"}
                </div>
                <Input
                  label="API Key"
                  labelClassName="!text-sm !font-medium !text-gray-500"
                  size="sm"
                  type="password"
                  value={apiKey}
                  onChange={setApiKey}
                  placeholder={apiType === API_TYPES.ANTHROPIC ? "sk-ant-..." : "sk-..."}
                  autoComplete="off"
                  spellCheck={false}
                  showPasswordLabel="显示 API Key"
                  hidePasswordLabel="隐藏 API Key"
                />
              </>)}
              {apiType !== API_TYPES.OPENAI_SUBSCRIPTION && !editingLlmModelId && (
                matchingProvider && !editingProvider
                  ? <div className="settings-api-url-hint">{tr("供应商", "Provider")} · {matchingProvider.label}</div>
                  : <Input size="sm" label={tr("供应商名称", "Provider name")} value={providerName}
                      onChange={setProviderName} placeholder={providerLabel(baseUrl) || tr("根据地址自动识别", "From API URL")} />
              )}
              {apiType !== API_TYPES.OPENAI_SUBSCRIPTION && editingLlmModelId && (
                <Input size="sm" label="模型" defaultValue={model} onChange={setModel} />
              )}
              {!editingProvider && [API_TYPES.OPENAI_RESPONSES, API_TYPES.OPENAI_SUBSCRIPTION, API_TYPES.ANTHROPIC].includes(apiType) && (
                <Checkbox isSelected={nativeWebSearch} onChange={setNativeWebSearch}>
                  <span className="text-sm">
                    {apiType === API_TYPES.ANTHROPIC
                      ? t("启用 Claude 内置 Web Search")
                      : t("启用 OpenAI 内置 Web Search")}
                  </span>
                </Checkbox>
              )}
              {apiType === API_TYPES.OPENAI_SUBSCRIPTION && editingLlmModelId && !subscriptionModelManagerOpen && (
                <Button className="settings-model-add-button" isDisabled={subscriptionModelsLoading} onPress={() => {
                  const profile = llmModels.find(item => item.id === editingLlmModelId);
                  if (!profile) return;
                  setSubscriptionModelManagerOpen(true);
                  void loadSubscriptionModels(profile, true);
                }}>
                  管理此账号的模型
                </Button>
              )}
              {apiType === API_TYPES.OPENAI_SUBSCRIPTION && (editingLlmModelId || subscriptionCredential?.credentialId) && subscriptionModelManagerOpen && (
                <div className="settings-subscription-models">
                  <div className="settings-inline-section-title">可用订阅模型</div>
                  {!subscriptionModelsLoading && subscriptionAvailableModels.length > 0 && (
                    <Checkbox isSelected={subscriptionAvailableModels.every(item => selectedSubscriptionModels.includes(item.id))}
                      onChange={checked => setSelectedSubscriptionModels(checked ? subscriptionAvailableModels.map(item => item.id) : [])}>
                      <span className="text-sm">{tr("全选", "Select all")} · {selectedSubscriptionModels.length} / {subscriptionAvailableModels.length}</span>
                    </Checkbox>
                  )}
                  {subscriptionModelsLoading ? (
                    <div className="settings-api-url-hint">正在读取模型列表...</div>
                  ) : subscriptionAvailableModels.length === 0 ? (
                    <div className="settings-api-url-hint">暂时没有读取到模型列表，可刷新后重试。</div>
                  ) : subscriptionAvailableModels.map(item => (
                    <Checkbox
                      key={item.id}
                      isSelected={selectedSubscriptionModels.includes(item.id)}
                      onChange={(selected) => setSelectedSubscriptionModels(current => selected
                        ? [...new Set([...current, item.id])]
                        : current.filter(id => id !== item.id))}
                    >
                      <span className="text-sm" title={item.description || item.id}>{item.name || item.id}</span>
                    </Checkbox>
                  ))}
                  <div className="settings-model-action-row">
                    <Button className="settings-model-add-button" isDisabled={subscriptionModelsLoading} onPress={() => {
                      const profile = llmModels.find(item => item.id === editingLlmModelId) || subscriptionCredential;
                      if (profile) void loadSubscriptionModels(profile, true);
                    }}>
                      刷新列表
                    </Button>
                    <Button className="settings-model-add-button bg-[var(--w-indigo)]" isDisabled={subscriptionModelsLoading || savingModels} onPress={handleAddSelectedSubscriptionModels}>
                      保存所选模型
                    </Button>
                  </div>
                </div>
              )}
              {apiType === API_TYPES.OPENAI_SUBSCRIPTION && editingLlmModelId && (
                <SubscriptionUsage profile={llmModels.find(item => item.id === editingLlmModelId)} />
              )}
              {apiType === API_TYPES.OPENAI_SUBSCRIPTION && editingLlmModelId && (
                <Button
                  className="settings-model-add-button"
                  isDisabled={openAiLoginPending}
                  onPress={async () => {
                    setOpenAiLoginPending(true);
                    try {
                      const response = await chrome.runtime.sendMessage({
                        type: "openai_subscription_oauth",
                        action: "authorize",
                        profileId: subscriptionCredential?.credentialId || editingLlmModelId
                      });
                      if (!response?.success) throw new Error(response?.error || "无法开始 OAuth 登录");
                      toast.success(tr("已打开 OpenAI 登录页面", "Opened the OpenAI login page"));
                    } catch (error) {
                      setOpenAiLoginPending(false);
                      toast.error(error?.message || tr("无法开始 OAuth 登录", "Unable to start OAuth login"));
                    }
                  }}
                >
                  重新登录
                </Button>
              )}
              {apiType !== API_TYPES.OPENAI_SUBSCRIPTION && !editingLlmModelId && !editingProvider ? (
                <ModelImport {...connection} model={model} onModel={setModel} onSave={handleAddLlmModel}
                  saving={savingModels} existing={new Set(matchingProvider?.models.map(item => item.model))} />
              ) : (apiType !== API_TYPES.OPENAI_SUBSCRIPTION || (!editingLlmModelId && !subscriptionCredential?.credentialId)) && (
                <Button className="settings-model-add-button bg-[var(--w-indigo)]" isDisabled={openAiLoginPending || savingModels}
                  onPress={() => handleAddLlmModel()}>
                  {openAiLoginPending ? "等待登录..." : apiType === API_TYPES.OPENAI_SUBSCRIPTION ? "登录 OpenAI" : "保存修改"}
                </Button>
              )}
            </div>
          )}
          <div className="mt-2">
            <Checkbox isSelected={dangerousToolSkipApproval} onChange={setDangerousToolSkipApproval}>
              <span className="text-sm text-red-600">危险工具无需审批（危险）</span>
            </Checkbox>
          </div>
        </Card>

        <Card className="settings-card">
          <Details className="settings-details" titleClassName="settings-details-title" title="快捷入口" stack>
            <div className="settings-tab-action-row">
              <Button className="!min-h-7 !px-3 !py-0 !text-xs" onPress={() => chrome.tabs.create({ url: chrome.runtime.getURL("files.html") })}>
                {t("fileManager")}
              </Button>
              <Button
                className="!min-h-7 !px-3 !py-0 !text-xs"
                onPress={handleScreenshotCurrentPage}
              >
                screenshot
              </Button>
              <Button
                className="!min-h-7 !px-3 !py-0 !text-xs"
                onPress={handleOpenPlayground}
              >
                playground
              </Button>
              <Button
                className="!min-h-7 !px-3 !py-0 !text-xs"
                onPress={handleOpenStash}
              >
                stash
              </Button>
              <Button
                className="!min-h-7 !px-3 !py-0 !text-xs"
                onPress={handleOpenPostdog}
              >
                postdog
              </Button>
              <Button
                className="!min-h-7 !px-3 !py-0 !text-xs"
                onPress={handleOpenHooks}
              >
                hooks
              </Button>
            </div>
            <hr className="settings-quick-entry-divider" />
            <div className="settings-card-title settings-card-title-inline">高级功能</div>
            <div className="settings-tab-action-row settings-tab-action-row-secondary">
              <Button
                className="!min-h-7 !px-3 !py-0 !text-xs"
                onPress={handleOpenAdvancedUsage}
              >
                高级用法
              </Button>
            </div>
          </Details>
        </Card>

        <Card className="settings-card">
          <Details className="settings-details" titleClassName="settings-details-title" title={tr("Linux 沙盒", "Linux sandbox")} stack>
            <p className="settings-api-url-hint">{tr("本地 Linux（Alpine / Debian）、持久磁盘与共享终端。默认关闭，可在独立页面启用及管理。", "Local Linux (Alpine / Debian) with a persistent disk and shared terminal. Disabled by default; enable and manage it in a separate page.")}</p>
            <Button onPress={() => chrome.tabs.create({ url: chrome.runtime.getURL("webshell.html") })}>{tr("打开 Linux 沙盒 / Webshell", "Open Linux sandbox / Webshell")}</Button>
          </Details>
        </Card>

        <Card className="settings-card">
          <Details className="settings-details" titleClassName="settings-details-title" title="标签管理" stack>
            <div className="mt-2">
              <Checkbox isSelected={reuse} onChange={setReuse}>
                <span className="text-sm">复用 Tab</span>
              </Checkbox>
            </div>
            <div className="settings-reuse-memory-row">
              <span className="text-xs text-gray-500">
                {locale === "en"
                  ? `Remembered reuse choices for ${reusePolicyCount} domains`
                  : `已记住 ${reusePolicyCount} 个域名的复用决策`}
              </span>
              <Button
                size="sm"
                isDisabled={reusePolicyCount === 0}
                onPress={handleClearReusePolicies}
                title={locale === "en" ? "Clear remembered domain reuse choices" : "清空域名复用记忆"}
              >
                {t("clear")}
              </Button>
            </div>
            <div className="mt-2">
              <Checkbox isSelected={betaFeaturesEnabled} onChange={setBetaFeaturesEnabled}>
                <span className="text-sm">开启 Beta 功能</span>
              </Checkbox>
            </div>
          </Details>
        </Card>

        <Card className="settings-card">
          <Details className="settings-details" titleClassName="settings-details-title" title={t("memoryTitle")} stack>
            <div className="settings-reuse-memory-row">
              <span className="text-xs text-gray-500">{t("memorySettingsHint")}</span>
              <MemoryManager />
            </div>
          </Details>
        </Card>

        <Card className="settings-card">
          <Details className="settings-details" titleClassName="settings-details-title" title="工具透出" stack>
            <div className="mt-2">
              <Checkbox isSelected={bridgeEnabled} onChange={setBridgeEnabled}>
                <span className="text-sm">开启工具透出</span>
              </Checkbox>
            </div>
            <Input
              aria-label="WS Server URL"
              labelClassName="!text-sm !font-medium !text-gray-500"
              size="sm"
              defaultValue={wsServerUrl}
              onChange={setWsServerUrl}
              placeholder="ws://localhost:3000/ws/tabmanager"
            />
            <div className="settings-api-url-hint">
              {tr("Bridge 状态", "Bridge status")}
              {" "}
              <span style={{ color: wsBridgeStateMeta.color }}>{wsBridgeStateMeta.label}</span>
              {wsBridgeStatus.tools > 0 ? tr(` · ${wsBridgeStatus.tools} 个工具`, ` · ${wsBridgeStatus.tools} tools`) : ""}
              {wsBridgeStatus.error ? ` · ${wsBridgeStatus.error}` : ""}
              {wsBridgeLastHeartbeat ? tr(` · 最近心跳 ${wsBridgeLastHeartbeat}`, ` · Last heartbeat ${wsBridgeLastHeartbeat}`) : ""}
            </div>
          </Details>
        </Card>

        <Card className="settings-card">
          <Details className="settings-details" titleClassName="settings-details-title" title={t("subagentTemplates")} stack>
            <div className="settings-subagent-template-list">
              {subagentTemplates.length === 0 ? <span className="settings-model-empty">{t("subagentNoTemplates")}</span> : subagentTemplates.map(template => (
                <div key={template.id} className="settings-subagent-template-row">
                  <div>
                    <strong>{template.templateName}</strong>
                    <div className="settings-api-url-hint">{template.description}</div>
                  </div>
                  <div className="settings-subagent-template-actions">
                    <Button className="!min-h-7 !px-2 !py-0 !text-xs" onPress={() => openEditSubagentTemplateForm(template)}>{t("subagentEditTemplate")}</Button>
                    <Button className="!min-h-7 !px-2 !py-0 !text-xs" onPress={() => removeSubagentTemplate(template.id)}>{t("subagentDeleteTemplate")}</Button>
                  </div>
                </div>
              ))}
            </div>
            <Button className="settings-model-add-toggle bg-[var(--w-indigo)]" onPress={subagentTemplateFormOpen ? () => setSubagentTemplateFormOpen(false) : openNewSubagentTemplateForm}>
              {subagentTemplateFormOpen ? t("subagentHideTemplateForm") : t("subagentAddTemplate")}
            </Button>
            {subagentTemplateFormOpen && (
              <div className="settings-model-form">
                <Input label={t("subagentTemplateName")} labelClassName="!text-sm !font-medium !text-gray-500" size="sm" value={subagentTemplateDraft.templateName} onChange={value => setSubagentTemplateDraft(current => ({ ...current, templateName: value }))} placeholder={t("subagentTemplateNamePlaceholder")} />
                <Input label={t("subagentTemplateDescription")} labelClassName="!text-sm !font-medium !text-gray-500" size="sm" value={subagentTemplateDraft.description} onChange={value => setSubagentTemplateDraft(current => ({ ...current, description: value }))} placeholder={t("subagentTemplateDescriptionPlaceholder")} />
                <label className="settings-form-label" htmlFor="subagent-template-prompt">{t("subagentTemplateInstructions")}</label>
                <textarea id="subagent-template-prompt" className="settings-textarea" rows={5} value={subagentTemplateDraft.systemPrompt} onChange={event => setSubagentTemplateDraft(current => ({ ...current, systemPrompt: event.target.value }))} placeholder={t("subagentTemplateInstructionsPlaceholder")} />
                <label className="settings-form-label" htmlFor="subagent-template-model">模型（留空使用当前模型）</label>
                <Select
                  size="sm"
                  items={["使用当前上下文模型", ...llmModels.map(profile => modelLabels.get(profile.id))]}
                  defaultIndex={Math.max(0, subagentTemplateDraft.modelProfileId
                    ? llmModels.findIndex(profile => profile.id === subagentTemplateDraft.modelProfileId) + 1
                    : 0)}
                  onSelectedItemChange={changes => {
                    const selected = llmModels.find(profile => modelLabels.get(profile.id) === changes.selectedItem);
                    setSubagentTemplateDraft(current => ({ ...current, modelProfileId: selected?.id || "" }));
                  }}
                />
                <div className="settings-form-label">{t("subagentAllowedBuiltinDomains")}</div>
                <div className="settings-checkbox-grid">
                  {Object.keys(BUILTIN_TOOL_GROUPS).map(domain => <Checkbox key={domain} isSelected={subagentTemplateDraft.allowedBuiltinDomains.includes(domain)} onChange={selected => setSubagentTemplateDraft(current => ({ ...current, allowedBuiltinDomains: selected ? [...current.allowedBuiltinDomains, domain] : current.allowedBuiltinDomains.filter(item => item !== domain) }))}><span className="text-sm">{domain}</span></Checkbox>)}
                </div>
                <div className="settings-form-label">{t("subagentAllowedMcpServers")}</div>
                <div className="settings-checkbox-grid">
                  {mcpServerOptions.length === 0 ? <span className="settings-api-url-hint">{t("subagentNoConnectedMcpServers")}</span> : mcpServerOptions.map(server => <Checkbox key={server} isSelected={subagentTemplateDraft.allowedMcpServers.includes(server)} onChange={selected => setSubagentTemplateDraft(current => ({ ...current, allowedMcpServers: selected ? [...current.allowedMcpServers, server] : current.allowedMcpServers.filter(item => item !== server) }))}><span className="text-sm">{server}</span></Checkbox>)}
                </div>
                <Checkbox isSelected={subagentTemplateDraft.enabled} onChange={selected => setSubagentTemplateDraft(current => ({ ...current, enabled: selected }))}><span className="text-sm">{t("subagentEnableTemplate")}</span></Checkbox>
                <Button className="settings-model-add-button bg-[var(--w-indigo)]" onPress={saveSubagentTemplateDraft}>{editingSubagentTemplateId ? t("subagentSaveTemplate") : t("subagentSubmitTemplate")}</Button>
              </div>
            )}
          </Details>
        </Card>

        <Card className="settings-card">
          <Details className="settings-details" titleClassName="settings-details-title" title="配置备份" stack>
            <div className="settings-tab-action-row">
              <Button
                className="!min-h-7 !px-3 !py-0 !text-xs"
                onPress={handleExportSettings}
                isDisabled={loading || saving}
              >
                导出配置
              </Button>
              <Button
                className="!min-h-7 !px-3 !py-0 !text-xs"
                onPress={handleImportSettingsClick}
                isDisabled={loading || saving}
              >
                导入配置
              </Button>
              <input
                ref={settingsImportInputRef}
                type="file"
                accept="application/json,.json"
                className="settings-hidden-file-input"
                onChange={handleImportSettingsFile}
              />
            </div>
            <div className="settings-api-url-hint !text-red-600">
              只有保存后才能导出；导出包含 API Key，且不会导出 WS Bridge 相关配置；导入只更新文件中存在的配置项。
            </div>
          </Details>
        </Card>

        <Card className="settings-card">
          <Details className="settings-details" titleClassName="settings-details-title" title={t("supabaseStorageSync")} stack>
            <Input
              label={t("supabaseProjectUrl")}
              labelClassName="!text-sm !font-medium !text-gray-500"
              size="sm"
              defaultValue={supabaseUrl}
              onChange={setSupabaseUrl}
              placeholder="https://your-project.supabase.co"
            />
            <Input
              label={t("supabaseBucket")}
              labelClassName="!text-sm !font-medium !text-gray-500"
              size="sm"
              defaultValue={supabaseBucket}
              onChange={setSupabaseBucket}
              placeholder="TABPILOT"
            />
            <Input
              label={t("supabaseRootDirectory")}
              labelClassName="!text-sm !font-medium !text-gray-500"
              size="sm"
              defaultValue={supabaseBasePath}
              onChange={setSupabaseBasePath}
              placeholder="tabmanager"
            />
            <Input
              label={t("supabaseKey")}
              labelClassName="!text-sm !font-medium !text-gray-500"
              size="sm"
              type="password"
              value={supabaseKey}
              onChange={setSupabaseKey}
              placeholder="Supabase anon key"
              autoComplete="off"
              spellCheck={false}
              showPasswordLabel={t("showSupabaseKey")}
              hidePasswordLabel={t("hideSupabaseKey")}
            />
            <div className="settings-api-url-hint">
              {t("supabaseHint")}
            </div>
            <div className="settings-tab-action-row">
              <Button className="!min-h-7 !px-3 !py-0 !text-xs" onPress={handleSyncSessionsWithSupabase} isDisabled={supabaseRunning || !hasUsableSupabaseConfig(currentSupabaseConfig())}>
                {supabaseRunning ? t("supabaseWorking") : t("syncSessions")}
              </Button>
              <Button className="!min-h-7 !px-3 !py-0 !text-xs !bg-yellow-100 !text-yellow-800 !border !border-yellow-300 hover:!bg-yellow-200" onPress={handleRestoreSettingsFromSupabase} isDisabled={supabaseRunning || !hasUsableSupabaseConfig(currentSupabaseConfig())}>
                {t("restoreSettingsFromSupabase")}
              </Button>
              <Button className="!min-h-7 !px-3 !py-0 !text-xs !bg-yellow-100 !text-yellow-800 !border !border-yellow-300 hover:!bg-yellow-200" onPress={handleOverwriteSupabaseSettings} isDisabled={supabaseRunning || !hasUsableSupabaseConfig(currentSupabaseConfig())}>
                {t("overwriteSupabaseSettings")}
              </Button>
            </div>
          </Details>
        </Card>

        <Card className="settings-card">
          <Details className="settings-details" titleClassName="settings-details-title" title={t("feedback")} stack>
            <div className="settings-api-url-hint">{t("feedbackHint")}</div>
            <div className="settings-tab-action-row">
              <a
                href="https://github.com/sunwu51/TabPilot/issues"
                target="_blank"
                rel="noreferrer"
              >
                <Button className="!min-h-7 !px-3 !py-0 !text-xs">{t("feedback")}</Button>
              </a>
            </div>
          </Details>
        </Card>

        <Card className="settings-card" stack>
          <div className="settings-card-title">{t("language")}</div>
          <Select
            size="sm"
            label={t("language")}
            items={[t("chinese"), t("english")]}
            defaultIndex={locale === "zh" ? 0 : 1}
            onSelectedItemChange={(changes) => setLocale(changes.selectedItem === t("chinese") ? "zh" : "en")}
          />
          <div className="settings-api-url-hint">{t("languageHint")}</div>
        </Card>

      </div>

      <div className="settings-dialog-actions">
        <span className="text-xs text-gray-400" style={{ marginRight: "auto" }}>
          版本 {chrome?.runtime?.getManifest?.()?.version || "—"}
        </span>
        <Button
          className="!text-sm !min-h-8 !px-4 !bg-gray-100 !text-gray-700 !border !border-gray-300 hover:!bg-gray-200"
          onPress={handleCancel}
          isDisabled={loading || saving}
        >
          取消
        </Button>
        <Button
          className="!text-sm !min-h-8 !px-4"
          onPress={handleConfirm}
          isDisabled={loading || saving}
        >
          {saving ? "保存中..." : "确认"}
        </Button>
      </div>
    </div>
  );
}

function normalizeWsServerUrlInput(value) {
  const raw = typeof value === "string" ? value.trim() : "";
  if (!raw) return null;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== "ws:" && parsed.protocol !== "wss:") {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

function hasAnyTextValue(...values) {
  return values.some(value => String(value || "").trim().length > 0);
}

function buildTtsVoiceOptions(voices) {
  const availableVoices = Array.isArray(voices) ? voices : [];
  const chineseVoices = availableVoices.filter(voice => String(voice?.lang || "").toLowerCase().includes("zh"));
  const visibleVoices = chineseVoices.length > 0 ? chineseVoices : availableVoices;
  const options = visibleVoices.map(voice => {
    const name = String(voice?.name || "").trim();
    const lang = String(voice?.lang || "").trim();
    const label = [name || "未命名音色", lang].filter(Boolean).join(" · ");
    return {
      label,
      value: name
    };
  }).filter(item => item.value);
  return [
    { label: "自动选择", value: "" },
    ...options
  ];
}


function createEmptySubagentTemplate() {
  return {
    templateName: "",
    description: "",
    systemPrompt: "",
    modelProfileId: "",
    allowedBuiltinDomains: [],
    allowedMcpServers: [],
    enabled: true
  };
}
