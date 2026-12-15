import type {
  AiProviderId,
  ScannedModel,
  SourceLanguage,
  StoryGenre,
} from '../types';

export interface TranslateChunkParams {
  text: string;
  sourceLang: SourceLanguage;
  genre: StoryGenre;
  glossary: string;
  previousContext: string;
  provider: AiProviderId;
  model: string;
  baseUrl?: string;
  apiKey?: string;
  mode?: 'translate' | 'clean_hanzi';
  signal?: AbortSignal;
}

export class TranslateApiError extends Error {
  statusCode: number;
  retryable: boolean;
  rawError: string;
  finishReason?: string;
  blocked?: boolean;

  constructor(
    message: string,
    statusCode: number,
    rawError?: string,
    options?: { finishReason?: string; blocked?: boolean }
  ) {
    super(message);
    this.name = 'TranslateApiError';
    this.statusCode = statusCode;
    this.rawError = rawError || message;
    this.finishReason = options?.finishReason;
    this.blocked = Boolean(options?.blocked);
    this.retryable =
      !this.blocked &&
      (statusCode === 429 ||
        statusCode === 503 ||
        statusCode === 502 ||
        statusCode === 504 ||
        statusCode === 0);
  }
}

export async function translateChunkRequest(
  params: TranslateChunkParams
): Promise<string> {
  let response: Response;
  try {
    response = await fetch('/api/translate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        text: params.text,
        sourceLang: params.sourceLang,
        genre: params.genre,
        glossary: params.glossary,
        previousContext: params.previousContext,
        provider: params.provider,
        model: params.model,
        baseUrl: params.baseUrl,
        apiKey: params.apiKey,
        mode: params.mode || 'translate',
      }),
      signal: params.signal,
    });
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw err;
    }
    const rawMsg = err instanceof Error ? err.message : 'Network error';
    throw new TranslateApiError(
      'Mất kết nối mạng tạm thời. Hệ thống sẽ tự động thử lại.',
      0,
      rawMsg
    );
  }

  let data: {
    translatedText?: string;
    error?: string;
    statusCode?: number;
    rawError?: string;
    finishReason?: string;
    blocked?: boolean;
  } = {};
  try {
    data = await response.json();
  } catch {
    // non-JSON response
  }

  if (!response.ok) {
    const status = data.statusCode || response.status;
    const msg =
      data.error ||
      (status === 429
        ? 'API đang giới hạn tốc độ (429).'
        : status === 503
          ? 'Máy chủ AI đang bận (503).'
          : `Lỗi dịch thuật (mã ${status}).`);
    throw new TranslateApiError(msg, status, data.rawError || msg, {
      finishReason: data.finishReason,
      blocked: data.blocked,
    });
  }

  if (typeof data.translatedText !== 'string' || !data.translatedText.trim()) {
    throw new TranslateApiError(
      'AI trả về nội dung trống.',
      502,
      data.finishReason
        ? `Empty response (finishReason=${data.finishReason})`
        : 'Empty response from model.',
      { finishReason: data.finishReason, blocked: data.blocked }
    );
  }

  return data.translatedText;
}

export async function scanProviderModels(params: {
  provider: AiProviderId;
  baseUrl?: string;
  apiKey?: string;
}): Promise<ScannedModel[]> {
  const response = await fetch('/api/models', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });

  let data: {
    models?: ScannedModel[];
    error?: string;
    rawError?: string;
  } = {};

  try {
    data = await response.json();
  } catch {
    // ignore
  }

  if (!response.ok) {
    throw new Error(
      data.rawError
        ? `${data.error || 'Lỗi quét model'}: ${data.rawError}`
        : data.error || `Không thể quét danh sách model (mã ${response.status}).`
    );
  }

  return Array.isArray(data.models) ? data.models : [];
}
