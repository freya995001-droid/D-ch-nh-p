import {
  type ChangeEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { BookOpen, SlidersHorizontal, Upload } from 'lucide-react';
import { BookReader } from './components/BookReader';
import { TranslationControls } from './components/TranslationControls';
import { useWakeLock } from './hooks/useWakeLock';
import {
  buildDirtyHanziParagraphBatches,
  countChineseChars,
  countDirtyHanziParagraphs,
  ensureImageTagsPreserved,
  extractPreviousContext,
  formatHanziBatchPayload,
  hasChineseChars,
  isImageOnlyChunk,
  parseHanziBatchResponse,
  splitIntoChunks,
} from './lib/chunker';
import { copyTextToClipboard } from './lib/clipboard';
import { exportTranslationToDocx } from './lib/docxExporter';
import { parseDocxFile } from './lib/docxParser';
import {
  buildPasteTitle,
  createSessionId,
  deleteHistorySession,
  findHistorySessionByFile,
  getAllHistorySessions,
  saveHistorySession,
} from './lib/historyDb';
import { detectSourceLanguage } from './lib/imageUtils';
import { parsePdfFile } from './lib/pdfParser';
import { loadAiSettings, saveAiSettings } from './lib/progressStorage';
import {
  scanProviderModels,
  TranslateApiError,
  translateChunkRequest,
} from './lib/translatorApi';
import {
  CUSTOM_MODEL_VALUE,
  FALLBACK_MODEL,
  type AiProviderId,
  type AiSettingsState,
  type CleanHanziFailureItem,
  type CleanHanziReport,
  type HistorySessionRecord,
  type InputMode,
  type ParsedDocument,
  type ProviderConfig,
  type ReaderTheme,
  type SidebarTab,
  type SourceLanguage,
  type StoryGenre,
  type TranslationStatus,
} from './types';

const RETRY_429_DELAYS_SECONDS = [15, 30];
const RETRY_TRANSIENT_DELAYS_SECONDS = [10, 20];
const CHUNK_COOLDOWN_SECONDS = 6;
const AUTO_CLEAN_MAX_ATTEMPTS = 2;
const AUTO_CLEAN_DELAY_SECONDS = 3;

function resolveEffectiveModel(
  settings: AiSettingsState,
  provider: AiProviderId
): string {
  const cfg = settings.providers[provider];
  if (!cfg) return '';
  if (cfg.selectedModel === CUSTOM_MODEL_VALUE || !cfg.selectedModel) {
    return cfg.customModel.trim();
  }
  return cfg.selectedModel.trim();
}

export default function App() {
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Navigation & Input mode
  const [sidebarTab, setSidebarTab] = useState<SidebarTab>('file');
  const [lastInputMode, setLastInputMode] = useState<InputMode>('file');
  const [pastedText, setPastedText] = useState('');
  const [parsedDoc, setParsedDoc] = useState<ParsedDocument | null>(null);
  const [loadedFromHistory, setLoadedFromHistory] = useState(false);

  // Parsing state
  const [isParsing, setIsParsing] = useState(false);
  const [parseProgress, setParseProgress] = useState({ percent: 0, detail: '' });
  const [parseError, setParseError] = useState<string | null>(null);

  // Multi-provider AI settings (persisted in localStorage)
  const [aiSettings, setAiSettings] = useState<AiSettingsState>(() =>
    loadAiSettings()
  );
  const [isScanningModels, setIsScanningModels] = useState(false);
  const [scanError, setScanError] = useState<string | null>(null);

  // Translation settings
  const [sourceLang, setSourceLang] = useState<SourceLanguage>('en');
  const [genre, setGenre] = useState<StoryGenre>('light_novel');
  const [glossary, setGlossary] = useState('');

  // IndexedDB History & active session tracking
  const [historySessions, setHistorySessions] = useState<HistorySessionRecord[]>(
    []
  );
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null);
  const [lockedSegments, setLockedSegments] = useState<string[] | null>(null);
  const [pendingMatchedHistory, setPendingMatchedHistory] =
    useState<HistorySessionRecord | null>(null);

  // Translation progress & output
  const [translatedChunks, setTranslatedChunks] = useState<string[]>([]);
  const [status, setStatus] = useState<TranslationStatus>('idle');
  const [recoveredImageCount, setRecoveredImageCount] = useState(0);
  const [cooldownInfo, setCooldownInfo] = useState<{
    secondsLeft: number;
    nextPart: number;
  } | null>(null);
  const [retryInfo, setRetryInfo] = useState<{
    secondsLeft: number;
    attempt: number;
    maxAttempts: number;
    reason: string;
  } | null>(null);
  const [autoCleanStatus, setAutoCleanStatus] = useState<string | null>(null);
  const [fallbackNotice, setFallbackNotice] = useState<string | null>(null);
  const [errorInfo, setErrorInfo] = useState<{
    summary: string;
    rawError?: string;
  } | null>(null);

  // Manual Hanzi cleanup state (line/paragraph-level batching + live report)
  const [isCleaningHanzi, setIsCleaningHanzi] = useState(false);
  const [cleanHanziProgress, setCleanHanziProgress] = useState<{
    current: number;
    total: number;
    detail: string;
  } | null>(null);
  const [cleanHanziReport, setCleanHanziReport] =
    useState<CleanHanziReport | null>(null);

  // Reader & export state
  const [viewMode, setViewMode] = useState<'translated' | 'original'>(
    'translated'
  );
  const [readerTheme, setReaderTheme] = useState<ReaderTheme>('light');
  const [fontSize, setFontSize] = useState<number>(17);
  const [mobileTab, setMobileTab] = useState<'controls' | 'reader'>('controls');
  const [isExportingDocx, setIsExportingDocx] = useState(false);
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  // Refs for cancellation & loop safety
  const abortControllerRef = useRef<AbortController | null>(null);
  const pauseRequestedRef = useRef(false);
  const isRunningRef = useRef(false);
  const cleanHanziStopRef = useRef(false);
  const cleanHanziAbortRef = useRef<AbortController | null>(null);

  const isRunning =
    status === 'translating' || status === 'cooldown' || status === 'retrying';
  const { isLocked: wakeLockActive } = useWakeLock(
    isRunning || isCleaningHanzi
  );

  const showToast = useCallback((msg: string) => {
    setToastMessage(msg);
  }, []);

  useEffect(() => {
    if (!toastMessage) return;
    const t = window.setTimeout(() => setToastMessage(null), 4200);
    return () => window.clearTimeout(t);
  }, [toastMessage]);

  const refreshHistory = useCallback(async () => {
    const list = await getAllHistorySessions();
    setHistorySessions(list);
  }, []);

  useEffect(() => {
    void refreshHistory();
  }, [refreshHistory]);

  const handleScanModels = useCallback(
    async (provider: AiProviderId, silent = false) => {
      if (provider === 'gemini' || isScanningModels) return;
      const cfg = aiSettings.providers[provider];
      setIsScanningModels(true);
      setScanError(null);

      try {
        const models = await scanProviderModels({
          provider,
          baseUrl: cfg.baseUrl,
          apiKey: cfg.apiKey,
        });

        if (models.length === 0) {
          if (!silent) {
            setScanError('Không tìm thấy model nào từ nhà cung cấp này.');
          }
          return;
        }

        setAiSettings((prev) => {
          const prevCfg = prev.providers[provider];
          const nextSelected =
            prevCfg.selectedModel &&
            prevCfg.selectedModel !== CUSTOM_MODEL_VALUE
              ? prevCfg.selectedModel
              : models[0].id;

          const next: AiSettingsState = {
            ...prev,
            providers: {
              ...prev.providers,
              [provider]: {
                ...prevCfg,
                selectedModel: nextSelected,
                scannedModels: models,
              },
            },
          };
          saveAiSettings(next);
          return next;
        });

        if (!silent) {
          showToast(`Đã tải thành công ${models.length} model khả dụng.`);
        }
      } catch (err) {
        if (!silent) {
          const msg =
            err instanceof Error
              ? err.message
              : 'Không thể tải danh sách model.';
          setScanError(msg);
        }
      } finally {
        setIsScanningModels(false);
      }
    },
    [aiSettings.providers, isScanningModels, showToast]
  );

  // Multi-provider AI settings updaters (saved to localStorage immediately)
  const handleChangeProvider = useCallback(
    (nextProvider: AiProviderId) => {
      setScanError(null);
      setFallbackNotice(null);
      setAiSettings((prev) => {
        const next: AiSettingsState = {
          ...prev,
          activeProvider: nextProvider,
        };
        saveAiSettings(next);
        return next;
      });
      if (
        nextProvider === 'openrouter' &&
        aiSettings.providers.openrouter.scannedModels.length === 0
      ) {
        void handleScanModels('openrouter', true);
      }
    },
    [aiSettings.providers.openrouter.scannedModels.length, handleScanModels]
  );

  const handleUpdateProviderConfig = useCallback(
    (provider: AiProviderId, patch: Partial<ProviderConfig>) => {
      setFallbackNotice(null);
      setAiSettings((prev) => {
        const next: AiSettingsState = {
          ...prev,
          providers: {
            ...prev.providers,
            [provider]: {
              ...prev.providers[provider],
              ...patch,
            },
          },
        };
        saveAiSettings(next);
        return next;
      });
    },
    []
  );

  const handleImportAiSettings = useCallback((nextSettings: AiSettingsState) => {
    setScanError(null);
    setFallbackNotice(null);
    setAiSettings(nextSettings);
    saveAiSettings(nextSettings);
  }, []);

  // Virtual document when in Paste mode
  const pastedDoc = useMemo<ParsedDocument | null>(() => {
    const trimmed = pastedText.trim();
    if (!trimmed) return null;
    const paragraphs = trimmed
      .replace(/\r\n/g, '\n')
      .split(/\n+/)
      .map((line) => line.trim())
      .filter(Boolean);
    const rawText = paragraphs.join('\n\n');
    return {
      fileName: buildPasteTitle(rawText),
      fileSize: new Blob([pastedText]).size,
      fileType: 'text',
      rawText,
      images: {},
      imageOrder: [],
      paragraphCount: paragraphs.length,
      charCount: rawText.length,
      detectedLanguage: detectSourceLanguage(rawText),
    };
  }, [pastedText]);

  const activeInputMode: InputMode =
    sidebarTab === 'paste'
      ? 'paste'
      : sidebarTab === 'file'
        ? 'file'
        : lastInputMode;

  const activeDoc = activeInputMode === 'paste' ? pastedDoc : parsedDoc;

  // Use lockedSegments when resuming a saved IndexedDB session so chunk indices match 100%
  const chunks = useMemo(() => {
    if (lockedSegments && lockedSegments.length > 0) {
      return lockedSegments;
    }
    if (!activeDoc) return [];
    return splitIntoChunks(activeDoc.rawText, sourceLang);
  }, [activeDoc, lockedSegments, sourceLang]);

  const completedChunks = translatedChunks.length;
  const fullTranslatedText = useMemo(
    () => translatedChunks.filter(Boolean).join('\n\n'),
    [translatedChunks]
  );
  const dirtyHanziParagraphCount = useMemo(
    () => countDirtyHanziParagraphs(translatedChunks),
    [translatedChunks]
  );
  const activeModelName = useMemo(
    () => resolveEffectiveModel(aiSettings, aiSettings.activeProvider),
    [aiSettings]
  );

  const stopActiveTranslation = useCallback(() => {
    pauseRequestedRef.current = true;
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
      abortControllerRef.current = null;
    }
  }, []);

  const handleTriggerFilePicker = useCallback(() => {
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
      fileInputRef.current.click();
    }
  }, []);

  const handleFileSelected = useCallback(
    async (file: File) => {
      const lower = file.name.toLowerCase();
      const isDocx = lower.endsWith('.docx');
      const isPdf = lower.endsWith('.pdf');

      if (!isDocx && !isPdf) {
        setParseError(
          'Định dạng không hỗ trợ. Vui lòng chọn file Word (.docx) hoặc PDF (.pdf).'
        );
        return;
      }

      stopActiveTranslation();
      setSidebarTab('file');
      setLastInputMode('file');
      setIsParsing(true);
      setParseError(null);
      setErrorInfo(null);
      setRetryInfo(null);
      setCooldownInfo(null);
      setFallbackNotice(null);
      setPendingMatchedHistory(null);
      setLoadedFromHistory(false);
      setActiveSessionId(null);
      setLockedSegments(null);
      setTranslatedChunks([]);
      setRecoveredImageCount(0);
      setStatus('idle');
      setParseProgress({ percent: 2, detail: 'Đang chuẩn bị đọc file...' });

      try {
        const doc = isDocx
          ? await parseDocxFile(file, (percent, detail) =>
              setParseProgress({ percent, detail })
            )
          : await parsePdfFile(file, (percent, detail) =>
              setParseProgress({ percent, detail })
            );

        setParsedDoc(doc);
        setViewMode('translated');

        // Check IndexedDB for matching saved history of this exact file
        const matched = await findHistorySessionByFile(
          doc.fileName,
          doc.fileSize
        );
        if (matched && matched.completedCount > 0) {
          setSourceLang(matched.sourceLang);
          setGenre(matched.genre);
          setGlossary(matched.glossary || '');
          setPendingMatchedHistory(matched);
        } else {
          setSourceLang(doc.detectedLanguage);
        }

        showToast(
          `Đã tách xong ${doc.paragraphCount.toLocaleString('vi-VN')} đoạn và ${doc.imageOrder.length} ảnh minh họa.`
        );
      } catch (err) {
        const msg =
          err instanceof Error
            ? err.message
            : 'Không thể đọc file này. Vui lòng kiểm tra lại định dạng.';
        setParseError(msg);
      } finally {
        setIsParsing(false);
      }
    },
    [showToast, stopActiveTranslation]
  );

  const handleFileInputChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      void handleFileSelected(file);
    }
  };

  const handleSidebarTabChange = useCallback(
    (nextTab: SidebarTab) => {
      if (isParsing) return;
      if (isRunning && nextTab !== 'history') return;

      const prevTab = sidebarTab;
      setSidebarTab(nextTab);

      if (nextTab === 'file' || nextTab === 'paste') {
        const switchedInputMode = nextTab !== lastInputMode;
        setLastInputMode(nextTab);

        if (switchedInputMode && prevTab !== 'history') {
          setActiveSessionId(null);
          setLockedSegments(null);
          setLoadedFromHistory(false);
          setTranslatedChunks([]);
          setRecoveredImageCount(0);
          setErrorInfo(null);
          setFallbackNotice(null);
          setRetryInfo(null);
          setCooldownInfo(null);
          setPendingMatchedHistory(null);
          setStatus('idle');
          setViewMode('translated');
        }
      }
    },
    [isParsing, isRunning, lastInputMode, sidebarTab]
  );

  const handlePastedTextChange = useCallback(
    (nextText: string) => {
      if (isRunning) return;
      const wasEmpty = pastedText.trim().length === 0;
      setPastedText(nextText);
      if (wasEmpty && nextText.trim().length >= 20) {
        setSourceLang(detectSourceLanguage(nextText));
      }
      if (
        translatedChunks.length > 0 ||
        status !== 'idle' ||
        activeSessionId ||
        lockedSegments
      ) {
        setActiveSessionId(null);
        setLockedSegments(null);
        setLoadedFromHistory(false);
        setTranslatedChunks([]);
        setRecoveredImageCount(0);
        setErrorInfo(null);
        setFallbackNotice(null);
        setStatus('idle');
      }
    },
    [
      activeSessionId,
      isRunning,
      lockedSegments,
      pastedText,
      status,
      translatedChunks.length,
    ]
  );

  const handlePasteFromClipboard = useCallback(async (): Promise<boolean> => {
    if (isRunning) return false;
    try {
      if (!navigator.clipboard || !navigator.clipboard.readText) {
        showToast(
          'Nhấn giữ vào ô văn bản và chọn Dán (trình duyệt không hỗ trợ nút Dán tự động).'
        );
        return false;
      }
      const clipText = await navigator.clipboard.readText();
      if (!clipText.trim()) {
        showToast('Bộ nhớ tạm hiện đang trống.');
        return false;
      }
      handlePastedTextChange(clipText);
      showToast('Đã dán văn bản từ bộ nhớ tạm.');
      return true;
    } catch {
      showToast(
        'Nhấn giữ vào ô văn bản và chọn Dán (trình duyệt chưa cấp quyền đọc bộ nhớ tạm).'
      );
      return false;
    }
  }, [handlePastedTextChange, isRunning, showToast]);

  const handleClearPastedText = useCallback(() => {
    if (isRunning) return;
    setPastedText('');
    setActiveSessionId(null);
    setLockedSegments(null);
    setLoadedFromHistory(false);
    setTranslatedChunks([]);
    setRecoveredImageCount(0);
    setErrorInfo(null);
    setFallbackNotice(null);
    setStatus('idle');
    showToast('Đã xóa trắng ô văn bản.');
  }, [isRunning, showToast]);

  const handleSourceLangChange = (lang: SourceLanguage) => {
    if (isRunning) return;
    setSourceLang(lang);
    // Changing chunking size resets unsaved/current chunk progression cleanly
    if (translatedChunks.length > 0 || lockedSegments) {
      setLockedSegments(null);
      setActiveSessionId(null);
      setTranslatedChunks([]);
      setRecoveredImageCount(0);
      setStatus('idle');
    }
  };

  // Load any IndexedDB session cleanly into workspace without re-uploading file
  const hydrateSessionIntoWorkspace = useCallback(
    (session: HistorySessionRecord, openReaderOnMobile: boolean) => {
      stopActiveTranslation();

      const restoredDoc: ParsedDocument = {
        fileName: session.fileName || session.title,
        fileSize: session.fileSize || 0,
        fileType: session.fileType,
        rawText: session.rawText,
        images: session.images || {},
        imageOrder: session.imageOrder || [],
        pageCount: session.pageCount,
        paragraphCount: session.paragraphCount,
        charCount: session.charCount,
        detectedLanguage: session.sourceLang,
      };

      if (session.inputMode === 'paste') {
        setPastedText(session.rawText);
        setSidebarTab('paste');
        setLastInputMode('paste');
      } else {
        setParsedDoc(restoredDoc);
        setSidebarTab('file');
        setLastInputMode('file');
      }

      setLoadedFromHistory(true);
      setActiveSessionId(session.id);
      setLockedSegments(
        session.segments && session.segments.length > 0
          ? session.segments
          : splitIntoChunks(session.rawText, session.sourceLang)
      );
      setSourceLang(session.sourceLang);
      setGenre(session.genre);
      setGlossary(session.glossary || '');
      setTranslatedChunks(session.translatedChunks || []);
      setRecoveredImageCount(session.recoveredImageCount || 0);
      setPendingMatchedHistory(null);
      setErrorInfo(null);
      setFallbackNotice(null);
      setRetryInfo(null);
      setCooldownInfo(null);
      setViewMode('translated');

      const isDone =
        session.totalCount > 0 && session.completedCount >= session.totalCount;
      setStatus(isDone ? 'completed' : 'paused');

      if (openReaderOnMobile) {
        setMobileTab('reader');
      } else {
        setMobileTab('controls');
      }
    },
    [stopActiveTranslation]
  );

  const handleContinueHistorySession = useCallback(
    (session: HistorySessionRecord) => {
      if (isRunning) return;
      hydrateSessionIntoWorkspace(session, false);
      const imgCount = session.imageOrder?.length || 0;
      const nextPart = Math.min(session.completedCount + 1, session.totalCount);
      showToast(
        `Đã nạp lại “${session.title}” (${session.completedCount}/${session.totalCount} phần${
          imgCount > 0 ? `, ${imgCount} ảnh` : ''
        }). Bấm “Dịch tiếp” để chạy nối tiếp từ phần ${nextPart}.`
      );
    },
    [hydrateSessionIntoWorkspace, isRunning, showToast]
  );

  const handleReadHistorySession = useCallback(
    (session: HistorySessionRecord) => {
      hydrateSessionIntoWorkspace(session, true);
      showToast(`Đang mở bản dịch “${session.title}”.`);
    },
    [hydrateSessionIntoWorkspace, showToast]
  );

  const handleDeleteHistorySession = useCallback(
    async (id: string) => {
      await deleteHistorySession(id);
      if (activeSessionId === id) {
        setActiveSessionId(null);
      }
      if (pendingMatchedHistory?.id === id) {
        setPendingMatchedHistory(null);
      }
      await refreshHistory();
      showToast('Đã xóa bản ghi khỏi Lịch sử IndexedDB.');
    },
    [activeSessionId, pendingMatchedHistory?.id, refreshHistory, showToast]
  );

  // Interruptible countdown helper for 429 / 503 retries
  const waitWithCountdown = useCallback(
    (
      totalSeconds: number,
      attempt: number,
      maxAttempts: number,
      reason: string
    ): Promise<boolean> => {
      return new Promise((resolve) => {
        let remaining = totalSeconds;
        setRetryInfo({
          secondsLeft: remaining,
          attempt,
          maxAttempts,
          reason,
        });

        const interval = window.setInterval(() => {
          if (pauseRequestedRef.current) {
            window.clearInterval(interval);
            setRetryInfo(null);
            resolve(false);
            return;
          }
          remaining -= 1;
          if (remaining <= 0) {
            window.clearInterval(interval);
            setRetryInfo(null);
            resolve(true);
          } else {
            setRetryInfo({
              secondsLeft: remaining,
              attempt,
              maxAttempts,
              reason,
            });
          }
        }, 1000);
      });
    },
    []
  );

  // Interruptible countdown helper for 6-second RPM pacing cooldown
  const waitCooldown = useCallback(
    (totalSeconds: number, nextPart: number): Promise<boolean> => {
      return new Promise((resolve) => {
        let remaining = totalSeconds;
        setStatus('cooldown');
        setCooldownInfo({ secondsLeft: remaining, nextPart });

        const interval = window.setInterval(() => {
          if (pauseRequestedRef.current) {
            window.clearInterval(interval);
            setCooldownInfo(null);
            resolve(false);
            return;
          }
          remaining -= 1;
          if (remaining <= 0) {
            window.clearInterval(interval);
            setCooldownInfo(null);
            resolve(true);
          } else {
            setCooldownInfo({ secondsLeft: remaining, nextPart });
          }
        }, 1000);
      });
    },
    []
  );

  // Interruptible short delay helper (used for 3-second Auto-Clean pacing)
  const waitSimpleSeconds = useCallback(
    (totalSeconds: number, respectPause: boolean): Promise<boolean> => {
      return new Promise((resolve) => {
        const endAt = Date.now() + totalSeconds * 1000;
        const interval = window.setInterval(() => {
          if (respectPause && pauseRequestedRef.current) {
            window.clearInterval(interval);
            resolve(false);
            return;
          }
          if (Date.now() >= endAt) {
            window.clearInterval(interval);
            resolve(true);
          }
        }, 250);
      });
    },
    []
  );

  const runTranslationLoop = useCallback(
    async (params: {
      sessionId: string | null;
      mode: InputMode;
      doc: ParsedDocument;
      segments: string[];
      initialTranslated: string[];
      initialRecoveredCount: number;
      lang: SourceLanguage;
      storyGenre: StoryGenre;
      storyGlossary: string;
      provider: AiProviderId;
      providerConfig: ProviderConfig;
      modelName: string;
    }) => {
      if (isRunningRef.current || params.segments.length === 0) return;

      if (!params.modelName.trim()) {
        setErrorInfo({
          summary: 'Vui lòng chọn hoặc nhập tên Model AI trước khi bắt đầu dịch.',
        });
        setStatus('error');
        return;
      }

      if (params.provider !== 'gemini' && !params.providerConfig.apiKey.trim()) {
        setErrorInfo({
          summary: `Vui lòng nhập API Key cho nhà cung cấp ${
            params.provider === 'openrouter'
              ? 'OpenRouter'
              : params.provider === 'groq'
                ? 'Groq'
                : 'Tùy chỉnh'
          }.`,
        });
        setStatus('error');
        return;
      }

      if (params.provider === 'custom' && !params.providerConfig.baseUrl.trim()) {
        setErrorInfo({
          summary: 'Vui lòng nhập Base URL cho nhà cung cấp Tùy chỉnh (Chuẩn OpenAI).',
        });
        setStatus('error');
        return;
      }

      isRunningRef.current = true;
      pauseRequestedRef.current = false;
      setErrorInfo(null);
      setRetryInfo(null);
      setCooldownInfo(null);
      setAutoCleanStatus(null);
      setFallbackNotice(null);
      setPendingMatchedHistory(null);
      setStatus('translating');

      const sessionId = params.sessionId || createSessionId();
      setActiveSessionId(sessionId);
      setLockedSegments(params.segments);

      let currentProvider: AiProviderId = params.provider;
      let currentModel = params.modelName.trim();
      const currentBaseUrl = params.providerConfig.baseUrl.trim();
      const currentApiKey = params.providerConfig.apiKey.trim();

      const workingTranslated = [...params.initialTranslated];
      let workingRecovered = params.initialRecoveredCount;

      const sessionTitle =
        params.mode === 'paste'
          ? buildPasteTitle(params.doc.rawText)
          : params.doc.fileName;

      const persistToIndexedDb = async () => {
        const record: HistorySessionRecord = {
          id: sessionId,
          title: sessionTitle,
          inputMode: params.mode,
          fileType: params.doc.fileType,
          fileName: params.doc.fileName,
          fileSize: params.doc.fileSize,
          pageCount: params.doc.pageCount,
          updatedAt: Date.now(),
          sourceLang: params.lang,
          genre: params.storyGenre,
          glossary: params.storyGlossary,
          rawText: params.doc.rawText,
          segments: params.segments,
          images: params.doc.images,
          imageOrder: params.doc.imageOrder,
          paragraphCount: params.doc.paragraphCount,
          charCount: params.doc.charCount,
          translatedChunks: [...workingTranslated],
          completedCount: workingTranslated.length,
          totalCount: params.segments.length,
          recoveredImageCount: workingRecovered,
        };
        try {
          await saveHistorySession(record);
          await refreshHistory();
        } catch {
          // Non-fatal if IndexedDB quota is full
        }
      };

      // Create/update record immediately when starting translation
      await persistToIndexedDb();

      const callModelOnce = async (
        chunkText: string,
        previousContext: string,
        providerToUse: AiProviderId,
        modelToUse: string,
        callMode: 'translate' | 'clean_hanzi' = 'translate'
      ): Promise<string> => {
        setStatus('translating');
        const controller = new AbortController();
        abortControllerRef.current = controller;
        try {
          const result = await translateChunkRequest({
            text: chunkText,
            sourceLang: params.lang,
            genre: params.storyGenre,
            glossary: params.storyGlossary,
            previousContext: callMode === 'clean_hanzi' ? '' : previousContext,
            provider: providerToUse,
            model: modelToUse,
            baseUrl: providerToUse === 'gemini' ? undefined : currentBaseUrl,
            apiKey: providerToUse === 'gemini' ? undefined : currentApiKey,
            mode: callMode,
            signal: controller.signal,
          });
          abortControllerRef.current = null;
          return result;
        } catch (err) {
          abortControllerRef.current = null;
          throw err;
        }
      };

      try {
        for (
          let idx = workingTranslated.length;
          idx < params.segments.length;
          idx++
        ) {
          if (pauseRequestedRef.current) {
            setStatus('paused');
            return;
          }

          const currentChunk = params.segments[idx];

          // Skip API call if chunk only contains standalone [[IMG_XXX]] tags
          if (isImageOnlyChunk(currentChunk)) {
            workingTranslated.push(currentChunk.trim());
            setTranslatedChunks([...workingTranslated]);
            await persistToIndexedDb();
            continue;
          }

          // Gather last 2 prose paragraphs from previous translated chunks for pronoun continuity
          let previousContext = '';
          for (
            let prevIdx = workingTranslated.length - 1;
            prevIdx >= 0;
            prevIdx--
          ) {
            const ctx = extractPreviousContext(workingTranslated[prevIdx]);
            if (ctx) {
              previousContext = ctx;
              break;
            }
          }

          let chunkResult: string | null = null;
          let retry429Attempt = 0;
          let transientAttempt = 0;
          let usedGeminiFallbackForChunk = false;

          while (chunkResult === null) {
            if (pauseRequestedRef.current) {
              setStatus('paused');
              return;
            }

            try {
              chunkResult = await callModelOnce(
                currentChunk,
                previousContext,
                currentProvider,
                currentModel
              );
            } catch (err) {
              if (
                pauseRequestedRef.current ||
                (err instanceof DOMException && err.name === 'AbortError')
              ) {
                setStatus('paused');
                return;
              }

              const apiErr = err instanceof TranslateApiError ? err : null;
              const statusCode = apiErr?.statusCode ?? 500;
              const rawError =
                apiErr?.rawError ||
                (err instanceof Error ? err.message : String(err));

              // Smart 429 handling: max 2 retries (15s, 30s) -> fallback to gemini-2.5-flash-lite if on Gemini -> stop with exact raw error
              if (statusCode === 429) {
                if (
                  !usedGeminiFallbackForChunk &&
                  retry429Attempt < RETRY_429_DELAYS_SECONDS.length
                ) {
                  const waitSec = RETRY_429_DELAYS_SECONDS[retry429Attempt];
                  retry429Attempt += 1;
                  setStatus('retrying');
                  const shouldContinue = await waitWithCountdown(
                    waitSec,
                    retry429Attempt,
                    RETRY_429_DELAYS_SECONDS.length,
                    `Model ${currentModel} bị giới hạn tốc độ (429). Tự động thử lại sau ${waitSec} giây.`
                  );
                  if (!shouldContinue || pauseRequestedRef.current) {
                    setStatus('paused');
                    return;
                  }
                  continue;
                }

                // Auto-fallback to gemini-2.5-flash-lite when using another Gemini model
                if (
                  currentProvider === 'gemini' &&
                  !usedGeminiFallbackForChunk &&
                  currentModel !== FALLBACK_MODEL
                ) {
                  const previousModel = currentModel;
                  currentModel = FALLBACK_MODEL;
                  usedGeminiFallbackForChunk = true;
                  handleUpdateProviderConfig('gemini', {
                    selectedModel: FALLBACK_MODEL,
                  });
                  const notice = `Model ${previousModel} tiếp tục báo lỗi 429 sau 2 lần thử — đã tự động chuyển sang model dự phòng ${FALLBACK_MODEL}.`;
                  setFallbackNotice(notice);
                  showToast(notice);
                  continue;
                }

                setErrorInfo({
                  summary: `Dừng tại phần ${idx + 1}/${params.segments.length} do lỗi giới hạn API (429) trên model ${currentModel}.`,
                  rawError,
                });
                setStatus('error');
                return;
              }

              // Non-429 transient errors (503/502/504/network): max 2 retries
              if (
                apiErr?.retryable &&
                transientAttempt < RETRY_TRANSIENT_DELAYS_SECONDS.length
              ) {
                const waitSec = RETRY_TRANSIENT_DELAYS_SECONDS[transientAttempt];
                transientAttempt += 1;
                setStatus('retrying');
                const shouldContinue = await waitWithCountdown(
                  waitSec,
                  transientAttempt,
                  RETRY_TRANSIENT_DELAYS_SECONDS.length,
                  apiErr.message
                );
                if (!shouldContinue || pauseRequestedRef.current) {
                  setStatus('paused');
                  return;
                }
                continue;
              }

              // Stop immediately & keep all IndexedDB progress intact
              setErrorInfo({
                summary: `Dừng tại phần ${idx + 1}/${params.segments.length} (model ${currentModel}): ${apiErr?.message || 'Lỗi dịch thuật.'}`,
                rawError,
              });
              setStatus('error');
              return;
            }
          }

          // Anti-image-loss guard
          const verified = ensureImageTagsPreserved(currentChunk, chunkResult);
          let finalChunkText = verified.text;
          if (verified.recoveredCount > 0) {
            workingRecovered += verified.recoveredCount;
            setRecoveredImageCount(workingRecovered);
          }

          // Auto-Clean: for Chinese source, detect >= 2 leftover Hanzi characters and auto-retranslate up to 2 times (3s gap)
          if (params.lang === 'zh' && countChineseChars(finalChunkText) >= 2) {
            for (
              let cleanAttempt = 1;
              cleanAttempt <= AUTO_CLEAN_MAX_ATTEMPTS;
              cleanAttempt++
            ) {
              if (pauseRequestedRef.current) {
                setAutoCleanStatus(null);
                setStatus('paused');
                return;
              }

              const leftoverCount = countChineseChars(finalChunkText);
              setAutoCleanStatus(
                `Phát hiện sót ${leftoverCount} chữ Hán ở phần ${idx + 1}/${params.segments.length} — chờ ${AUTO_CLEAN_DELAY_SECONDS} giây rồi tự động dịch sửa (lần ${cleanAttempt}/${AUTO_CLEAN_MAX_ATTEMPTS})...`
              );

              const waited = await waitSimpleSeconds(
                AUTO_CLEAN_DELAY_SECONDS,
                true
              );
              if (!waited || pauseRequestedRef.current) {
                setAutoCleanStatus(null);
                setStatus('paused');
                return;
              }

              setAutoCleanStatus(
                `Đang tự động dọn sạch ${leftoverCount} chữ Hán bị sót ở phần ${idx + 1}/${params.segments.length} (lần ${cleanAttempt}/${AUTO_CLEAN_MAX_ATTEMPTS})...`
              );

              try {
                const cleanedRaw = await callModelOnce(
                  finalChunkText,
                  '',
                  currentProvider,
                  currentModel,
                  'clean_hanzi'
                );
                const cleanedVerified = ensureImageTagsPreserved(
                  currentChunk,
                  cleanedRaw
                );
                finalChunkText = cleanedVerified.text;

                if (countChineseChars(finalChunkText) < 2) {
                  break;
                }
              } catch (cleanErr) {
                if (
                  pauseRequestedRef.current ||
                  (cleanErr instanceof DOMException &&
                    cleanErr.name === 'AbortError')
                ) {
                  setAutoCleanStatus(null);
                  setStatus('paused');
                  return;
                }
                // Keep best available translation so completed chunk progress is not lost
                break;
              }
            }
            setAutoCleanStatus(null);
          }

          workingTranslated.push(finalChunkText);
          setTranslatedChunks([...workingTranslated]);

          // Immediately persist to IndexedDB after EVERY chunk
          await persistToIndexedDb();

          // 6-second pacing rest before sending the next API chunk
          const hasMoreApiChunks = params.segments
            .slice(idx + 1)
            .some((c) => !isImageOnlyChunk(c));
          if (hasMoreApiChunks && !pauseRequestedRef.current) {
            const shouldContinue = await waitCooldown(
              CHUNK_COOLDOWN_SECONDS,
              idx + 2
            );
            if (!shouldContinue || pauseRequestedRef.current) {
              setStatus('paused');
              return;
            }
          }
        }

        setStatus('completed');
        showToast('Đã dịch hoàn tất toàn bộ truyện và lưu vào Lịch sử.');
      } finally {
        isRunningRef.current = false;
        abortControllerRef.current = null;
        setCooldownInfo(null);
        setAutoCleanStatus(null);
      }
    },
    [
      handleUpdateProviderConfig,
      refreshHistory,
      showToast,
      waitCooldown,
      waitSimpleSeconds,
      waitWithCountdown,
    ]
  );

  const handleStartOrResume = () => {
    if (!activeDoc || chunks.length === 0 || isCleaningHanzi) return;
    const provider = aiSettings.activeProvider;
    const providerConfig = aiSettings.providers[provider];
    const modelName = resolveEffectiveModel(aiSettings, provider);

    void runTranslationLoop({
      sessionId: activeSessionId,
      mode: activeInputMode,
      doc: activeDoc,
      segments: chunks,
      initialTranslated: translatedChunks,
      initialRecoveredCount: recoveredImageCount,
      lang: sourceLang,
      storyGenre: genre,
      storyGlossary: glossary,
      provider,
      providerConfig,
      modelName,
    });
  };

  const handlePause = () => {
    stopActiveTranslation();
    setRetryInfo(null);
    setCooldownInfo(null);
    setAutoCleanStatus(null);
    setStatus('paused');
    showToast(
      'Đã tạm dừng dịch. Tiến độ đã lưu vào IndexedDB — bạn có thể đổi AI rồi bấm Dịch tiếp.'
    );
  };

  const handleResumeMatchedHistory = () => {
    if (!pendingMatchedHistory) return;
    const matched = pendingMatchedHistory;
    hydrateSessionIntoWorkspace(matched, false);

    if (matched.completedCount < matched.totalCount) {
      const provider = aiSettings.activeProvider;
      const providerConfig = aiSettings.providers[provider];
      const modelName = resolveEffectiveModel(aiSettings, provider);

      const restoredDoc: ParsedDocument = {
        fileName: matched.fileName,
        fileSize: matched.fileSize,
        fileType: matched.fileType,
        rawText: matched.rawText,
        images: matched.images,
        imageOrder: matched.imageOrder,
        pageCount: matched.pageCount,
        paragraphCount: matched.paragraphCount,
        charCount: matched.charCount,
        detectedLanguage: matched.sourceLang,
      };

      void runTranslationLoop({
        sessionId: matched.id,
        mode: matched.inputMode,
        doc: restoredDoc,
        segments: matched.segments,
        initialTranslated: matched.translatedChunks,
        initialRecoveredCount: matched.recoveredImageCount || 0,
        lang: matched.sourceLang,
        storyGenre: matched.genre,
        storyGlossary: matched.glossary || '',
        provider,
        providerConfig,
        modelName,
      });
    } else {
      showToast('Đã khôi phục toàn bộ bản dịch đã hoàn thành.');
    }
  };

  const handleDismissMatchedHistory = () => {
    setPendingMatchedHistory(null);
    setActiveSessionId(null);
    setLockedSegments(null);
    setTranslatedChunks([]);
    setRecoveredImageCount(0);
    setStatus('idle');
  };

  const handleRestartFromScratch = () => {
    if (!activeDoc || isRunning) return;
    setActiveSessionId(null);
    setLockedSegments(null);
    setTranslatedChunks([]);
    setRecoveredImageCount(0);
    setErrorInfo(null);
    setFallbackNotice(null);
    setStatus('idle');
    showToast('Đã đặt lại tiến độ về phần 1 để dịch bản mới.');
  };

  const handleCopyTranslation = useCallback(async (): Promise<boolean> => {
    const cleanText = fullTranslatedText
      .replace(/\[\[IMG_\d{3}\]\]/g, '')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
    if (!cleanText) return false;

    const copied = await copyTextToClipboard(cleanText);
    if (copied) {
      showToast('Đã sao chép toàn bộ bản dịch vào bộ nhớ tạm.');
      return true;
    }

    showToast('Không thể sao chép tự động. Vui lòng bôi đen văn bản để copy.');
    return false;
  }, [fullTranslatedText, showToast]);

  const handleStopCleanHanzi = useCallback(() => {
    cleanHanziStopRef.current = true;
    if (cleanHanziAbortRef.current) {
      cleanHanziAbortRef.current.abort();
      cleanHanziAbortRef.current = null;
    }
    showToast('Đang dừng dọn chữ Hán — các nhóm đã dọn xong đều được giữ nguyên.');
  }, [showToast]);

  const handleSwitchToOpenRouterForCleanup = useCallback(() => {
    handleChangeProvider('openrouter');
    if (sidebarTab === 'history') {
      setSidebarTab(lastInputMode);
    }
    setMobileTab('controls');
    showToast(
      'Đã chuyển sang OpenRouter! Hãy nhập API Key, chọn model (VD: deepseek/deepseek-chat) rồi bấm lại "🧹 Dọn sạch chữ Hán bị sót".'
    );
  }, [handleChangeProvider, lastInputMode, showToast, sidebarTab]);

  // Manual targeted Hanzi cleanup: splits by line (`\n`), groups dirty paragraphs into compact 400–500 char batches,
  // uses temperature 0.2 + strict prompt, updates UI & IndexedDB after every group, and NEVER silently skips errors/blocks.
  const handleCleanLeftoverHanzi = useCallback(async () => {
    if (!activeDoc || isRunning || isCleaningHanzi || translatedChunks.length === 0) {
      return;
    }

    const batches = buildDirtyHanziParagraphBatches(translatedChunks, 460, 3);
    const totalDirtyParagraphs = batches.reduce((acc, b) => acc + b.length, 0);

    if (batches.length === 0 || totalDirtyParagraphs === 0) {
      setCleanHanziReport(null);
      showToast('Bản dịch hiện tại đã sạch 100%, không còn sót chữ Hán nào!');
      return;
    }

    const provider = aiSettings.activeProvider;
    const providerConfig = aiSettings.providers[provider];
    const modelName = resolveEffectiveModel(aiSettings, provider);

    if (!modelName.trim()) {
      const summary =
        'Vui lòng chọn hoặc nhập tên Model AI trước khi dọn sạch chữ Hán.';
      setErrorInfo({ summary });
      showToast(summary);
      return;
    }

    if (provider !== 'gemini' && !providerConfig.apiKey.trim()) {
      const summary = `Vui lòng nhập API Key cho nhà cung cấp ${
        provider === 'openrouter'
          ? 'OpenRouter'
          : provider === 'groq'
            ? 'Groq'
            : 'Tùy chỉnh'
      } trước khi dọn chữ Hán.`;
      setErrorInfo({ summary });
      showToast(summary);
      return;
    }

    if (provider === 'custom' && !providerConfig.baseUrl.trim()) {
      const summary =
        'Vui lòng nhập Base URL cho nhà cung cấp Tùy chỉnh trước khi dọn chữ Hán.';
      setErrorInfo({ summary });
      showToast(summary);
      return;
    }

    cleanHanziStopRef.current = false;
    setIsCleaningHanzi(true);
    setErrorInfo(null);
    setCleanHanziReport(null);
    setCleanHanziProgress({
      current: 0,
      total: batches.length,
      detail: `Tìm thấy ${totalDirtyParagraphs} đoạn còn chữ Hán — chia thành ${batches.length} nhóm nhỏ (~450 ký tự/nhóm)...`,
    });

    // Keep exact line-by-line matrix so untouched Vietnamese paragraphs remain 100% identical
    const chunkLinesMatrix: string[][] = translatedChunks.map((chunk) =>
      chunk.replace(/\r\n/g, '\n').split('\n')
    );

    const sessionId = activeSessionId || createSessionId();
    if (!activeSessionId) {
      setActiveSessionId(sessionId);
    }

    const sessionTitle =
      activeInputMode === 'paste'
        ? buildPasteTitle(activeDoc.rawText)
        : activeDoc.fileName;

    const persistCleanedChunks = async (nextTranslated: string[]) => {
      const record: HistorySessionRecord = {
        id: sessionId,
        title: sessionTitle,
        inputMode: activeInputMode,
        fileType: activeDoc.fileType,
        fileName: activeDoc.fileName,
        fileSize: activeDoc.fileSize,
        pageCount: activeDoc.pageCount,
        updatedAt: Date.now(),
        sourceLang,
        genre,
        glossary,
        rawText: activeDoc.rawText,
        segments: chunks,
        images: activeDoc.images,
        imageOrder: activeDoc.imageOrder,
        paragraphCount: activeDoc.paragraphCount,
        charCount: activeDoc.charCount,
        translatedChunks: [...nextTranslated],
        completedCount: nextTranslated.length,
        totalCount: chunks.length,
        recoveredImageCount,
      };
      try {
        await saveHistorySession(record);
        await refreshHistory();
      } catch {
        // Non-fatal if IndexedDB quota is full
      }
    };

    const callCleanApi = async (payloadText: string): Promise<string> => {
      const controller = new AbortController();
      cleanHanziAbortRef.current = controller;
      try {
        const resText = await translateChunkRequest({
          text: payloadText,
          sourceLang: 'zh',
          genre,
          glossary,
          previousContext: '',
          provider,
          model: modelName,
          baseUrl:
            provider === 'gemini' ? undefined : providerConfig.baseUrl.trim(),
          apiKey:
            provider === 'gemini' ? undefined : providerConfig.apiKey.trim(),
          mode: 'clean_hanzi',
          signal: controller.signal,
        });
        cleanHanziAbortRef.current = null;
        return resText;
      } catch (err) {
        cleanHanziAbortRef.current = null;
        throw err;
      }
    };

    const waitBetweenGroups = (ms: number): Promise<boolean> =>
      new Promise((resolve) => {
        const endAt = Date.now() + ms;
        const timer = window.setInterval(() => {
          if (cleanHanziStopRef.current) {
            window.clearInterval(timer);
            resolve(false);
            return;
          }
          if (Date.now() >= endAt) {
            window.clearInterval(timer);
            resolve(true);
          }
        }, 150);
      });

    const failures: CleanHanziFailureItem[] = [];
    let processedGroups = 0;
    let cleanedParagraphs = 0;
    let stoppedByUser = false;

    try {
      for (let bIdx = 0; bIdx < batches.length; bIdx++) {
        if (cleanHanziStopRef.current) {
          stoppedByUser = true;
          break;
        }

        const batch = batches[bIdx];
        const groupNum = bIdx + 1;
        const sampleSnippet = batch[0].text.slice(0, 90);

        setCleanHanziProgress({
          current: groupNum,
          total: batches.length,
          detail: `Đang dọn nhóm ${groupNum}/${batches.length} (${batch.length} đoạn)...`,
        });

        try {
          const payload = formatHanziBatchPayload(batch);
          const rawOutput = await callCleanApi(payload);
          let mappedOutputs = parseHanziBatchResponse(rawOutput, batch.length);

          // If a multi-paragraph batch lost paragraph alignment, cleanly re-translate each paragraph individually
          if (!mappedOutputs && batch.length > 1) {
            const singleResults: string[] = [];
            for (let sIdx = 0; sIdx < batch.length; sIdx++) {
              if (cleanHanziStopRef.current) {
                stoppedByUser = true;
                break;
              }
              setCleanHanziProgress({
                current: groupNum,
                total: batches.length,
                detail: `Đang dọn tách lẻ đoạn ${sIdx + 1}/${batch.length} thuộc nhóm ${groupNum}/${batches.length}...`,
              });
              const singleRaw = await callCleanApi(batch[sIdx].text);
              singleResults.push(singleRaw.trim());
            }
            if (stoppedByUser) break;
            mappedOutputs = singleResults;
          }

          if (!mappedOutputs || mappedOutputs.length !== batch.length) {
            failures.push({
              groupIndex: groupNum,
              totalGroups: batches.length,
              paragraphCount: batch.length,
              reasonType: 'empty',
              summary: `API trả về nội dung rỗng hoặc lệch số đoạn cho nhóm ${groupNum}/${batches.length}.`,
              rawError: rawOutput
                ? `Unaligned response (${rawOutput.slice(0, 220)})`
                : 'Empty response text.',
              sampleSnippet,
            });
            processedGroups = groupNum;
            continue;
          }

          let groupStillDirtyCount = 0;
          let groupLeftoverChars = 0;
          let firstStillDirtySample = '';

          for (let i = 0; i < batch.length; i++) {
            const ref = batch[i];
            const verified = ensureImageTagsPreserved(
              ref.text,
              mappedOutputs[i]
            );
            const cleanedLine = verified.text.replace(/\n{2,}/g, '\n').trim();

            if (!cleanedLine) {
              groupStillDirtyCount += 1;
              groupLeftoverChars += countChineseChars(ref.text);
              if (!firstStillDirtySample) {
                firstStillDirtySample = ref.text.slice(0, 90);
              }
              continue;
            }

            const beforeHanzi = countChineseChars(ref.text);
            const afterHanzi = countChineseChars(cleanedLine);

            // Apply updated text when fully clean or measurably cleaner than original
            if (afterHanzi === 0) {
              chunkLinesMatrix[ref.chunkIdx][ref.lineIdx] = cleanedLine;
              cleanedParagraphs += 1;
            } else if (afterHanzi < beforeHanzi) {
              chunkLinesMatrix[ref.chunkIdx][ref.lineIdx] = cleanedLine;
              groupStillDirtyCount += 1;
              groupLeftoverChars += afterHanzi;
              if (!firstStillDirtySample) {
                firstStillDirtySample = cleanedLine.slice(0, 90);
              }
            } else {
              groupStillDirtyCount += 1;
              groupLeftoverChars += afterHanzi;
              if (!firstStillDirtySample) {
                firstStillDirtySample = cleanedLine.slice(0, 90);
              }
            }
          }

          if (groupStillDirtyCount > 0) {
            failures.push({
              groupIndex: groupNum,
              totalGroups: batches.length,
              paragraphCount: groupStillDirtyCount,
              reasonType: 'still_hanzi',
              summary: `Model ${modelName} trả về kết quả nhưng vẫn còn sót ${groupLeftoverChars} ký tự chữ Hán ở ${groupStillDirtyCount}/${batch.length} đoạn.`,
              rawError: `Leftover Hanzi characters detected after cleanup (${groupLeftoverChars} chars remaining in ${groupStillDirtyCount} paragraph(s)).`,
              sampleSnippet: firstStillDirtySample || sampleSnippet,
            });
          }

          // Immediately update UI & IndexedDB after EVERY completed group
          const nextTranslated = chunkLinesMatrix.map((lines) =>
            lines.join('\n')
          );
          setTranslatedChunks(nextTranslated);
          await persistCleanedChunks(nextTranslated);
          processedGroups = groupNum;
        } catch (err) {
          if (
            cleanHanziStopRef.current ||
            (err instanceof DOMException && err.name === 'AbortError')
          ) {
            stoppedByUser = true;
            break;
          }

          const apiErr = err instanceof TranslateApiError ? err : null;
          const statusCode = apiErr?.statusCode ?? 500;
          const finishReason = apiErr?.finishReason;
          const rawError =
            apiErr?.rawError ||
            (err instanceof Error ? err.message : String(err));

          processedGroups = groupNum;

          // Case 1: Safety / Prohibited Content Block -> log explicitly & continue cleaning other groups
          if (
            apiErr?.blocked ||
            statusCode === 422 ||
            (finishReason &&
              /SAFETY|PROHIBITED_CONTENT|BLOCKLIST|RECITATION|content_filter/i.test(
                finishReason
              ))
          ) {
            failures.push({
              groupIndex: groupNum,
              totalGroups: batches.length,
              paragraphCount: batch.length,
              reasonType: 'safety_block',
              finishReason: finishReason || 'SAFETY',
              statusCode,
              summary:
                apiErr?.message ||
                `Bị bộ lọc an toàn chặn ${batch.length} đoạn (finishReason: ${finishReason || 'SAFETY'}).`,
              rawError,
              sampleSnippet,
            });
            continue;
          }

          // Case 2: Rate limit (429) -> log explicitly & stop so user doesn't waste requests
          if (statusCode === 429) {
            failures.push({
              groupIndex: groupNum,
              totalGroups: batches.length,
              paragraphCount: batch.length,
              reasonType: 'rate_limit',
              statusCode: 429,
              summary: `Dừng tại nhóm ${groupNum}/${batches.length} do API giới hạn tốc độ (429) trên model ${modelName}.`,
              rawError,
              sampleSnippet,
            });
            break;
          }

          // Case 3: Empty response (502) -> log explicitly & continue remaining groups
          if (statusCode === 502) {
            failures.push({
              groupIndex: groupNum,
              totalGroups: batches.length,
              paragraphCount: batch.length,
              reasonType: 'empty',
              finishReason,
              statusCode: 502,
              summary:
                apiErr?.message ||
                `API trả về nội dung rỗng cho nhóm ${groupNum}/${batches.length}.`,
              rawError,
              sampleSnippet,
            });
            continue;
          }

          // Case 4: Other fatal API error (401/403/402/404/network) -> log explicitly & stop
          failures.push({
            groupIndex: groupNum,
            totalGroups: batches.length,
            paragraphCount: batch.length,
            reasonType: 'api_error',
            finishReason,
            statusCode,
            summary:
              apiErr?.message ||
              `Lỗi API (mã ${statusCode}) khi dọn nhóm ${groupNum}/${batches.length}.`,
            rawError,
            sampleSnippet,
          });
          break;
        }

        // Short polite pause between groups to avoid 429 spikes
        if (bIdx < batches.length - 1 && !cleanHanziStopRef.current) {
          const delayMs = provider === 'gemini' ? 2200 : 1200;
          const okToContinue = await waitBetweenGroups(delayMs);
          if (!okToContinue) {
            stoppedByUser = true;
            break;
          }
        }
      }

      const finalTranslated = chunkLinesMatrix.map((lines) => lines.join('\n'));
      const remainingDirtyParagraphs =
        countDirtyHanziParagraphs(finalTranslated);

      const report: CleanHanziReport = {
        provider,
        model: modelName,
        totalDirtyParagraphs,
        totalGroups: batches.length,
        processedGroups,
        cleanedParagraphs,
        remainingDirtyParagraphs,
        stoppedByUser,
        failures,
      };
      setCleanHanziReport(report);

      if (remainingDirtyParagraphs === 0 && failures.length === 0) {
        showToast(
          `Đã dọn sạch 100% chữ Hán cho toàn bộ ${cleanedParagraphs} đoạn!`
        );
      } else if (stoppedByUser) {
        showToast(
          `Đã dừng dọn chữ Hán: sạch ${cleanedParagraphs} đoạn, còn ${remainingDirtyParagraphs} đoạn.`
        );
      } else {
        showToast(
          `Đã dọn sạch ${cleanedParagraphs}/${totalDirtyParagraphs} đoạn — xem chi tiết ${failures.length} nhóm lỗi/bị chặn ngay trên khung đọc.`
        );
      }
    } finally {
      cleanHanziAbortRef.current = null;
      cleanHanziStopRef.current = false;
      setIsCleaningHanzi(false);
      setCleanHanziProgress(null);
    }
  }, [
    activeDoc,
    activeInputMode,
    activeSessionId,
    aiSettings,
    chunks,
    genre,
    glossary,
    isCleaningHanzi,
    isRunning,
    recoveredImageCount,
    refreshHistory,
    showToast,
    sourceLang,
    translatedChunks,
  ]);

  const handleExportDocx = async () => {
    if (!activeDoc || !fullTranslatedText.trim() || isExportingDocx) return;
    setIsExportingDocx(true);
    try {
      const outBase =
        activeDoc.fileType === 'text' ? 'ban_dich_nhanh.docx' : activeDoc.fileName;
      await exportTranslationToDocx(
        fullTranslatedText,
        activeDoc.images,
        outBase
      );
      showToast('Đã tải xuống file Word (.docx) chuẩn sách in.');
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Không thể xuất file Word.';
      setErrorInfo({ summary: msg });
    } finally {
      setIsExportingDocx(false);
    }
  };

  const handleExportPdf = () => {
    if (!activeDoc || !fullTranslatedText.trim()) return;
    if (viewMode !== 'translated') {
      setViewMode('translated');
    }
    setMobileTab('reader');
    showToast('Chọn "Lưu dưới dạng PDF" (Save as PDF) trong hộp thoại in.');
    window.setTimeout(() => {
      window.print();
    }, 180);
  };

  const canQuickExport = Boolean(activeDoc && fullTranslatedText.trim().length > 0);

  return (
    <div className="min-h-screen lg:h-screen flex flex-col bg-[#F7F8FA] text-slate-900 print-root">
      {/* Hidden native file input supporting desktop & Android file pickers */}
      <input
        ref={fileInputRef}
        type="file"
        accept=".docx,.pdf,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
        onChange={handleFileInputChange}
        className="hidden"
      />

      {/* Top Navigation Bar — strict 3-zone contract */}
      <header className="no-print sticky top-0 z-20 h-[56px] bg-white border-b border-slate-200 px-4 sm:px-6 flex items-center justify-between gap-6 shrink-0">
        {/* Zone 1: Single-line brand wordmark */}
        <a
          href="#top"
          onClick={(e) => {
            e.preventDefault();
            setMobileTab('controls');
          }}
          className="text-base font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0"
        >
          Tool Dịch Truyện AI
        </a>

        {/* Zone 2: Concise single-line navigation links (desktop) */}
        <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-600">
          <button
            type="button"
            onClick={() => handleSidebarTabChange('history')}
            className={`transition-colors whitespace-nowrap shrink-0 ${
              sidebarTab === 'history'
                ? 'text-slate-900 font-semibold'
                : 'hover:text-slate-900'
            }`}
          >
            Lịch sử dịch
            {historySessions.length > 0 ? ` (${historySessions.length})` : ''}
          </button>
          <button
            type="button"
            onClick={() => setViewMode('translated')}
            className={`transition-colors whitespace-nowrap shrink-0 ${
              viewMode === 'translated'
                ? 'text-slate-900 font-semibold'
                : 'hover:text-slate-900'
            }`}
          >
            Bản dịch
          </button>
          <button
            type="button"
            disabled={!activeDoc}
            onClick={() => setViewMode('original')}
            className={`transition-colors whitespace-nowrap shrink-0 disabled:opacity-40 ${
              viewMode === 'original'
                ? 'text-slate-900 font-semibold'
                : 'hover:text-slate-900'
            }`}
          >
            Bản gốc
          </button>
          <button
            type="button"
            disabled={!canQuickExport}
            onClick={handleExportPdf}
            className="hover:text-slate-900 transition-colors whitespace-nowrap shrink-0 disabled:opacity-40"
          >
            In / Xuất PDF
          </button>
        </nav>

        {/* Zone 3: Single Primary Action */}
        <div className="flex items-center shrink-0">
          <button
            type="button"
            disabled={isRunning || isParsing}
            onClick={handleTriggerFilePicker}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg bg-[#1D4ED8] text-white hover:bg-[#1E40AF] disabled:opacity-50 transition-colors whitespace-nowrap shrink-0 min-h-[38px]"
          >
            <Upload className="w-3.5 h-3.5" />
            <span>Chọn file (.docx / .pdf)</span>
          </button>
        </div>
      </header>

      {/* Mobile View Switcher (non-sticky to respect 15% mobile sticky cap) */}
      <div className="no-print lg:hidden bg-white border-b border-slate-200 px-3 py-2">
        <div className="grid grid-cols-2 gap-1 p-1 bg-slate-100 rounded-lg">
          <button
            type="button"
            onClick={() => setMobileTab('controls')}
            className={`inline-flex items-center justify-center gap-1.5 py-2 px-3 text-xs font-semibold rounded-md transition-colors min-h-[40px] whitespace-nowrap ${
              mobileTab === 'controls'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600'
            }`}
          >
            <SlidersHorizontal className="w-3.5 h-3.5" />
            <span>
              Thiết lập &amp; Dịch
              {chunks.length > 0 ? ` (${completedChunks}/${chunks.length})` : ''}
            </span>
          </button>
          <button
            type="button"
            onClick={() => setMobileTab('reader')}
            className={`inline-flex items-center justify-center gap-1.5 py-2 px-3 text-xs font-semibold rounded-md transition-colors min-h-[40px] whitespace-nowrap ${
              mobileTab === 'reader'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600'
            }`}
          >
            <BookOpen className="w-3.5 h-3.5" />
            <span>Đọc &amp; Xuất file</span>
          </button>
        </div>
      </div>

      {/* Main Split Workspace */}
      <main className="flex-1 flex flex-col lg:flex-row lg:overflow-hidden print-root">
        {/* Left Control Sidebar */}
        <div
          className={`no-print ${
            mobileTab === 'controls' ? 'flex' : 'hidden'
          } lg:flex flex-col lg:h-full`}
        >
          <TranslationControls
            sidebarTab={sidebarTab}
            onSidebarTabChange={handleSidebarTabChange}
            pastedText={pastedText}
            onPastedTextChange={handlePastedTextChange}
            onPasteFromClipboard={handlePasteFromClipboard}
            onClearPastedText={handleClearPastedText}
            parsedDoc={activeDoc}
            loadedFromHistory={loadedFromHistory}
            isParsing={isParsing}
            parseProgress={parseProgress}
            parseError={parseError}
            onFileSelected={handleFileSelected}
            onTriggerFilePicker={handleTriggerFilePicker}
            aiSettings={aiSettings}
            onChangeProvider={handleChangeProvider}
            onUpdateProviderConfig={handleUpdateProviderConfig}
            onImportAiSettings={handleImportAiSettings}
            onNotify={showToast}
            onScanModels={handleScanModels}
            isScanningModels={isScanningModels}
            scanError={scanError}
            sourceLang={sourceLang}
            onSourceLangChange={handleSourceLangChange}
            genre={genre}
            onGenreChange={setGenre}
            glossary={glossary}
            onGlossaryChange={setGlossary}
            status={status}
            completedChunks={completedChunks}
            totalChunks={chunks.length}
            recoveredImageCount={recoveredImageCount}
            cooldownInfo={cooldownInfo}
            retryInfo={retryInfo}
            autoCleanStatus={autoCleanStatus}
            fallbackNotice={fallbackNotice}
            errorInfo={errorInfo}
            wakeLockActive={wakeLockActive}
            pendingMatchedHistory={
              sidebarTab === 'file' ? pendingMatchedHistory : null
            }
            onResumeMatchedHistory={handleResumeMatchedHistory}
            onDismissMatchedHistory={handleDismissMatchedHistory}
            onStartOrResume={handleStartOrResume}
            onPause={handlePause}
            onRestartFromScratch={handleRestartFromScratch}
            historySessions={historySessions}
            activeSessionId={activeSessionId}
            onContinueHistorySession={handleContinueHistorySession}
            onReadHistorySession={handleReadHistorySession}
            onDeleteHistorySession={handleDeleteHistorySession}
          />
        </div>

        {/* Right Book Reader & Export Canvas */}
        <div
          className={`flex-1 flex flex-col min-w-0 lg:h-full print-root ${
            mobileTab === 'reader' ? 'flex' : 'hidden'
          } lg:flex`}
        >
          <BookReader
            document={activeDoc}
            translatedText={fullTranslatedText}
            viewMode={viewMode}
            onViewModeChange={setViewMode}
            readerTheme={readerTheme}
            onReaderThemeChange={setReaderTheme}
            fontSize={fontSize}
            onFontSizeChange={setFontSize}
            onCopyTranslation={handleCopyTranslation}
            onCleanHanzi={handleCleanLeftoverHanzi}
            onStopCleanHanzi={handleStopCleanHanzi}
            isCleaningHanzi={isCleaningHanzi}
            cleanHanziProgress={cleanHanziProgress}
            dirtyHanziParagraphCount={dirtyHanziParagraphCount}
            cleanHanziReport={cleanHanziReport}
            onDismissCleanHanziReport={() => setCleanHanziReport(null)}
            activeProvider={aiSettings.activeProvider}
            activeModelName={activeModelName}
            onSwitchToOpenRouter={handleSwitchToOpenRouterForCleanup}
            onExportDocx={handleExportDocx}
            onExportPdf={handleExportPdf}
            isExportingDocx={isExportingDocx}
            onTriggerUpload={handleTriggerFilePicker}
            onSwitchToPaste={() => {
              handleSidebarTabChange('paste');
              setMobileTab('controls');
            }}
            completedChunks={completedChunks}
            totalChunks={chunks.length}
            isTranslating={isRunning}
          />
        </div>
      </main>

      {/* Lightweight Toast Notification */}
      {toastMessage && (
        <div
          role="status"
          aria-live="polite"
          className="no-print fixed bottom-5 right-5 z-50 max-w-sm bg-slate-900 text-white text-xs font-medium px-4 py-3 rounded-lg shadow-lg"
        >
          {toastMessage}
        </div>
      )}
    </div>
  );
}
