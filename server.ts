import 'dotenv/config';
import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import {
  GoogleGenAI,
  HarmBlockThreshold,
  HarmCategory,
} from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;

const DEFAULT_GEMINI_MODEL = 'gemini-2.5-flash-lite';
const OPENROUTER_CHAT_URL = 'https://openrouter.ai/api/v1/chat/completions';
const OPENROUTER_MODELS_URL = 'https://openrouter.ai/api/v1/models';
const GROQ_CHAT_URL = 'https://api.groq.com/openai/v1/chat/completions';
const GROQ_MODELS_URL = 'https://api.groq.com/openai/v1/models';

const GEMINI_SAFETY_SETTINGS = [
  {
    category: HarmCategory.HARM_CATEGORY_HARASSMENT,
    threshold: HarmBlockThreshold.BLOCK_NONE,
  },
  {
    category: HarmCategory.HARM_CATEGORY_HATE_SPEECH,
    threshold: HarmBlockThreshold.BLOCK_NONE,
  },
  {
    category: HarmCategory.HARM_CATEGORY_SEXUALLY_EXPLICIT,
    threshold: HarmBlockThreshold.BLOCK_NONE,
  },
  {
    category: HarmCategory.HARM_CATEGORY_DANGEROUS_CONTENT,
    threshold: HarmBlockThreshold.BLOCK_NONE,
  },
];

const GENRE_PROMPTS: Record<string, string> = {
  light_novel:
    'Thể loại Light Novel / Hiện đại: Văn phong trẻ trung, tự nhiên, sinh động như bản xuất bản chính thức. Hội thoại mượt mà, giàu sắc thái biểu cảm và hợp tuổi nhân vật (tôi - cậu, anh - em, tớ - cậu...). Không dịch cứng nhắc hay sặc mùi convert.',
  tien_hiep:
    'Thể loại Tiên hiệp / Cổ trang: Văn phong trang nhã, có khí chất kiếm hiệp - tiên hiệp cổ điển nhưng vẫn dễ đọc, giàu hình ảnh. Chuyển ngữ khéo léo thuật ngữ tu tiên, cảnh giới, chiêu thức bằng từ Hán Việt tự nhiên (đạo hữu, linh khí, tông môn, tiên tử...). Xưng hô chuẩn cổ trang (ta - ngươi, tại hạ - các hạ, sư tôn - đệ tử, hắn - nàng...). Tuyệt đối tránh lối dịch thô kiểu convert.',
  ngon_tinh:
    'Thể loại Ngôn tình: Văn phong mềm mại, tinh tế, giàu cảm xúc và chiều sâu tâm lý nhân vật. Giữ trọn sự lãng mạn, day dứt hoặc ngọt ngào của nguyên tác, xưng hô tự nhiên, thống nhất (anh - em, cô - anh, hắn - nàng...).',
  scifi_fantasy:
    'Thể loại Sci-Fi / Fantasy: Văn phong sắc nét, giàu trí tưởng tượng, mạch lạc như tiểu thuyết giả tưởng xuất bản. Dịch chuẩn xác thuật ngữ khoa học viễn tưởng, hệ thống ma pháp, chủng tộc và địa danh; giữ tên riêng phương Tây hợp lý, không phiên âm gượng gạo.',
  trinh_tham:
    'Thể loại Trinh thám: Văn phong chặt chẽ, lạnh lùng, sắc sảo và giàu kịch tính. Giữ nguyên tính logic của manh mối, lời khai, suy luận và nhịp điệu hồi hộp của tác giả.',
};

type AiProviderId = 'gemini' | 'openrouter' | 'groq' | 'custom';

interface TranslateRequestBody {
  text?: string;
  sourceLang?: 'en' | 'zh';
  genre?: string;
  glossary?: string;
  previousContext?: string;
  provider?: AiProviderId;
  model?: string;
  baseUrl?: string;
  apiKey?: string;
  mode?: 'translate' | 'clean_hanzi';
}

interface ModelsRequestBody {
  provider?: AiProviderId;
  baseUrl?: string;
  apiKey?: string;
}

function getGeminiClient() {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw Object.assign(
      new Error('Chưa cấu hình GEMINI_API_KEY trên máy chủ.'),
      { statusCode: 500 }
    );
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

/**
 * Validates external OpenAI-compatible API URLs to ensure HTTPS and block private/metadata hosts (SSRF protection).
 */
function validateExternalApiUrl(rawUrl: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw Object.assign(new Error('Base URL không đúng định dạng URL hợp lệ.'), {
      statusCode: 400,
    });
  }

  if (parsed.protocol !== 'https:') {
    throw Object.assign(
      new Error('Base URL bắt buộc phải sử dụng giao thức HTTPS an toàn.'),
      { statusCode: 400 }
    );
  }

  const host = parsed.hostname.toLowerCase();
  const blockedPatterns = [
    /^localhost$/,
    /^127\./,
    /^10\./,
    /^192\.168\./,
    /^169\.254\./,
    /^0\.0\.0\.0$/,
    /^\[?::1\]?$/,
    /^172\.(1[6-9]|2\d|3[01])\./,
    /\.internal$/,
    /\.local$/,
  ];

  if (blockedPatterns.some((re) => re.test(host))) {
    throw Object.assign(
      new Error('Base URL không được trỏ vào địa chỉ mạng nội bộ.'),
      { statusCode: 400 }
    );
  }

  return parsed;
}

function deriveModelsUrl(provider: AiProviderId, baseUrl?: string): string {
  if (provider === 'openrouter') return OPENROUTER_MODELS_URL;
  if (provider === 'groq') return GROQ_MODELS_URL;

  const trimmed = (baseUrl || '').trim().replace(/\/+$/, '');
  if (!trimmed) {
    throw Object.assign(
      new Error('Vui lòng nhập Base URL trước khi quét danh sách Model.'),
      { statusCode: 400 }
    );
  }

  if (trimmed.endsWith('/chat/completions')) {
    return trimmed.replace(/\/chat\/completions$/, '/models');
  }
  if (trimmed.endsWith('/completions')) {
    return trimmed.replace(/\/completions$/, '/models');
  }
  if (trimmed.endsWith('/models')) {
    return trimmed;
  }
  return `${trimmed}/models`;
}

function buildSystemInstruction(
  sourceLang: 'en' | 'zh',
  genre: string,
  glossary: string
): string {
  const langLabel = sourceLang === 'zh' ? 'Tiếng Trung' : 'Tiếng Anh';
  const genreRule = GENRE_PROMPTS[genre] || GENRE_PROMPTS.light_novel;

  const glossaryBlock = glossary.trim()
    ? `\n\nBẢNG NHÂN VẬT & QUY ƯỚC XƯNG HÔ (BẮT BUỘC TUÂN THỦ TUYỆT ĐỐI):\n${glossary.trim()}`
    : '';

  return `Bạn là biên dịch viên văn học chuyên nghiệp, chuyên dịch tiểu thuyết từ ${langLabel} sang Tiếng Việt chuẩn xuất bản.

PHONG CÁCH DỊCH:
${genreRule}

NGUYÊN TẮC BẮT BUỘC:
1. BẮT BUỘC dịch 100% nội dung sang Tiếng Việt tự nhiên. TUYỆT ĐỐI KHÔNG được để sót hay chép lại bất kỳ ký tự chữ Hán (Tiếng Trung) nào trong bản dịch. Chuyển đổi toàn bộ tên riêng sang âm Hán Việt.
2. Dịch mượt mà, tự nhiên, giàu văn vẻ Tiếng Việt; tuyệt đối KHÔNG dịch word-by-word, KHÔNG để sót chữ ngoại ngữ hay lỗi dịch máy/convert.
3. Giữ nguyên cấu trúc đoạn văn và tiêu đề chương của bản gốc. Ngăn cách giữa các đoạn văn bằng một dòng trống.
4. QUY TẮC SỐNG CÒN VỀ THẺ ẢNH MINH HỌA:
   - Trong văn bản gốc có thể xuất hiện các thẻ đánh dấu dạng [[IMG_001]], [[IMG_002]]...
   - BẮT BUỘC giữ nguyên chính xác 100% mọi thẻ [[IMG_XXX]] xuất hiện trong phần cần dịch, đặt mỗi thẻ trên MỘT DÒNG RIÊNG BIỆT (tách khỏi đoạn văn bằng dòng trống trước và sau), ở ĐÚNG VỊ TRÍ tương ứng với mạch truyện gốc.
   - TUYỆT ĐỐI KHÔNG xóa, không dịch, không đổi tên, không thêm ngoặc thừa hay gộp thẻ [[IMG_XXX]] vào cùng dòng với câu văn.
5. Nếu có phần [NGỮ CẢNH THAM KHẢO], chỉ dùng để hiểu mạch truyện và thống nhất đại từ xưng hô; TUYỆT ĐỐI KHÔNG dịch lại hoặc lặp lại phần ngữ cảnh đó trong kết quả.
6. Chỉ trả về duy nhất nội dung bản dịch Tiếng Việt (kèm các thẻ [[IMG_XXX]] nếu có). Không thêm lời mở đầu, giải thích, ghi chú hay ký tự markdown thừa.${glossaryBlock}`;
}

function buildCleanHanziSystemInstruction(
  genre: string,
  glossary: string,
  hasBatchMarkers: boolean
): string {
  const genreRule = GENRE_PROMPTS[genre] || GENRE_PROMPTS.light_novel;
  const glossaryBlock = glossary.trim()
    ? `\n\nCHARACTER GLOSSARY & PRONOUNS (STRICTLY FOLLOW):\n${glossary.trim()}`
    : '';
  const markerRule = hasBatchMarkers
    ? '\n- The input contains numbered paragraph markers like <<<P1>>>, <<<P2>>> on their own lines. You MUST keep EVERY <<<P1>>>, <<<P2>>>... marker line in exact order before its corresponding Vietnamese translation.'
    : '';

  return `Translate the following Chinese text strictly and completely into fluent, natural Vietnamese. Output ONLY Vietnamese text with ZERO Chinese characters. Preserve all [[IMG_XXX]] tags.

Additional strict rules:
- Convert every Chinese proper name, location, sect, or title into standard Vietnamese (Hán Việt).
- Keep any already-fluent Vietnamese parts natural and cohesive with the newly translated text.
- Style guidance: ${genreRule}
- Do NOT include explanations, notes, pinyin, original Chinese characters, or markdown fences.${markerRule}${glossaryBlock}`;
}

const GEMINI_BLOCKED_FINISH_REASONS = new Set([
  'SAFETY',
  'PROHIBITED_CONTENT',
  'BLOCKLIST',
  'SPII',
  'RECITATION',
  'IMAGE_SAFETY',
]);

function isGemini4Model(modelName: string): boolean {
  return /^gemini-4-/i.test(modelName.trim());
}

function extractStatusCode(err: unknown): number {
  if (!err || typeof err !== 'object') return 500;
  const e = err as Record<string, unknown>;
  const direct = e.status ?? e.statusCode ?? e.code;
  if (typeof direct === 'number' && direct >= 400 && direct <= 599) {
    return direct;
  }
  const msg = String(e.message || '');
  if (
    msg.includes('429') ||
    msg.includes('RESOURCE_EXHAUSTED') ||
    msg.toLowerCase().includes('quota') ||
    msg.toLowerCase().includes('rate limit')
  ) {
    return 429;
  }
  if (
    msg.includes('503') ||
    msg.includes('UNAVAILABLE') ||
    msg.toLowerCase().includes('overloaded')
  ) {
    return 503;
  }
  if (msg.includes('403') || msg.includes('PERMISSION_DENIED')) {
    return 403;
  }
  if (msg.includes('401') || msg.includes('UNAUTHORIZED')) {
    return 401;
  }
  if (msg.includes('400') || msg.includes('API_KEY_INVALID')) {
    return 400;
  }
  return 500;
}

function extractOpenAiResponseMeta(data: unknown): {
  content: string;
  finishReason?: string;
} {
  if (!data || typeof data !== 'object') return { content: '' };
  const root = data as {
    choices?: Array<{
      finish_reason?: string;
      native_finish_reason?: string;
      message?: {
        content?: string | Array<{ type?: string; text?: string }>;
      };
    }>;
  };
  const firstChoice = root.choices?.[0];
  const finishReason =
    firstChoice?.finish_reason || firstChoice?.native_finish_reason || undefined;
  const rawContent = firstChoice?.message?.content;
  if (typeof rawContent === 'string') {
    return { content: rawContent.trim(), finishReason };
  }
  if (Array.isArray(rawContent)) {
    const joined = rawContent
      .map((part) => (typeof part?.text === 'string' ? part.text : ''))
      .join('')
      .trim();
    return { content: joined, finishReason };
  }
  return { content: '', finishReason };
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '4mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });

  /**
   * Scan available models from OpenRouter / Groq / Custom OpenAI-compatible provider
   */
  app.post('/api/models', async (req, res) => {
    try {
      const body = (req.body || {}) as ModelsRequestBody;
      const provider: AiProviderId =
        body.provider === 'openrouter' ||
        body.provider === 'groq' ||
        body.provider === 'custom'
          ? body.provider
          : 'openrouter';
      const apiKey = typeof body.apiKey === 'string' ? body.apiKey.trim() : '';

      const modelsUrlStr = deriveModelsUrl(provider, body.baseUrl);
      const validatedUrl = validateExternalApiUrl(modelsUrlStr);

      if ((provider === 'groq' || provider === 'custom') && !apiKey) {
        res.status(400).json({
          error: 'Vui lòng nhập API Key trước khi quét danh sách Model.',
        });
        return;
      }

      const headers: Record<string, string> = {
        Accept: 'application/json',
      };
      if (apiKey) {
        headers.Authorization = `Bearer ${apiKey}`;
      }
      if (provider === 'openrouter') {
        headers['X-Title'] = 'Tool Dich Truyen AI';
      }

      const upstream = await fetch(validatedUrl.toString(), {
        method: 'GET',
        headers,
      });

      const rawText = await upstream.text();
      if (!upstream.ok) {
        let detail = rawText;
        try {
          const parsedErr = JSON.parse(rawText) as {
            error?: { message?: string } | string;
            message?: string;
          };
          if (typeof parsedErr.error === 'string') detail = parsedErr.error;
          else if (parsedErr.error?.message) detail = parsedErr.error.message;
          else if (parsedErr.message) detail = parsedErr.message;
        } catch {
          // keep rawText
        }
        res.status(upstream.status).json({
          error: `Không thể lấy danh sách model (mã ${upstream.status}).`,
          rawError: detail,
        });
        return;
      }

      let parsedJson: unknown;
      try {
        parsedJson = JSON.parse(rawText);
      } catch {
        res.status(502).json({
          error: 'Phản hồi từ endpoint /models không phải JSON hợp lệ.',
        });
        return;
      }

      const rawList = Array.isArray(parsedJson)
        ? parsedJson
        : Array.isArray((parsedJson as { data?: unknown[] })?.data)
          ? (parsedJson as { data: unknown[] }).data
          : [];

      const seen = new Set<string>();
      const models: Array<{ id: string; name?: string; isFree?: boolean }> = [];

      for (const item of rawList) {
        if (!item || typeof item !== 'object') continue;
        const m = item as {
          id?: string;
          name?: string;
          pricing?: { prompt?: string | number; completion?: string | number };
        };
        const id = typeof m.id === 'string' ? m.id.trim() : '';
        if (!id || seen.has(id)) continue;

        // Filter out non-chat audio/whisper/tts models on Groq so dropdown stays clean for novel translation
        if (
          provider === 'groq' &&
          /(whisper|playai-tts|distil-whisper|guard)/i.test(id)
        ) {
          continue;
        }

        const promptPrice =
          m.pricing?.prompt !== undefined ? Number(m.pricing.prompt) : NaN;
        const completionPrice =
          m.pricing?.completion !== undefined
            ? Number(m.pricing.completion)
            : NaN;
        const isFree =
          provider === 'openrouter'
            ? id === 'openrouter/free' ||
              id.endsWith(':free') ||
              (promptPrice === 0 && completionPrice === 0)
            : undefined;

        seen.add(id);
        models.push({
          id,
          name: typeof m.name === 'string' && m.name !== id ? m.name : undefined,
          isFree,
        });
      }

      // Sort nicely: prioritize :free models first on OpenRouter, then alphabetical
      models.sort((a, b) => {
        if (provider === 'openrouter') {
          const aFree =
            a.id === 'openrouter/free'
              ? 0
              : a.id.endsWith(':free') || a.isFree
                ? 1
                : 2;
          const bFree =
            b.id === 'openrouter/free'
              ? 0
              : b.id.endsWith(':free') || b.isFree
                ? 1
                : 2;
          if (aFree !== bFree) return aFree - bFree;
        }
        return a.id.localeCompare(b.id);
      });

      res.json({ models });
    } catch (err: unknown) {
      const status = extractStatusCode(err);
      const message =
        err instanceof Error ? err.message : 'Lỗi khi quét danh sách model.';
      res.status(status).json({ error: message, rawError: message });
    }
  });

  /**
   * Multi-provider translation endpoint (Gemini SDK with BLOCK_NONE, or OpenRouter / Groq / Custom OpenAI-compatible)
   */
  app.post('/api/translate', async (req, res) => {
    try {
      const body = (req.body || {}) as TranslateRequestBody;
      const text = typeof body.text === 'string' ? body.text : '';
      const sourceLang: 'en' | 'zh' = body.sourceLang === 'zh' ? 'zh' : 'en';
      const genre = typeof body.genre === 'string' ? body.genre : 'light_novel';
      const glossary = typeof body.glossary === 'string' ? body.glossary : '';
      const previousContext =
        typeof body.previousContext === 'string' ? body.previousContext.trim() : '';
      const provider: AiProviderId =
        body.provider === 'openrouter' ||
        body.provider === 'groq' ||
        body.provider === 'custom'
          ? body.provider
          : 'gemini';

      if (!text.trim()) {
        res.status(400).json({ error: 'Nội dung cần dịch đang trống.' });
        return;
      }

      if (text.length > 30000) {
        res.status(400).json({
          error: 'Đoạn văn bản vượt quá giới hạn ký tự cho phép.',
        });
        return;
      }

      const mode = body.mode === 'clean_hanzi' ? 'clean_hanzi' : 'translate';
      const hasBatchMarkers = /<<<P\d+>>>/.test(text);

      const systemInstruction =
        mode === 'clean_hanzi'
          ? buildCleanHanziSystemInstruction(genre, glossary, hasBatchMarkers)
          : buildSystemInstruction(sourceLang, genre, glossary);

      const userPrompt =
        mode === 'clean_hanzi'
          ? `Translate the following Chinese text strictly and completely into fluent, natural Vietnamese. Output ONLY Vietnamese text with ZERO Chinese characters. Preserve all [[IMG_XXX]] tags.${
              hasBatchMarkers
                ? ' Keep every <<<P1>>>, <<<P2>>>... marker line intact in exact order.'
                : ''
            }\n\n${text}`
          : previousContext
            ? `[NGỮ CẢNH THAM KHẢO - ĐOẠN VỪA DỊCH TRƯỚC ĐÓ, KHÔNG DỊCH LẠI]:\n${previousContext}\n\n[PHẦN VĂN BẢN CẦN DỊCH SANG TIẾNG VIỆT]:\n${text}`
            : `[PHẦN VĂN BẢN CẦN DỊCH SANG TIẾNG VIỆT]:\n${text}`;

      // 1. Gemini Provider (Server-side GEMINI_API_KEY + safetySettings BLOCK_NONE)
      if (provider === 'gemini') {
        const requestedModel =
          typeof body.model === 'string' && body.model.trim()
            ? body.model.trim()
            : DEFAULT_GEMINI_MODEL;

        if (!/^[a-zA-Z0-9._-]+$/.test(requestedModel)) {
          res.status(400).json({
            error: 'Tên model Gemini không hợp lệ.',
            rawError: `Invalid model identifier: ${requestedModel}`,
          });
          return;
        }

        const ai = getGeminiClient();
        const geminiConfig: Record<string, unknown> = {
          systemInstruction,
          safetySettings: GEMINI_SAFETY_SETTINGS,
        };
        if (mode === 'clean_hanzi' && !isGemini4Model(requestedModel)) {
          geminiConfig.temperature = 0.2;
        }

        const response = await ai.models.generateContent({
          model: requestedModel,
          contents: userPrompt,
          config: geminiConfig,
        });

        const promptBlockReason = response.promptFeedback?.blockReason;
        const promptBlockMessage = response.promptFeedback?.blockReasonMessage;
        const firstCandidate = response.candidates?.[0];
        const finishReason = firstCandidate?.finishReason
          ? String(firstCandidate.finishReason)
          : undefined;
        const safetyRatings = firstCandidate?.safetyRatings;

        if (promptBlockReason) {
          const reasonStr = String(promptBlockReason);
          res.status(422).json({
            error: `Gemini đã chặn đoạn văn do bộ lọc nội dung (blockReason: ${reasonStr}). Bạn có thể chuyển sang OpenRouter (VD: DeepSeek) để dịch bù đoạn này.`,
            statusCode: 422,
            blocked: true,
            finishReason: reasonStr,
            rawError: `promptFeedback.blockReason=${reasonStr}${
              promptBlockMessage ? ` — ${promptBlockMessage}` : ''
            }`,
          });
          return;
        }

        if (finishReason && GEMINI_BLOCKED_FINISH_REASONS.has(finishReason)) {
          const ratingDetails = Array.isArray(safetyRatings)
            ? safetyRatings
                .filter((r) => r.probability && r.probability !== 'NEGLIGIBLE')
                .map((r) => `${r.category}:${r.probability}`)
                .join(', ')
            : '';
          res.status(422).json({
            error: `Gemini đã chặn hoặc cắt ngang đoạn văn do bộ lọc an toàn (finishReason: ${finishReason}). Hãy chuyển sang OpenRouter (VD: DeepSeek) để dịch bù.`,
            statusCode: 422,
            blocked: true,
            finishReason,
            rawError: `finishReason=${finishReason}${
              ratingDetails ? ` | safetyRatings=[${ratingDetails}]` : ''
            }`,
          });
          return;
        }

        const translatedText = (response.text ?? '').trim();
        if (!translatedText) {
          const detail = finishReason
            ? `Empty response text returned by Gemini (finishReason=${finishReason}).`
            : 'Empty response text returned by Gemini model (no candidates returned).';
          res.status(502).json({
            error: `Gemini trả về phản hồi rỗng${
              finishReason ? ` (finishReason: ${finishReason})` : ''
            }.`,
            statusCode: 502,
            finishReason,
            rawError: detail,
          });
          return;
        }

        res.json({
          translatedText,
          model: requestedModel,
          provider: 'gemini',
          finishReason,
        });
        return;
      }

      // 2. OpenAI-Compatible Providers (OpenRouter, Groq, Custom)
      const requestedModel =
        typeof body.model === 'string' ? body.model.trim() : '';
      const apiKey = typeof body.apiKey === 'string' ? body.apiKey.trim() : '';

      if (!requestedModel) {
        res.status(400).json({
          error: 'Vui lòng chọn hoặc nhập tên Model trước khi dịch.',
        });
        return;
      }

      if (!apiKey) {
        res.status(400).json({
          error: `Vui lòng nhập API Key cho nhà cung cấp ${
            provider === 'openrouter'
              ? 'OpenRouter'
              : provider === 'groq'
                ? 'Groq'
                : 'Tùy chỉnh'
          }.`,
        });
        return;
      }

      const rawEndpoint =
        typeof body.baseUrl === 'string' && body.baseUrl.trim()
          ? body.baseUrl.trim()
          : provider === 'openrouter'
            ? OPENROUTER_CHAT_URL
            : provider === 'groq'
              ? GROQ_CHAT_URL
              : '';

      if (!rawEndpoint) {
        res.status(400).json({
          error: 'Vui lòng nhập Base URL hợp lệ cho nhà cung cấp Tùy chỉnh.',
        });
        return;
      }

      const validatedUrl = validateExternalApiUrl(rawEndpoint);

      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      };

      if (provider === 'openrouter') {
        headers['HTTP-Referer'] =
          process.env.APP_URL || 'https://tool-dich-truyen.local';
        headers['X-Title'] = 'Tool Dich Truyen AI';
      }

      const upstream = await fetch(validatedUrl.toString(), {
        method: 'POST',
        headers,
        body: JSON.stringify({
          model: requestedModel,
          messages: [
            { role: 'system', content: systemInstruction },
            { role: 'user', content: userPrompt },
          ],
          temperature: mode === 'clean_hanzi' ? 0.2 : 0.35,
        }),
      });

      const rawResponseText = await upstream.text();

      if (!upstream.ok) {
        let rawErrMsg = rawResponseText;
        try {
          const parsedErr = JSON.parse(rawResponseText) as {
            error?: { message?: string } | string;
            message?: string;
          };
          if (typeof parsedErr.error === 'string') rawErrMsg = parsedErr.error;
          else if (parsedErr.error?.message) rawErrMsg = parsedErr.error.message;
          else if (parsedErr.message) rawErrMsg = parsedErr.message;
        } catch {
          // keep rawResponseText
        }

        const status = upstream.status;
        let friendlyMessage = `Lỗi từ máy chủ AI (mã ${status}).`;
        if (status === 429) {
          friendlyMessage =
            'API đang bị giới hạn tốc độ (429). Hệ thống sẽ tự động chờ và thử lại.';
        } else if (status === 401 || status === 403) {
          friendlyMessage =
            'API Key không hợp lệ hoặc không có quyền truy cập model này.';
        } else if (status === 402) {
          friendlyMessage =
            'Tài khoản nhà cung cấp AI đã hết hạn mức/tín dụng (402).';
        } else if (status === 404) {
          friendlyMessage =
            'Không tìm thấy Model hoặc Base URL không đúng (404).';
        } else if (status === 503) {
          friendlyMessage = 'Máy chủ AI đang quá tải tạm thời (503).';
        }

        res.status(status).json({
          error: friendlyMessage,
          statusCode: status,
          rawError: rawErrMsg,
        });
        return;
      }

      let parsedData: unknown;
      try {
        parsedData = JSON.parse(rawResponseText);
      } catch {
        res.status(502).json({
          error: 'Phản hồi từ nhà cung cấp AI không đúng định dạng JSON.',
          rawError: rawResponseText.slice(0, 500),
        });
        return;
      }

      const { content: translatedText, finishReason } =
        extractOpenAiResponseMeta(parsedData);

      if (
        finishReason &&
        /content_filter|safety|prohibited/i.test(finishReason)
      ) {
        res.status(422).json({
          error: `Model ${requestedModel} đã chặn nội dung do bộ lọc (finish_reason: ${finishReason}). Hãy thử chọn model khác (VD: deepseek/deepseek-chat).`,
          statusCode: 422,
          blocked: true,
          finishReason,
          rawError: `finish_reason=${finishReason} | ${rawResponseText.slice(0, 400)}`,
        });
        return;
      }

      if (!translatedText) {
        res.status(502).json({
          error: `Nhà cung cấp AI trả về nội dung rỗng${
            finishReason ? ` (finish_reason: ${finishReason})` : ''
          }.`,
          statusCode: 502,
          finishReason,
          rawError: rawResponseText.slice(0, 500),
        });
        return;
      }

      res.json({
        translatedText,
        model: requestedModel,
        provider,
        finishReason,
      });
    } catch (err: unknown) {
      const status = extractStatusCode(err);
      const message =
        err instanceof Error
          ? err.message
          : 'Lỗi không xác định khi gọi API dịch thuật.';

      let friendlyMessage = message;
      if (status === 429) {
        friendlyMessage =
          'API đang bị giới hạn tốc độ (429). Hệ thống sẽ tự động chờ và thử lại.';
      } else if (status === 503) {
        friendlyMessage =
          'Máy chủ AI đang quá tải tạm thời (503). Hệ thống sẽ tự động thử lại.';
      } else if (status === 403 || status === 400) {
        friendlyMessage =
          'Lỗi xác thực API Key hoặc cấu hình yêu cầu. Vui lòng kiểm tra lại cấu hình AI.';
      }

      res.status(status).json({
        error: friendlyMessage,
        statusCode: status,
        rawError: message,
      });
    }
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
