import { useMemo, useState } from 'react';
import { Check, Copy, Eye, EyeOff, RefreshCw, Search, X } from 'lucide-react';
import { copyTextToClipboard } from '../lib/clipboard';
import {
  decodeAiSettingsSyncCode,
  encodeAiSettingsSyncCode,
} from '../lib/progressStorage';
import {
  CUSTOM_MODEL_VALUE,
  GROQ_PRESET_MODELS,
  MODEL_OPTIONS,
  OPENROUTER_PRESET_MODELS,
  PROVIDER_TABS,
  type AiProviderId,
  type AiSettingsState,
  type ProviderConfig,
} from '../types';

interface AiSettingsPanelProps {
  settings: AiSettingsState;
  onChangeProvider: (provider: AiProviderId) => void;
  onUpdateProviderConfig: (
    provider: AiProviderId,
    patch: Partial<ProviderConfig>
  ) => void;
  onImportAiSettings: (nextSettings: AiSettingsState) => void;
  onNotify: (message: string) => void;
  onScanModels: (provider: AiProviderId) => Promise<void>;
  isScanningModels: boolean;
  scanError: string | null;
  disabled: boolean;
  canSwitchMidwayHint?: boolean;
}

function isModelFree(id: string, isFreeFlag?: boolean): boolean {
  if (isFreeFlag === true) return true;
  return id === 'openrouter/free' || id.toLowerCase().endsWith(':free');
}

export function AiSettingsPanel({
  settings,
  onChangeProvider,
  onUpdateProviderConfig,
  onImportAiSettings,
  onNotify,
  onScanModels,
  isScanningModels,
  scanError,
  disabled,
  canSwitchMidwayHint = false,
}: AiSettingsPanelProps) {
  const [showApiKey, setShowApiKey] = useState(false);
  const [copiedKey, setCopiedKey] = useState(false);
  const [copiedSync, setCopiedSync] = useState(false);
  const [showSyncImportBox, setShowSyncImportBox] = useState(false);
  const [syncInputCode, setSyncInputCode] = useState('');
  const [syncError, setSyncError] = useState<string | null>(null);
  const [modelFilter, setModelFilter] = useState('');
  const [onlyFreeModels, setOnlyFreeModels] = useState(false);

  const provider = settings.activeProvider;
  const config = settings.providers[provider];

  const handleCopyApiKey = async () => {
    const keyVal = config.apiKey.trim();
    if (!keyVal) return;
    const ok = await copyTextToClipboard(keyVal);
    if (ok) {
      setCopiedKey(true);
      onNotify('Đã sao chép API Key vào bộ nhớ tạm!');
      window.setTimeout(() => setCopiedKey(false), 2000);
    } else {
      onNotify('Không thể tự động sao chép. Hãy bấm Hiện để copy thủ công.');
    }
  };

  const handleCopySyncCode = async () => {
    const code = encodeAiSettingsSyncCode(settings);
    const ok = await copyTextToClipboard(code);
    if (ok) {
      setCopiedSync(true);
      onNotify('Đã sao chép mã cài đặt AI! Dán mã này trên máy khác để đồng bộ.');
      window.setTimeout(() => setCopiedSync(false), 2200);
    } else {
      setShowSyncImportBox(true);
      setSyncInputCode(code);
      onNotify('Hãy copy đoạn mã vừa tạo trong ô bên dưới.');
    }
  };

  const handlePasteSyncFromClipboard = async () => {
    setSyncError(null);
    try {
      if (!navigator.clipboard || !navigator.clipboard.readText) {
        onNotify('Nhấn giữ vào ô nhập mã và chọn Dán.');
        return;
      }
      const clip = await navigator.clipboard.readText();
      if (!clip.trim()) {
        onNotify('Bộ nhớ tạm đang trống.');
        return;
      }
      setSyncInputCode(clip.trim());
    } catch {
      onNotify('Nhấn giữ vào ô nhập mã và chọn Dán.');
    }
  };

  const handleApplySyncCode = () => {
    setSyncError(null);
    try {
      const next = decodeAiSettingsSyncCode(syncInputCode, settings);
      onImportAiSettings(next);
      setSyncInputCode('');
      setShowSyncImportBox(false);
      onNotify('Đã đồng bộ đầy đủ cấu hình AI và API Key thành công!');
    } catch (err) {
      setSyncError(
        err instanceof Error ? err.message : 'Mã cài đặt không hợp lệ.'
      );
    }
  };

  const allCombinedModels = useMemo(() => {
    const basePresets =
      provider === 'gemini'
        ? MODEL_OPTIONS
        : provider === 'openrouter'
          ? OPENROUTER_PRESET_MODELS
          : provider === 'groq'
            ? GROQ_PRESET_MODELS
            : [];

    const presetsWithoutCustom = basePresets
      .filter((o) => o.id !== CUSTOM_MODEL_VALUE)
      .map((o) => ({
        id: o.id,
        label: o.label,
        isFree: isModelFree(o.id),
      }));

    const seen = new Set(presetsWithoutCustom.map((o) => o.id));

    const scannedOptions = (config.scannedModels || [])
      .filter((m) => !seen.has(m.id))
      .map((m) => ({
        id: m.id,
        label: m.name ? `${m.id} — ${m.name}` : m.id,
        isFree: isModelFree(m.id, m.isFree),
      }));

    return [...presetsWithoutCustom, ...scannedOptions];
  }, [config.scannedModels, provider]);

  const filteredModels = useMemo(() => {
    let list = allCombinedModels;
    if (provider === 'openrouter' && onlyFreeModels) {
      list = list.filter((item) => item.isFree);
    }
    const query = modelFilter.trim().toLowerCase();
    if (query) {
      const tokens = query.split(/\s+/).filter(Boolean);
      list = list.filter((item) => {
        const hay = `${item.id} ${item.label}`.toLowerCase();
        return tokens.every((tok) => hay.includes(tok));
      });
    }
    return list;
  }, [allCombinedModels, modelFilter, onlyFreeModels, provider]);

  const mergedDropdownOptions = useMemo(() => {
    const list = [...filteredModels];
    if (
      config.selectedModel &&
      config.selectedModel !== CUSTOM_MODEL_VALUE &&
      !list.some((f) => f.id === config.selectedModel)
    ) {
      list.unshift({
        id: config.selectedModel,
        label: config.selectedModel,
        isFree: isModelFree(config.selectedModel),
      });
    }

    return [
      ...list,
      {
        id: CUSTOM_MODEL_VALUE,
        label: 'Tự nhập tên model khác...',
        isFree: false,
      },
    ];
  }, [config.selectedModel, filteredModels]);

  const showDropdown =
    provider !== 'custom' ||
    (config.scannedModels && config.scannedModels.length > 0);

  const activeModelDisplay =
    config.selectedModel === CUSTOM_MODEL_VALUE || !config.selectedModel
      ? config.customModel.trim() || '(Chưa nhập tên model)'
      : config.selectedModel;

  return (
    <div className="space-y-3.5">
      <div className="flex items-baseline justify-between gap-2">
        <label className="text-xs font-semibold text-slate-800">
          Nhà cung cấp AI
        </label>
        <span className="text-[11px] text-slate-500">
          {PROVIDER_TABS.find((t) => t.id === provider)?.badgeText}
        </span>
      </div>

      {/* 4 Provider Quick-Select Buttons */}
      <div className="grid grid-cols-2 gap-1.5">
        {PROVIDER_TABS.map((tab) => {
          const isActive = provider === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              disabled={disabled}
              onClick={() => {
                setModelFilter('');
                setOnlyFreeModels(false);
                setCopiedKey(false);
                onChangeProvider(tab.id);
              }}
              className={`px-2.5 py-2 text-xs font-semibold rounded-lg border text-left transition-colors whitespace-nowrap truncate min-h-[42px] disabled:opacity-60 ${
                isActive
                  ? 'border-[#1D4ED8] bg-blue-50/70 text-[#1D4ED8]'
                  : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
              }`}
            >
              {tab.id === 'gemini'
                ? 'Gemini (Mặc định)'
                : tab.id === 'openrouter'
                  ? 'OpenRouter'
                  : tab.id === 'groq'
                    ? 'Groq (Siêu nhanh)'
                    : 'Tùy chỉnh (OpenAI)'}
            </button>
          );
        })}
      </div>

      {canSwitchMidwayHint && !disabled && (
        <p className="text-[11px] text-[#1D4ED8] leading-relaxed">
          Đang có tiến độ dở dang — bạn có thể đổi nhà cung cấp AI hoặc model bất kỳ rồi bấm “Dịch tiếp” hoặc “🧹 Dọn sạch chữ Hán bị sót” ngay.
        </p>
      )}

      {/* Non-Gemini: Base URL + API Key (with Show/Hide & Copy buttons) */}
      {provider !== 'gemini' && (
        <div className="space-y-3 pt-1">
          <div>
            <label
              htmlFor="provider-base-url"
              className="block text-xs font-medium text-slate-700 mb-1"
            >
              Base URL (Endpoint Chat Completions)
            </label>
            <input
              id="provider-base-url"
              type="url"
              value={config.baseUrl}
              disabled={disabled}
              onChange={(e) =>
                onUpdateProviderConfig(provider, { baseUrl: e.target.value })
              }
              placeholder="https://api.example.com/v1/chat/completions"
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-mono text-slate-900 placeholder:font-sans placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]/20 focus:border-[#1D4ED8] disabled:bg-slate-50 min-h-[42px]"
            />
          </div>

          <div>
            <label
              htmlFor="provider-api-key"
              className="block text-xs font-medium text-slate-700 mb-1"
            >
              API Key (
              {provider === 'openrouter'
                ? 'OpenRouter'
                : provider === 'groq'
                  ? 'Groq'
                  : 'OpenAI-compatible'}
              )
            </label>
            <div className="flex items-stretch gap-1.5">
              <input
                id="provider-api-key"
                type={showApiKey ? 'text' : 'password'}
                value={config.apiKey}
                disabled={disabled}
                onChange={(e) => {
                  setCopiedKey(false);
                  onUpdateProviderConfig(provider, { apiKey: e.target.value });
                }}
                placeholder={
                  provider === 'openrouter'
                    ? 'sk-or-v1-...'
                    : provider === 'groq'
                      ? 'gsk_...'
                      : 'Nhập API Key...'
                }
                autoComplete="off"
                className="flex-1 min-w-0 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-mono text-slate-900 placeholder:font-sans placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]/20 focus:border-[#1D4ED8] disabled:bg-slate-50 min-h-[42px]"
              />
              <button
                type="button"
                onClick={() => setShowApiKey((v) => !v)}
                className="inline-flex items-center justify-center gap-1 px-2.5 text-xs font-medium rounded-lg border border-slate-300 bg-white text-slate-700 hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0 min-h-[42px]"
                title={showApiKey ? 'Ẩn API Key' : 'Hiện API Key'}
                aria-label={showApiKey ? 'Ẩn API Key' : 'Hiện API Key'}
              >
                {showApiKey ? (
                  <>
                    <EyeOff className="w-3.5 h-3.5" />
                    <span>Ẩn</span>
                  </>
                ) : (
                  <>
                    <Eye className="w-3.5 h-3.5" />
                    <span>Hiện</span>
                  </>
                )}
              </button>
              <button
                type="button"
                disabled={!config.apiKey.trim()}
                onClick={() => void handleCopyApiKey()}
                className={`inline-flex items-center justify-center gap-1 px-2.5 text-xs font-semibold rounded-lg border transition-colors whitespace-nowrap shrink-0 min-h-[42px] disabled:opacity-40 ${
                  copiedKey
                    ? 'border-emerald-300 bg-emerald-50 text-emerald-800'
                    : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                }`}
                title="Sao chép API Key"
              >
                {copiedKey ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-emerald-600" />
                    <span>Đã copy!</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" />
                    <span>Copy</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Model Selector + Load & Search Models */}
      <div className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <label
            htmlFor="ai-model-select"
            className="text-xs font-medium text-slate-700"
          >
            Chọn Model dịch
            {config.scannedModels.length > 0 && provider !== 'gemini' && (
              <span className="ml-1.5 text-[11px] font-mono tabular-nums text-slate-500">
                ({config.scannedModels.length} model)
              </span>
            )}
          </label>

          {provider !== 'gemini' && (
            <button
              type="button"
              disabled={disabled || isScanningModels}
              onClick={() => void onScanModels(provider)}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[11px] font-semibold rounded-md border border-slate-300 bg-white text-slate-800 hover:bg-slate-50 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0 min-h-[34px]"
            >
              <RefreshCw
                className={`w-3 h-3 ${isScanningModels ? 'animate-spin' : ''}`}
              />
              <span>
                {isScanningModels
                  ? 'Đang tải...'
                  : provider === 'openrouter'
                    ? 'Tải toàn bộ Model'
                    : 'Quét danh sách Model'}
              </span>
            </button>
          )}
        </div>

        {scanError && provider !== 'gemini' && (
          <p className="text-[11px] text-red-700 leading-relaxed">{scanError}</p>
        )}

        {/* OpenRouter: Dedicated Search Bar + "Chỉ hiện Miễn phí (:free)" Filter + Interactive Picker */}
        {provider === 'openrouter' ? (
          <div className="space-y-2">
            {/* Search input + Free filter button */}
            <div className="flex items-center gap-1.5">
              <div className="relative flex-1 min-w-0">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  id="ai-model-select"
                  type="text"
                  value={modelFilter}
                  disabled={disabled}
                  onChange={(e) => setModelFilter(e.target.value)}
                  placeholder="Tìm model (VD: deepseek, qwen, claude...)"
                  className="w-full rounded-lg border border-slate-300 bg-white pl-8 pr-7 py-2 text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]/20 focus:border-[#1D4ED8] disabled:bg-slate-50 min-h-[40px]"
                />
                {modelFilter && (
                  <button
                    type="button"
                    onClick={() => setModelFilter('')}
                    aria-label="Xóa từ khóa tìm model"
                    className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 p-0.5"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
              <button
                type="button"
                disabled={disabled}
                onClick={() => setOnlyFreeModels((v) => !v)}
                aria-pressed={onlyFreeModels}
                className={`px-2.5 py-2 text-[11px] font-semibold rounded-lg border transition-colors whitespace-nowrap shrink-0 min-h-[40px] disabled:opacity-50 ${
                  onlyFreeModels
                    ? 'border-emerald-600 bg-emerald-50 text-emerald-800'
                    : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                }`}
              >
                Chỉ hiện Miễn phí (:free)
              </button>
            </div>

            {/* Active selected model bar */}
            <div className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-md bg-slate-50 border border-slate-200 text-[11px]">
              <span className="text-slate-500 shrink-0">Đang chọn:</span>
              <span
                className="font-mono font-semibold text-slate-900 truncate"
                title={activeModelDisplay}
              >
                {activeModelDisplay}
              </span>
            </div>

            {/* Scrollable Search Results List */}
            <div className="rounded-lg border border-slate-200 bg-white divide-y divide-slate-100 max-h-48 overflow-y-auto">
              {filteredModels.length === 0 ? (
                <div className="px-3 py-4 text-center text-xs text-slate-500 space-y-1.5">
                  <p>Không tìm thấy model phù hợp với bộ lọc hiện tại.</p>
                  {config.scannedModels.length === 0 && (
                    <button
                      type="button"
                      disabled={disabled || isScanningModels}
                      onClick={() => void onScanModels('openrouter')}
                      className="text-[#1D4ED8] font-semibold hover:underline"
                    >
                      Bấm để tải toàn bộ danh sách từ OpenRouter
                    </button>
                  )}
                </div>
              ) : (
                filteredModels.slice(0, 120).map((opt) => {
                  const isSelected = config.selectedModel === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      disabled={disabled}
                      onClick={() =>
                        onUpdateProviderConfig('openrouter', {
                          selectedModel: opt.id,
                        })
                      }
                      className={`w-full px-3 py-2 text-left flex items-center justify-between gap-2 transition-colors min-h-[38px] disabled:opacity-60 ${
                        isSelected
                          ? 'bg-blue-50/80 text-[#1D4ED8]'
                          : 'hover:bg-slate-50 text-slate-800'
                      }`}
                    >
                      <div className="min-w-0 flex-1">
                        <p className="text-xs font-mono font-medium truncate">
                          {opt.id}
                        </p>
                        {opt.label !== opt.id && (
                          <p className="text-[11px] text-slate-500 truncate">
                            {opt.label.replace(`${opt.id} — `, '')}
                          </p>
                        )}
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        {opt.isFree && (
                          <span className="text-[10px] font-semibold text-emerald-700">
                            :free
                          </span>
                        )}
                        {isSelected && (
                          <Check className="w-3.5 h-3.5 text-[#1D4ED8]" />
                        )}
                      </div>
                    </button>
                  );
                })
              )}

              {/* Always keep manual custom model option at bottom */}
              <button
                type="button"
                disabled={disabled}
                onClick={() =>
                  onUpdateProviderConfig('openrouter', {
                    selectedModel: CUSTOM_MODEL_VALUE,
                  })
                }
                className={`w-full px-3 py-2 text-left text-xs font-medium transition-colors min-h-[38px] ${
                  config.selectedModel === CUSTOM_MODEL_VALUE
                    ? 'bg-blue-50/80 text-[#1D4ED8] font-semibold'
                    : 'text-slate-600 hover:bg-slate-50'
                }`}
              >
                + Tự nhập mã model OpenRouter thủ công...
              </button>
            </div>

            {filteredModels.length > 120 && (
              <p className="text-[11px] text-slate-500">
                Đang hiển thị 120/{filteredModels.length} kết quả. Gõ thêm từ khóa để thu hẹp.
              </p>
            )}

            {(config.selectedModel === CUSTOM_MODEL_VALUE ||
              !config.selectedModel) && (
              <input
                type="text"
                value={config.customModel}
                disabled={disabled}
                onChange={(e) =>
                  onUpdateProviderConfig('openrouter', {
                    customModel: e.target.value,
                  })
                }
                placeholder="Nhập chính xác mã model (VD: deepseek/deepseek-chat)"
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-mono text-slate-900 placeholder:font-sans placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]/20 focus:border-[#1D4ED8] disabled:bg-slate-50 min-h-[42px]"
              />
            )}
          </div>
        ) : (
          <>
            {/* Quick filter input when Groq/Custom has many scanned models */}
            {provider !== 'gemini' && config.scannedModels.length > 15 && (
              <input
                type="text"
                value={modelFilter}
                disabled={disabled}
                onChange={(e) => setModelFilter(e.target.value)}
                placeholder="Lọc nhanh tên model (VD: qwen, llama, deepseek...)"
                className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs text-slate-800 placeholder:text-slate-400 focus:outline-none focus:bg-white focus:border-[#1D4ED8] min-h-[36px]"
              />
            )}

            {showDropdown ? (
              <>
                <select
                  id="ai-model-select"
                  value={config.selectedModel || CUSTOM_MODEL_VALUE}
                  disabled={disabled}
                  onChange={(e) =>
                    onUpdateProviderConfig(provider, {
                      selectedModel: e.target.value,
                    })
                  }
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-xs sm:text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]/20 focus:border-[#1D4ED8] disabled:bg-slate-50 disabled:text-slate-500 min-h-[44px]"
                >
                  {mergedDropdownOptions.map((opt) => (
                    <option key={opt.id} value={opt.id}>
                      {opt.label}
                    </option>
                  ))}
                </select>

                {(config.selectedModel === CUSTOM_MODEL_VALUE ||
                  !config.selectedModel) && (
                  <input
                    type="text"
                    value={config.customModel}
                    disabled={disabled}
                    onChange={(e) =>
                      onUpdateProviderConfig(provider, {
                        customModel: e.target.value,
                      })
                    }
                    placeholder={
                      provider === 'gemini'
                        ? 'Nhập mã model (VD: gemini-2.5-pro, gemini-4-hydrogen...)'
                        : 'Nhập chính xác mã model (VD: deepseek/deepseek-chat)'
                    }
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-mono text-slate-900 placeholder:font-sans placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]/20 focus:border-[#1D4ED8] disabled:bg-slate-50 min-h-[42px]"
                  />
                )}
              </>
            ) : (
              <input
                id="ai-model-select"
                type="text"
                value={config.customModel || config.selectedModel}
                disabled={disabled}
                onChange={(e) =>
                  onUpdateProviderConfig(provider, {
                    selectedModel: CUSTOM_MODEL_VALUE,
                    customModel: e.target.value,
                  })
                }
                placeholder="Nhập tên model bất kỳ (VD: gpt-4o-mini, deepseek-chat...)"
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-mono text-slate-900 placeholder:font-sans placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]/20 focus:border-[#1D4ED8] disabled:bg-slate-50 min-h-[44px]"
              />
            )}
          </>
        )}

        {provider === 'gemini' && (
          <p className="text-[11px] text-slate-500 leading-relaxed">
            Gemini dùng khóa API tích hợp sẵn của hệ thống và tự động bật safetySettings: BLOCK_NONE cho cả 4 danh mục.
          </p>
        )}
      </div>

      {/* Quick Cross-Device Config Sync Section */}
      <div className="pt-3 border-t border-slate-100 space-y-2.5">
        <div className="flex items-baseline justify-between gap-2">
          <span className="text-xs font-semibold text-slate-800">
            🔄 Đồng bộ cấu hình nhanh sang máy khác
          </span>
        </div>

        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={() => void handleCopySyncCode()}
            className={`inline-flex items-center justify-center gap-1.5 px-2.5 py-2 text-xs font-semibold rounded-lg border transition-colors whitespace-nowrap min-h-[40px] ${
              copiedSync
                ? 'border-emerald-300 bg-emerald-50 text-emerald-800'
                : 'border-slate-300 bg-white text-slate-800 hover:bg-slate-50'
            }`}
          >
            {copiedSync ? (
              <>
                <Check className="w-3.5 h-3.5 text-emerald-600" />
                <span>Đã sao chép!</span>
              </>
            ) : (
              <span>📤 Copy mã cài đặt</span>
            )}
          </button>
          <button
            type="button"
            disabled={disabled}
            onClick={() => {
              setSyncError(null);
              setShowSyncImportBox((v) => !v);
            }}
            className={`inline-flex items-center justify-center gap-1.5 px-2.5 py-2 text-xs font-semibold rounded-lg border transition-colors whitespace-nowrap min-h-[40px] disabled:opacity-50 ${
              showSyncImportBox
                ? 'border-[#1D4ED8] bg-blue-50/70 text-[#1D4ED8]'
                : 'border-slate-300 bg-white text-slate-800 hover:bg-slate-50'
            }`}
          >
            <span>📥 Dán mã cài đặt</span>
          </button>
        </div>

        {showSyncImportBox && (
          <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 space-y-2">
            <p className="text-[11px] text-slate-600 leading-relaxed">
              Dán chuỗi mã đã copy từ máy tính hoặc điện thoại khác để tự động điền toàn bộ API Key, Base URL và Model:
            </p>
            <textarea
              rows={3}
              value={syncInputCode}
              disabled={disabled}
              onChange={(e) => {
                setSyncError(null);
                setSyncInputCode(e.target.value);
              }}
              placeholder="Dán mã bắt đầu bằng DTA1:... vào đây"
              className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-2 text-[11px] font-mono text-slate-900 placeholder:font-sans placeholder:text-slate-400 focus:outline-none focus:border-[#1D4ED8] resize-none"
            />
            {syncError && (
              <p className="text-[11px] text-red-700 leading-relaxed">
                {syncError}
              </p>
            )}
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={disabled}
                onClick={() => void handlePasteSyncFromClipboard()}
                className="px-2.5 py-1.5 text-xs font-medium rounded-md border border-slate-300 bg-white text-slate-700 hover:bg-slate-50 min-h-[36px] whitespace-nowrap"
              >
                📋 Dán nhanh
              </button>
              <button
                type="button"
                disabled={disabled || !syncInputCode.trim()}
                onClick={handleApplySyncCode}
                className="flex-1 px-3 py-1.5 text-xs font-semibold rounded-md bg-[#1D4ED8] text-white hover:bg-[#1E40AF] disabled:bg-slate-200 disabled:text-slate-500 min-h-[36px] whitespace-nowrap"
              >
                Áp dụng cấu hình
              </button>
              <button
                type="button"
                onClick={() => {
                  setShowSyncImportBox(false);
                  setSyncError(null);
                }}
                className="px-2.5 py-1.5 text-xs font-medium rounded-md text-slate-600 hover:text-slate-900 min-h-[36px]"
              >
                Đóng
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
