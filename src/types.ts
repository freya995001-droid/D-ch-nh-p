export type SourceLanguage = 'en' | 'zh';

export type InputMode = 'file' | 'paste';

export type SidebarTab = 'file' | 'paste' | 'history';

export type AiProviderId = 'gemini' | 'openrouter' | 'groq' | 'custom';

export type StoryGenre =
  | 'light_novel'
  | 'tien_hiep'
  | 'ngon_tinh'
  | 'scifi_fantasy'
  | 'trinh_tham';

export type ReaderTheme = 'light' | 'sepia' | 'dark';

export interface GenreOption {
  id: StoryGenre;
  label: string;
  description: string;
}

export const GENRE_OPTIONS: GenreOption[] = [
  {
    id: 'light_novel',
    label: 'Light Novel / Hiện đại',
    description: 'Trẻ trung, hội thoại tự nhiên, mượt mà',
  },
  {
    id: 'tien_hiep',
    label: 'Tiên hiệp / Cổ trang',
    description: 'Trang nhã, Hán Việt chuẩn, xưng hô cổ điển',
  },
  {
    id: 'ngon_tinh',
    label: 'Ngôn tình',
    description: 'Tinh tế, giàu cảm xúc và chiều sâu tâm lý',
  },
  {
    id: 'scifi_fantasy',
    label: 'Sci-Fi / Fantasy',
    description: 'Sắc nét, chuẩn thuật ngữ ma pháp & viễn tưởng',
  },
  {
    id: 'trinh_tham',
    label: 'Trinh thám',
    description: 'Chặt chẽ, sắc bén, giữ trọn nhịp kịch tính',
  },
];

export interface ExtractedImage {
  id: string; // e.g. IMG_001
  tag: string; // e.g. [[IMG_001]]
  dataUrl: string; // PNG data URL
  width: number; // Original pixel width
  height: number; // Original pixel height
  pageNumber?: number;
}

export interface ParsedDocument {
  fileName: string;
  fileSize: number;
  fileType: 'docx' | 'pdf' | 'text';
  rawText: string; // Full document text with [[IMG_XXX]] on standalone lines
  images: Record<string, ExtractedImage>; // keyed by tag e.g. "[[IMG_001]]"
  imageOrder: string[]; // ordered list of tags
  pageCount?: number;
  paragraphCount: number;
  charCount: number;
  detectedLanguage: SourceLanguage;
}

export interface HistorySessionRecord {
  id: string;
  title: string;
  inputMode: InputMode;
  fileType: 'docx' | 'pdf' | 'text';
  fileName: string;
  fileSize: number;
  pageCount?: number;
  updatedAt: number;
  sourceLang: SourceLanguage;
  genre: StoryGenre;
  glossary: string;
  rawText: string;
  segments: string[];
  images: Record<string, ExtractedImage>;
  imageOrder: string[];
  paragraphCount: number;
  charCount: number;
  translatedChunks: string[];
  completedCount: number;
  totalCount: number;
  recoveredImageCount: number;
}

export interface ModelOption {
  id: string;
  label: string;
}

export interface ScannedModel {
  id: string;
  name?: string;
  isFree?: boolean;
}

export interface CleanHanziFailureItem {
  groupIndex: number;
  totalGroups: number;
  paragraphCount: number;
  reasonType: 'safety_block' | 'rate_limit' | 'empty' | 'still_hanzi' | 'api_error';
  finishReason?: string;
  statusCode?: number;
  summary: string;
  rawError: string;
  sampleSnippet: string;
}

export interface CleanHanziReport {
  provider: AiProviderId;
  model: string;
  totalDirtyParagraphs: number;
  totalGroups: number;
  processedGroups: number;
  cleanedParagraphs: number;
  remainingDirtyParagraphs: number;
  stoppedByUser: boolean;
  failures: CleanHanziFailureItem[];
}

export const DEFAULT_MODEL = 'gemini-2.5-flash-lite';
export const FALLBACK_MODEL = 'gemini-2.5-flash-lite';
export const CUSTOM_MODEL_VALUE = '__custom__';

export const OPENROUTER_DEFAULT_URL =
  'https://openrouter.ai/api/v1/chat/completions';
export const GROQ_DEFAULT_URL =
  'https://api.groq.com/openai/v1/chat/completions';

export const PROVIDER_TABS: Array<{
  id: AiProviderId;
  label: string;
  shortLabel: string;
  badgeText: string;
}> = [
  {
    id: 'gemini',
    label: 'Gemini (Mặc định)',
    shortLabel: 'Gemini',
    badgeText: 'Mặc định · BLOCK_NONE',
  },
  {
    id: 'openrouter',
    label: 'OpenRouter (Miễn phí / Trả phí)',
    shortLabel: 'OpenRouter',
    badgeText: 'Miễn phí / Trả phí',
  },
  {
    id: 'groq',
    label: 'Groq (Miễn phí siêu nhanh)',
    shortLabel: 'Groq',
    badgeText: 'Siêu nhanh',
  },
  {
    id: 'custom',
    label: 'Tùy chỉnh (Chuẩn OpenAI)',
    shortLabel: 'Tùy chỉnh',
    badgeText: 'Chuẩn OpenAI',
  },
];

export const MODEL_OPTIONS: ModelOption[] = [
  {
    id: 'gemini-2.5-flash-lite',
    label: 'gemini-2.5-flash-lite (Hạn mức miễn phí cao, ít lỗi 429 — Khuyên dùng)',
  },
  {
    id: 'gemini-2.5-flash',
    label: 'gemini-2.5-flash (Cân bằng tốc độ & chất lượng)',
  },
  {
    id: 'gemini-3.8-flash',
    label: 'gemini-3.8-flash',
  },
  {
    id: 'gemini-3.5-flash-lite',
    label: 'gemini-3.5-flash-lite',
  },
  {
    id: CUSTOM_MODEL_VALUE,
    label: 'Tự nhập tên model khác...',
  },
];

export const OPENROUTER_PRESET_MODELS: ModelOption[] = [
  {
    id: 'openrouter/free',
    label: 'openrouter/free (Tự chọn model miễn phí — Khuyên dùng)',
  },
  {
    id: 'deepseek/deepseek-chat',
    label: 'deepseek/deepseek-chat (Dịch tiểu thuyết mượt, ít chặn nhạy cảm)',
  },
  {
    id: 'deepseek/deepseek-chat-v3-0324:free',
    label: 'deepseek/deepseek-chat-v3-0324:free (Miễn phí — DeepSeek V3)',
  },
  {
    id: 'qwen/qwen3.8-27b:free',
    label: 'qwen/qwen3.8-27b:free (Miễn phí — Dịch Tiếng Trung & Việt mượt)',
  },
  {
    id: 'deepseek/deepseek-r1:free',
    label: 'deepseek/deepseek-r1:free (Miễn phí)',
  },
  {
    id: CUSTOM_MODEL_VALUE,
    label: 'Tự nhập tên model khác...',
  },
];

export const GROQ_PRESET_MODELS: ModelOption[] = [
  {
    id: 'llama-3.3-70b-versatile',
    label: 'llama-3.3-70b-versatile (Nhanh, ổn định — Khuyên dùng)',
  },
  {
    id: 'qwen/qwen3-32b',
    label: 'qwen/qwen3-32b (Tốt cho truyện Tiếng Trung)',
  },
  {
    id: 'meta-llama/llama-4-scout-17b-16e-instruct',
    label: 'meta-llama/llama-4-scout-17b-16e-instruct',
  },
  {
    id: CUSTOM_MODEL_VALUE,
    label: 'Tự nhập tên model khác...',
  },
];

export interface ProviderConfig {
  baseUrl: string;
  apiKey: string;
  selectedModel: string;
  customModel: string;
  scannedModels: ScannedModel[];
}

export interface AiSettingsState {
  activeProvider: AiProviderId;
  providers: Record<AiProviderId, ProviderConfig>;
}

export type TranslationStatus =
  | 'idle'
  | 'translating'
  | 'cooldown'
  | 'retrying'
  | 'paused'
  | 'completed'
  | 'error';
