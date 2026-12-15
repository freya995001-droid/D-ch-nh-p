import {
  DEFAULT_MODEL,
  GROQ_DEFAULT_URL,
  OPENROUTER_DEFAULT_URL,
  type AiSettingsState,
} from '../types';

const AI_SETTINGS_KEY = 'novel_ai_provider_settings_v2';
const LEGACY_MODEL_PREF_KEY = 'novel_ai_selected_model_v1';

export function getDefaultAiSettings(): AiSettingsState {
  return {
    activeProvider: 'gemini',
    providers: {
      gemini: {
        baseUrl: '',
        apiKey: '',
        selectedModel: DEFAULT_MODEL,
        customModel: '',
        scannedModels: [],
      },
      openrouter: {
        baseUrl: OPENROUTER_DEFAULT_URL,
        apiKey: '',
        selectedModel: 'openrouter/free',
        customModel: '',
        scannedModels: [],
      },
      groq: {
        baseUrl: GROQ_DEFAULT_URL,
        apiKey: '',
        selectedModel: 'llama-3.3-70b-versatile',
        customModel: '',
        scannedModels: [],
      },
      custom: {
        baseUrl: '',
        apiKey: '',
        selectedModel: '',
        customModel: '',
        scannedModels: [],
      },
    },
  };
}

export function loadAiSettings(): AiSettingsState {
  const defaults = getDefaultAiSettings();
  try {
    const raw = window.localStorage.getItem(AI_SETTINGS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<AiSettingsState>;
      return {
        activeProvider:
          parsed.activeProvider === 'openrouter' ||
          parsed.activeProvider === 'groq' ||
          parsed.activeProvider === 'custom'
            ? parsed.activeProvider
            : 'gemini',
        providers: {
          gemini: {
            ...defaults.providers.gemini,
            ...(parsed.providers?.gemini || {}),
            // Gemini always uses built-in server-side key
            apiKey: '',
          },
          openrouter: {
            ...defaults.providers.openrouter,
            ...(parsed.providers?.openrouter || {}),
            baseUrl:
              parsed.providers?.openrouter?.baseUrl || OPENROUTER_DEFAULT_URL,
          },
          groq: {
            ...defaults.providers.groq,
            ...(parsed.providers?.groq || {}),
            baseUrl: parsed.providers?.groq?.baseUrl || GROQ_DEFAULT_URL,
          },
          custom: {
            ...defaults.providers.custom,
            ...(parsed.providers?.custom || {}),
          },
        },
      };
    }

    // Migrate legacy Gemini model preference if present
    const legacy = window.localStorage.getItem(LEGACY_MODEL_PREF_KEY);
    if (legacy) {
      const parsedLegacy = JSON.parse(legacy) as {
        selectedOption?: string;
        customModel?: string;
      };
      if (parsedLegacy.selectedOption) {
        defaults.providers.gemini.selectedModel = parsedLegacy.selectedOption;
      }
      if (parsedLegacy.customModel) {
        defaults.providers.gemini.customModel = parsedLegacy.customModel;
      }
    }
  } catch {
    return defaults;
  }
  return defaults;
}

export function saveAiSettings(settings: AiSettingsState): void {
  try {
    // Strip scannedModels if excessively large (keep up to 400 entries) to keep localStorage fast
    const trimmed: AiSettingsState = {
      activeProvider: settings.activeProvider,
      providers: {
        gemini: { ...settings.providers.gemini, apiKey: '', scannedModels: [] },
        openrouter: {
          ...settings.providers.openrouter,
          scannedModels: settings.providers.openrouter.scannedModels.slice(0, 400),
        },
        groq: {
          ...settings.providers.groq,
          scannedModels: settings.providers.groq.scannedModels.slice(0, 200),
        },
        custom: {
          ...settings.providers.custom,
          scannedModels: settings.providers.custom.scannedModels.slice(0, 200),
        },
      },
    };
    window.localStorage.setItem(AI_SETTINGS_KEY, JSON.stringify(trimmed));
  } catch {
    // ignore storage errors
  }
}

const SYNC_PREFIX = 'DTA1:';

interface CompactSyncPayload {
  v?: number;
  ap?: string;
  p?: {
    gemini?: { sm?: string; cm?: string };
    openrouter?: { u?: string; k?: string; sm?: string; cm?: string };
    groq?: { u?: string; k?: string; sm?: string; cm?: string };
    custom?: { u?: string; k?: string; sm?: string; cm?: string };
  };
}

/**
 * Encodes all AI settings (active provider, Base URLs, API keys, selected & custom models)
 * into a compact Base64 string for 1-click cross-device syncing.
 */
export function encodeAiSettingsSyncCode(settings: AiSettingsState): string {
  const payload: CompactSyncPayload = {
    v: 1,
    ap: settings.activeProvider,
    p: {
      gemini: {
        sm: settings.providers.gemini.selectedModel,
        cm: settings.providers.gemini.customModel,
      },
      openrouter: {
        u: settings.providers.openrouter.baseUrl,
        k: settings.providers.openrouter.apiKey,
        sm: settings.providers.openrouter.selectedModel,
        cm: settings.providers.openrouter.customModel,
      },
      groq: {
        u: settings.providers.groq.baseUrl,
        k: settings.providers.groq.apiKey,
        sm: settings.providers.groq.selectedModel,
        cm: settings.providers.groq.customModel,
      },
      custom: {
        u: settings.providers.custom.baseUrl,
        k: settings.providers.custom.apiKey,
        sm: settings.providers.custom.selectedModel,
        cm: settings.providers.custom.customModel,
      },
    },
  };

  const json = JSON.stringify(payload);
  const bytes = new TextEncoder().encode(json);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return `${SYNC_PREFIX}${btoa(binary)}`;
}

/**
 * Decodes a Base64 sync string back into a complete validated AiSettingsState,
 * preserving any previously scanned model lists on this device.
 */
export function decodeAiSettingsSyncCode(
  rawCode: string,
  current: AiSettingsState
): AiSettingsState {
  const cleaned = rawCode.trim().replace(/\s+/g, '');
  if (!cleaned) {
    throw new Error('Vui lòng dán mã cài đặt trước khi áp dụng.');
  }

  const base64Part = cleaned.startsWith(SYNC_PREFIX)
    ? cleaned.slice(SYNC_PREFIX.length)
    : cleaned;

  let jsonStr: string;
  try {
    const binary = atob(base64Part);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    jsonStr = new TextDecoder().decode(bytes);
  } catch {
    throw new Error(
      'Mã cài đặt không đúng định dạng Base64. Hãy kiểm tra lại xem đã copy đủ chuỗi chưa.'
    );
  }

  let parsed: CompactSyncPayload;
  try {
    parsed = JSON.parse(jsonStr) as CompactSyncPayload;
  } catch {
    throw new Error('Dữ liệu trong mã cài đặt bị lỗi hoặc không hợp lệ.');
  }

  if (!parsed || typeof parsed !== 'object' || !parsed.p) {
    throw new Error('Mã cài đặt không chứa cấu hình AI hợp lệ.');
  }

  const defaults = getDefaultAiSettings();
  const ap =
    parsed.ap === 'openrouter' ||
    parsed.ap === 'groq' ||
    parsed.ap === 'custom'
      ? parsed.ap
      : 'gemini';

  return {
    activeProvider: ap,
    providers: {
      gemini: {
        ...defaults.providers.gemini,
        selectedModel:
          parsed.p.gemini?.sm || current.providers.gemini.selectedModel,
        customModel: parsed.p.gemini?.cm ?? '',
        apiKey: '',
        scannedModels: [],
      },
      openrouter: {
        ...defaults.providers.openrouter,
        baseUrl: parsed.p.openrouter?.u || OPENROUTER_DEFAULT_URL,
        apiKey: parsed.p.openrouter?.k ?? '',
        selectedModel:
          parsed.p.openrouter?.sm || defaults.providers.openrouter.selectedModel,
        customModel: parsed.p.openrouter?.cm ?? '',
        scannedModels: current.providers.openrouter.scannedModels || [],
      },
      groq: {
        ...defaults.providers.groq,
        baseUrl: parsed.p.groq?.u || GROQ_DEFAULT_URL,
        apiKey: parsed.p.groq?.k ?? '',
        selectedModel:
          parsed.p.groq?.sm || defaults.providers.groq.selectedModel,
        customModel: parsed.p.groq?.cm ?? '',
        scannedModels: current.providers.groq.scannedModels || [],
      },
      custom: {
        ...defaults.providers.custom,
        baseUrl: parsed.p.custom?.u ?? '',
        apiKey: parsed.p.custom?.k ?? '',
        selectedModel: parsed.p.custom?.sm ?? '',
        customModel: parsed.p.custom?.cm ?? '',
        scannedModels: current.providers.custom.scannedModels || [],
      },
    },
  };
}
