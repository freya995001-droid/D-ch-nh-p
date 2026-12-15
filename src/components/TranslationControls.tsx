import { type DragEvent, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  FileUp,
  Pause,
  Play,
  RotateCcw,
  ShieldCheck,
  Smartphone,
  Trash2,
} from 'lucide-react';
import {
  GENRE_OPTIONS,
  type AiProviderId,
  type AiSettingsState,
  type HistorySessionRecord,
  type ParsedDocument,
  type ProviderConfig,
  type SidebarTab,
  type SourceLanguage,
  type StoryGenre,
  type TranslationStatus,
} from '../types';
import { AiSettingsPanel } from './AiSettingsPanel';
import { HistoryTabPanel } from './HistoryTabPanel';

interface TranslationControlsProps {
  sidebarTab: SidebarTab;
  onSidebarTabChange: (tab: SidebarTab) => void;
  pastedText: string;
  onPastedTextChange: (val: string) => void;
  onPasteFromClipboard: () => Promise<boolean>;
  onClearPastedText: () => void;

  parsedDoc: ParsedDocument | null;
  loadedFromHistory: boolean;
  isParsing: boolean;
  parseProgress: { percent: number; detail: string };
  parseError: string | null;
  onFileSelected: (file: File) => void;
  onTriggerFilePicker: () => void;

  aiSettings: AiSettingsState;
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

  sourceLang: SourceLanguage;
  onSourceLangChange: (lang: SourceLanguage) => void;
  genre: StoryGenre;
  onGenreChange: (genre: StoryGenre) => void;
  glossary: string;
  onGlossaryChange: (val: string) => void;

  status: TranslationStatus;
  completedChunks: number;
  totalChunks: number;
  recoveredImageCount: number;
  cooldownInfo: { secondsLeft: number; nextPart: number } | null;
  retryInfo: {
    secondsLeft: number;
    attempt: number;
    maxAttempts: number;
    reason: string;
  } | null;
  autoCleanStatus: string | null;
  fallbackNotice: string | null;
  errorInfo: { summary: string; rawError?: string } | null;
  wakeLockActive: boolean;

  pendingMatchedHistory: HistorySessionRecord | null;
  onResumeMatchedHistory: () => void;
  onDismissMatchedHistory: () => void;

  onStartOrResume: () => void;
  onPause: () => void;
  onRestartFromScratch: () => void;

  historySessions: HistorySessionRecord[];
  activeSessionId: string | null;
  onContinueHistorySession: (session: HistorySessionRecord) => void;
  onReadHistorySession: (session: HistorySessionRecord) => void;
  onDeleteHistorySession: (id: string) => Promise<void>;
}

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatShortTime(ts: number): string {
  try {
    return new Intl.DateTimeFormat('vi-VN', {
      hour: '2-digit',
      minute: '2-digit',
      day: '2-digit',
      month: '2-digit',
    }).format(new Date(ts));
  } catch {
    return '';
  }
}

export function TranslationControls({
  sidebarTab,
  onSidebarTabChange,
  pastedText,
  onPastedTextChange,
  onPasteFromClipboard,
  onClearPastedText,
  parsedDoc,
  loadedFromHistory,
  isParsing,
  parseProgress,
  parseError,
  onFileSelected,
  onTriggerFilePicker,
  aiSettings,
  onChangeProvider,
  onUpdateProviderConfig,
  onImportAiSettings,
  onNotify,
  onScanModels,
  isScanningModels,
  scanError,
  sourceLang,
  onSourceLangChange,
  genre,
  onGenreChange,
  glossary,
  onGlossaryChange,
  status,
  completedChunks,
  totalChunks,
  recoveredImageCount,
  cooldownInfo,
  retryInfo,
  autoCleanStatus,
  fallbackNotice,
  errorInfo,
  wakeLockActive,
  pendingMatchedHistory,
  onResumeMatchedHistory,
  onDismissMatchedHistory,
  onStartOrResume,
  onPause,
  onRestartFromScratch,
  historySessions,
  activeSessionId,
  onContinueHistorySession,
  onReadHistorySession,
  onDeleteHistorySession,
}: TranslationControlsProps) {
  const [isDragging, setIsDragging] = useState(false);
  const pasteTextareaRef = useRef<HTMLTextAreaElement | null>(null);

  const isRunning =
    status === 'translating' || status === 'cooldown' || status === 'retrying';
  const progressPercent =
    totalChunks > 0 ? Math.round((completedChunks / totalChunks) * 100) : 0;

  const handlePasteButtonClick = async () => {
    const pasted = await onPasteFromClipboard();
    if (!pasted && pasteTextareaRef.current) {
      pasteTextareaRef.current.focus();
    }
  };

  const handleDragOver = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    if (!isRunning && !isParsing) setIsDragging(true);
  };

  const handleDragLeave = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
    if (isRunning || isParsing) return;
    const dropped = e.dataTransfer.files?.[0];
    if (dropped) {
      onFileSelected(dropped);
    }
  };

  return (
    <aside className="no-print w-full lg:w-[410px] xl:w-[430px] shrink-0 bg-white lg:border-r border-slate-200 flex flex-col lg:overflow-y-auto">
      <div className="p-4 sm:p-5 space-y-6">
        {/* Top 3-Tab Switcher: File Upload | Direct Paste | Translation History */}
        <div>
          <div
            className="grid grid-cols-3 gap-1 p-1 bg-slate-100 rounded-lg mb-4"
            role="tablist"
            aria-label="Chọn chế độ nhập liệu hoặc lịch sử dịch"
          >
            <button
              type="button"
              role="tab"
              aria-selected={sidebarTab === 'file'}
              disabled={isRunning || isParsing}
              onClick={() => onSidebarTabChange('file')}
              className={`py-2 px-1.5 text-[11px] sm:text-xs font-semibold rounded-md transition-colors whitespace-nowrap truncate min-h-[42px] disabled:opacity-60 ${
                sidebarTab === 'file'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              📂 Tải file
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={sidebarTab === 'paste'}
              disabled={isRunning || isParsing}
              onClick={() => onSidebarTabChange('paste')}
              className={`py-2 px-1.5 text-[11px] sm:text-xs font-semibold rounded-md transition-colors whitespace-nowrap truncate min-h-[42px] disabled:opacity-60 ${
                sidebarTab === 'paste'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              📝 Dán văn bản
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={sidebarTab === 'history'}
              disabled={isParsing}
              onClick={() => onSidebarTabChange('history')}
              className={`py-2 px-1.5 text-[11px] sm:text-xs font-semibold rounded-md transition-colors whitespace-nowrap truncate min-h-[42px] disabled:opacity-60 ${
                sidebarTab === 'history'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              📚 Lịch sử
              {historySessions.length > 0 ? ` (${historySessions.length})` : ''}
            </button>
          </div>

          {sidebarTab === 'history' ? (
            <HistoryTabPanel
              sessions={historySessions}
              activeSessionId={activeSessionId}
              isRunning={isRunning}
              onContinueSession={onContinueHistorySession}
              onReadSession={onReadHistorySession}
              onDeleteSession={onDeleteHistorySession}
            />
          ) : sidebarTab === 'file' ? (
            <>
              <div className="flex items-baseline justify-between mb-2">
                <h2 className="text-sm font-semibold text-slate-900">
                  1. Tải file (Word / PDF)
                </h2>
                <span className="text-xs text-slate-500">.docx · .pdf</span>
              </div>

              <div
                onDragOver={handleDragOver}
                onDragLeave={handleDragLeave}
                onDrop={handleDrop}
                onClick={() => {
                  if (!isRunning && !isParsing) onTriggerFilePicker();
                }}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => {
                  if (
                    (e.key === 'Enter' || e.key === ' ') &&
                    !isRunning &&
                    !isParsing
                  ) {
                    e.preventDefault();
                    onTriggerFilePicker();
                  }
                }}
                className={`rounded-xl border border-dashed p-5 text-center transition-colors ${
                  isRunning || isParsing
                    ? 'border-slate-200 bg-slate-50 opacity-70 cursor-not-allowed'
                    : isDragging
                      ? 'border-[#1D4ED8] bg-blue-50/50'
                      : 'border-slate-300 bg-slate-50/60 hover:border-[#1D4ED8] hover:bg-blue-50/30'
                }`}
              >
                <FileUp className="w-6 h-6 text-slate-500 mx-auto mb-2" />
                <p className="text-sm font-medium text-slate-800">
                  {parsedDoc && parsedDoc.fileType !== 'text'
                    ? 'Chọn file khác để thay thế'
                    : 'Nhấn để chọn hoặc kéo thả file'}
                </p>
                <p className="text-xs text-slate-500 mt-1">
                  Tự động tách chữ &amp; ảnh minh họa đúng thứ tự đọc
                </p>
              </div>

              {/* Parsing progress */}
              {isParsing && (
                <div className="mt-3 p-3.5 rounded-lg border border-slate-200 bg-slate-50">
                  <div className="flex items-center justify-between text-xs mb-1.5">
                    <span className="font-medium text-slate-700 truncate pr-2">
                      {parseProgress.detail}
                    </span>
                    <span className="font-mono tabular-nums text-slate-600 shrink-0">
                      {parseProgress.percent}%
                    </span>
                  </div>
                  <div className="h-1.5 w-full bg-slate-200 rounded-full overflow-hidden">
                    <div
                      className="h-full bg-[#1D4ED8] transition-all duration-200"
                      style={{ width: `${parseProgress.percent}%` }}
                    />
                  </div>
                </div>
              )}

              {/* Parse error */}
              {parseError && (
                <div className="mt-3 p-3.5 rounded-lg border border-red-200 bg-red-50 flex items-start gap-2.5 text-xs text-red-800">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-600" />
                  <p className="leading-relaxed">{parseError}</p>
                </div>
              )}

              {/* Parsed or restored file metadata */}
              {parsedDoc && parsedDoc.fileType !== 'text' && !isParsing && (
                <div className="mt-3 pt-3 border-t border-slate-200">
                  <p
                    className="text-sm font-semibold text-slate-900 truncate"
                    title={parsedDoc.fileName}
                  >
                    {parsedDoc.fileName}
                  </p>
                  <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-500 tabular-nums">
                    <span>{formatFileSize(parsedDoc.fileSize)}</span>
                    <span aria-hidden="true">·</span>
                    {parsedDoc.pageCount ? (
                      <>
                        <span>{parsedDoc.pageCount} trang</span>
                        <span aria-hidden="true">·</span>
                      </>
                    ) : null}
                    <span>{parsedDoc.charCount.toLocaleString('vi-VN')} ký tự</span>
                    <span aria-hidden="true">·</span>
                    <span className="font-medium text-slate-700">
                      {parsedDoc.imageOrder.length} ảnh minh họa
                    </span>
                  </div>
                  {loadedFromHistory && (
                    <p className="mt-1.5 text-[11px] text-emerald-700 font-medium">
                      Đã nạp sẵn toàn bộ văn bản &amp; ảnh từ Lịch sử IndexedDB — không cần tải lại file gốc.
                    </p>
                  )}
                </div>
              )}

              {/* Matched IndexedDB History Recovery Banner */}
              {pendingMatchedHistory && !isRunning && (
                <div className="mt-4 p-4 rounded-xl border border-blue-200 bg-blue-50/70 space-y-3">
                  <div className="flex items-start gap-2.5">
                    <Clock className="w-4 h-4 text-[#1D4ED8] shrink-0 mt-0.5" />
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-slate-900">
                        Tìm thấy tiến độ dịch đã lưu trong Lịch sử
                      </p>
                      <p className="text-xs text-slate-600 mt-0.5 tabular-nums">
                        Đã hoàn thành {pendingMatchedHistory.completedCount}/
                        {pendingMatchedHistory.totalCount} phần · Lưu lúc{' '}
                        {formatShortTime(pendingMatchedHistory.updatedAt)}
                      </p>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={onResumeMatchedHistory}
                      className="flex-1 inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg bg-[#1D4ED8] text-white hover:bg-[#1E40AF] transition-colors whitespace-nowrap min-h-[40px]"
                    >
                      <Play className="w-3.5 h-3.5" />
                      <span>
                        {pendingMatchedHistory.completedCount <
                        pendingMatchedHistory.totalCount
                          ? `Tiếp tục từ phần ${pendingMatchedHistory.completedCount + 1}`
                          : 'Mở bản dịch đã xong'}
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={onDismissMatchedHistory}
                      className="inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-300 bg-white text-slate-700 hover:bg-slate-50 transition-colors whitespace-nowrap min-h-[40px]"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Dịch mới từ đầu</span>
                    </button>
                  </div>
                </div>
              )}
            </>
          ) : (
            /* Tab 2: Direct Paste Text Mode */
            <div className="space-y-2.5">
              <div className="flex items-baseline justify-between">
                <h2 className="text-sm font-semibold text-slate-900">
                  1. Dán văn bản trực tiếp
                </h2>
                <span className="text-xs text-slate-500">Dịch nhanh</span>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={isRunning}
                  onClick={() => void handlePasteButtonClick()}
                  className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg border border-slate-300 bg-white text-slate-800 hover:bg-slate-50 disabled:opacity-50 transition-colors whitespace-nowrap min-h-[42px]"
                >
                  <span>📋 Dán</span>
                </button>
                <button
                  type="button"
                  disabled={isRunning || !pastedText}
                  onClick={onClearPastedText}
                  className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg border border-slate-300 bg-white text-slate-700 hover:bg-red-50 hover:text-red-700 hover:border-red-200 disabled:opacity-45 transition-colors whitespace-nowrap min-h-[42px]"
                >
                  <span>🗑️ Xóa trắng</span>
                </button>
              </div>

              <textarea
                ref={pasteTextareaRef}
                rows={8}
                value={pastedText}
                disabled={isRunning}
                onChange={(e) => onPastedTextChange(e.target.value)}
                placeholder="Dán trực tiếp đoạn hoặc chương truyện Tiếng Anh / Tiếng Trung vào đây... Hệ thống sẽ tự động chia khúc và tự lưu tiến độ vào IndexedDB."
                className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-3 text-sm leading-relaxed text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]/20 focus:border-[#1D4ED8] disabled:bg-slate-50 resize-y min-h-[190px]"
              />

              {parsedDoc && parsedDoc.fileType === 'text' ? (
                <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-500 tabular-nums">
                  <span>{parsedDoc.charCount.toLocaleString('vi-VN')} ký tự</span>
                  <span aria-hidden="true">·</span>
                  <span>{parsedDoc.paragraphCount.toLocaleString('vi-VN')} đoạn</span>
                  <span aria-hidden="true">·</span>
                  <span className="font-medium text-slate-700">
                    Tự chia {totalChunks} phần dịch
                  </span>
                </div>
              ) : (
                <p className="text-xs text-slate-500">
                  Mọi phiên dịch dán nhanh đều tự động lưu vào mục Lịch sử dịch sau từng phần.
                </p>
              )}
            </div>
          )}
        </div>

        {/* Sections 2 & 3 only shown when on File or Paste tab */}
        {sidebarTab !== 'history' && (
          <>
            <hr className="border-slate-200" />

            {/* 2. AI Provider & Translation Settings */}
            <div className="space-y-4">
              <h2 className="text-sm font-semibold text-slate-900">
                2. Cài đặt AI &amp; Dịch thuật
              </h2>

              <AiSettingsPanel
                settings={aiSettings}
                onChangeProvider={onChangeProvider}
                onUpdateProviderConfig={onUpdateProviderConfig}
                onImportAiSettings={onImportAiSettings}
                onNotify={onNotify}
                onScanModels={onScanModels}
                isScanningModels={isScanningModels}
                scanError={scanError}
                disabled={isRunning}
                canSwitchMidwayHint={
                  completedChunks > 0 && completedChunks < totalChunks
                }
              />

              <hr className="border-slate-100" />

              {/* Source Language */}
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1.5">
                  Ngôn ngữ gốc
                </label>
                <div className="grid grid-cols-2 gap-1 p-1 bg-slate-100 rounded-lg">
                  <button
                    type="button"
                    disabled={isRunning}
                    onClick={() => onSourceLangChange('en')}
                    className={`py-2 px-2.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap min-h-[40px] disabled:opacity-60 ${
                      sourceLang === 'en'
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Tiếng Anh (6.000 kt/phần)
                  </button>
                  <button
                    type="button"
                    disabled={isRunning}
                    onClick={() => onSourceLangChange('zh')}
                    className={`py-2 px-2.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap min-h-[40px] disabled:opacity-60 ${
                      sourceLang === 'zh'
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Tiếng Trung (2.200 kt/phần)
                  </button>
                </div>
              </div>

              {/* Story Genre */}
              <div>
                <label
                  htmlFor="story-genre-select"
                  className="block text-xs font-medium text-slate-700 mb-1.5"
                >
                  Thể loại &amp; văn phong dịch
                </label>
                <select
                  id="story-genre-select"
                  value={genre}
                  disabled={isRunning}
                  onChange={(e) => onGenreChange(e.target.value as StoryGenre)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]/20 focus:border-[#1D4ED8] disabled:bg-slate-50 disabled:text-slate-500 min-h-[44px]"
                >
                  {GENRE_OPTIONS.map((opt) => (
                    <option key={opt.id} value={opt.id}>
                      {opt.label}
                    </option>
                  ))}
                </select>
                <p className="mt-1.5 text-xs text-slate-500">
                  {GENRE_OPTIONS.find((o) => o.id === genre)?.description}
                </p>
              </div>

              {/* Glossary */}
              <div>
                <label
                  htmlFor="glossary-input"
                  className="block text-xs font-medium text-slate-700 mb-1.5"
                >
                  Bảng nhân vật &amp; Quy ước xưng hô (Glossary — tùy chọn)
                </label>
                <textarea
                  id="glossary-input"
                  rows={3}
                  value={glossary}
                  disabled={isRunning}
                  onChange={(e) => onGlossaryChange(e.target.value)}
                  placeholder={
                    sourceLang === 'zh'
                      ? 'Ví dụ:\n林风 = Lâm Phong (xưng: ta - ngươi)\n宗主 = Tông chủ\n青云剑 = Thanh Vân Kiếm'
                      : 'Ví dụ:\nArthur = Arthur (xưng: tôi - cậu)\nLady Evelyn = Tiểu thư Evelyn\nAether = Nguyên khí'
                  }
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs leading-relaxed text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]/20 focus:border-[#1D4ED8] disabled:bg-slate-50 resize-y"
                />
              </div>
            </div>

            <hr className="border-slate-200" />

            {/* 3. Translation Execution & Live Progress */}
            <div className="space-y-3.5">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-semibold text-slate-900">
                  3. Tiến trình dịch truyện
                </h2>
                {parsedDoc && totalChunks > 0 && (
                  <span className="text-xs font-mono tabular-nums text-slate-600">
                    {completedChunks}/{totalChunks} phần ({progressPercent}%)
                  </span>
                )}
              </div>

              {/* Progress Bar */}
              {parsedDoc && totalChunks > 0 && (
                <div className="space-y-2">
                  <div className="h-2 w-full bg-slate-100 rounded-full overflow-hidden">
                    <div
                      className={`h-full transition-all duration-300 ${
                        status === 'completed'
                          ? 'bg-emerald-600'
                          : status === 'retrying'
                            ? 'bg-amber-500'
                            : 'bg-[#1D4ED8]'
                      }`}
                      style={{ width: `${progressPercent}%` }}
                    />
                  </div>

                  <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-slate-500">
                    {wakeLockActive && (
                      <span className="inline-flex items-center gap-1 text-slate-700 font-medium">
                        <Smartphone className="w-3.5 h-3.5 text-[#1D4ED8]" />
                        <span>Đang giữ sáng màn hình</span>
                      </span>
                    )}
                    {recoveredImageCount > 0 && (
                      <span className="inline-flex items-center gap-1 text-emerald-700 font-medium">
                        <ShieldCheck className="w-3.5 h-3.5" />
                        <span>Đã tự bảo vệ {recoveredImageCount} ảnh</span>
                      </span>
                    )}
                    {completedChunks > 0 && (
                      <span>Đã tự lưu vào IndexedDB</span>
                    )}
                  </div>
                </div>
              )}

              {/* 6-second pacing cooldown line */}
              {status === 'cooldown' && cooldownInfo && (
                <div className="flex items-center justify-between gap-2 text-xs text-slate-600 bg-slate-50 border border-slate-200 rounded-lg px-3 py-2">
                  <span className="inline-flex items-center gap-1.5">
                    <Clock className="w-3.5 h-3.5 text-[#1D4ED8] shrink-0" />
                    <span>
                      Nghỉ nhịp tránh giới hạn RPM, gửi phần{' '}
                      {cooldownInfo.nextPart} sau
                    </span>
                  </span>
                  <span className="font-mono tabular-nums font-semibold text-slate-900 shrink-0">
                    {cooldownInfo.secondsLeft}s
                  </span>
                </div>
              )}

              {/* Auto-Clean Hanzi status notice */}
              {autoCleanStatus && (
                <div className="p-3 rounded-lg border border-indigo-200 bg-indigo-50/70 text-xs text-indigo-900 leading-relaxed">
                  {autoCleanStatus}
                </div>
              )}

              {/* Fallback model switch notice */}
              {fallbackNotice && (
                <div className="p-3 rounded-lg border border-blue-200 bg-blue-50/70 text-xs text-slate-800 leading-relaxed">
                  {fallbackNotice}
                </div>
              )}

              {/* Retry countdown notice (429 / 503) */}
              {status === 'retrying' && retryInfo && (
                <div className="p-3.5 rounded-lg border border-amber-200 bg-amber-50 text-xs text-amber-900 space-y-1">
                  <div className="flex items-center justify-between font-semibold">
                    <span>Đang chờ giới hạn API</span>
                    <span className="font-mono tabular-nums">
                      {retryInfo.secondsLeft}s · Lần {retryInfo.attempt}/
                      {retryInfo.maxAttempts}
                    </span>
                  </div>
                  <p className="text-amber-800 leading-relaxed">
                    {retryInfo.reason}
                  </p>
                </div>
              )}

              {/* Error message with exact raw upstream error detail */}
              {errorInfo && (
                <div className="p-3.5 rounded-lg border border-red-200 bg-red-50 space-y-2 text-xs text-red-900">
                  <div className="flex items-start gap-2">
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-600" />
                    <p className="font-medium leading-relaxed">
                      {errorInfo.summary}
                    </p>
                  </div>
                  {errorInfo.rawError && (
                    <div className="rounded-md bg-white/80 border border-red-200/80 p-2.5 text-[11px] font-mono text-red-950 break-words whitespace-pre-wrap max-h-36 overflow-y-auto">
                      {errorInfo.rawError}
                    </div>
                  )}
                  <p className="text-[11px] text-red-800">
                    Tiến độ đã được lưu an toàn vào IndexedDB. Bạn có thể đổi
                    nhà cung cấp AI (Groq / OpenRouter / Gemini) hoặc model khác
                    ở trên rồi bấm “Dịch tiếp”.
                  </p>
                </div>
              )}

              {/* Completion confirmation */}
              {status === 'completed' && parsedDoc && (
                <div className="p-3.5 rounded-lg border border-emerald-200 bg-emerald-50 flex items-start gap-2.5 text-xs text-emerald-900">
                  <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-600" />
                  <p className="leading-relaxed">
                    Đã dịch hoàn tất {totalChunks} phần
                    {parsedDoc.imageOrder.length > 0
                      ? ` và giữ nguyên ${parsedDoc.imageOrder.length} ảnh minh họa`
                      : ''}
                    . Bạn có thể đọc, sao chép hoặc tải file Word (.docx) / PDF
                    (.pdf).
                  </p>
                </div>
              )}

              {/* Primary Action Buttons */}
              <div className="flex items-center gap-2 pt-1">
                {isRunning ? (
                  <button
                    type="button"
                    onClick={onPause}
                    className="flex-1 inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-semibold rounded-lg bg-amber-600 text-white hover:bg-amber-700 transition-colors min-h-[44px]"
                  >
                    <Pause className="w-4 h-4" />
                    <span>Tạm dừng</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={
                      !parsedDoc ||
                      isParsing ||
                      (completedChunks >= totalChunks && totalChunks > 0)
                    }
                    onClick={onStartOrResume}
                    className="flex-1 inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-semibold rounded-lg bg-[#1D4ED8] text-white hover:bg-[#1E40AF] disabled:bg-slate-200 disabled:text-slate-500 transition-colors min-h-[44px]"
                  >
                    <Play className="w-4 h-4" />
                    <span>
                      {completedChunks > 0 && completedChunks < totalChunks
                        ? `Dịch tiếp (Phần ${completedChunks + 1}/${totalChunks})`
                        : completedChunks >= totalChunks && totalChunks > 0
                          ? 'Đã dịch xong'
                          : 'Bắt đầu dịch truyện'}
                    </span>
                  </button>
                )}

                {parsedDoc && completedChunks > 0 && !isRunning && (
                  <button
                    type="button"
                    onClick={onRestartFromScratch}
                    title="Dịch lại từ đầu"
                    className="inline-flex items-center justify-center px-3 py-2.5 text-xs font-medium rounded-lg border border-slate-300 bg-white text-slate-700 hover:bg-slate-50 transition-colors min-h-[44px] min-w-[44px]"
                    aria-label="Dịch lại từ đầu"
                  >
                    <RotateCcw className="w-4 h-4" />
                  </button>
                )}
              </div>
            </div>
          </>
        )}
      </div>
    </aside>
  );
}
