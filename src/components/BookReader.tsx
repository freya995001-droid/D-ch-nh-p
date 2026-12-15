import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  Check,
  CheckCircle2,
  Download,
  FileText,
  Minus,
  Moon,
  Plus,
  Printer,
  Square,
  Sun,
  Upload,
  X,
} from 'lucide-react';
import type {
  AiProviderId,
  CleanHanziReport,
  ExtractedImage,
  ParsedDocument,
  ReaderTheme,
} from '../types';
import { isHeadingParagraph, SINGLE_IMAGE_TAG_REGEX } from '../lib/chunker';

interface BookReaderProps {
  document: ParsedDocument | null;
  translatedText: string;
  viewMode: 'translated' | 'original';
  onViewModeChange: (mode: 'translated' | 'original') => void;
  readerTheme: ReaderTheme;
  onReaderThemeChange: (theme: ReaderTheme) => void;
  fontSize: number;
  onFontSizeChange: (size: number) => void;
  onCopyTranslation: () => Promise<boolean>;
  onCleanHanzi: () => void;
  onStopCleanHanzi: () => void;
  isCleaningHanzi: boolean;
  cleanHanziProgress: {
    current: number;
    total: number;
    detail: string;
  } | null;
  dirtyHanziParagraphCount: number;
  cleanHanziReport: CleanHanziReport | null;
  onDismissCleanHanziReport: () => void;
  activeProvider: AiProviderId;
  activeModelName: string;
  onSwitchToOpenRouter: () => void;
  onExportDocx: () => void;
  onExportPdf: () => void;
  isExportingDocx: boolean;
  onTriggerUpload: () => void;
  onSwitchToPaste?: () => void;
  completedChunks: number;
  totalChunks: number;
  isTranslating: boolean;
}

const THEME_STYLES: Record<
  ReaderTheme,
  {
    outerBg: string;
    pageBg: string;
    pageBorder: string;
    text: string;
    heading: string;
    caption: string;
    divider: string;
    imgBorder: string;
  }
> = {
  light: {
    outerBg: 'bg-[#F3F4F6]',
    pageBg: 'bg-white',
    pageBorder: 'border-slate-200',
    text: 'text-[#1E2025]',
    heading: 'text-[#0F172A]',
    caption: 'text-slate-500',
    divider: 'border-slate-200',
    imgBorder: 'border-slate-200/80',
  },
  sepia: {
    outerBg: 'bg-[#EBE3D2]',
    pageBg: 'bg-[#F7F1E3]',
    pageBorder: 'border-[#DFD3BC]',
    text: 'text-[#2E2418]',
    heading: 'text-[#1F170E]',
    caption: 'text-[#74634C]',
    divider: 'border-[#DFD3BC]',
    imgBorder: 'border-[#D7C8AE]',
  },
  dark: {
    outerBg: 'bg-[#0F1115]',
    pageBg: 'bg-[#171A21]',
    pageBorder: 'border-[#272C36]',
    text: 'text-[#E3E7EE] tracking-[0.01em]',
    heading: 'text-[#F8FAFC] tracking-[0.01em]',
    caption: 'text-[#94A3B8]',
    divider: 'border-[#272C36]',
    imgBorder: 'border-[#2B313D]',
  },
};

export function BookReader({
  document: parsedDoc,
  translatedText,
  viewMode,
  onViewModeChange,
  readerTheme,
  onReaderThemeChange,
  fontSize,
  onFontSizeChange,
  onCopyTranslation,
  onCleanHanzi,
  onStopCleanHanzi,
  isCleaningHanzi,
  cleanHanziProgress,
  dirtyHanziParagraphCount,
  cleanHanziReport,
  onDismissCleanHanziReport,
  activeProvider,
  activeModelName,
  onSwitchToOpenRouter,
  onExportDocx,
  onExportPdf,
  isExportingDocx,
  onTriggerUpload,
  onSwitchToPaste,
  completedChunks,
  totalChunks,
  isTranslating,
}: BookReaderProps) {
  const [justCopied, setJustCopied] = useState(false);
  const theme = THEME_STYLES[readerTheme];

  const handleCopyClick = async () => {
    const ok = await onCopyTranslation();
    if (ok) {
      setJustCopied(true);
      window.setTimeout(() => setJustCopied(false), 2200);
    }
  };

  const activeContent =
    viewMode === 'translated' ? translatedText : parsedDoc?.rawText || '';

  const blocks = useMemo(() => {
    if (!activeContent.trim()) return [];
    return activeContent
      .replace(/\r\n/g, '\n')
      .replace(/(\[\[IMG_\d{3}\]\])/g, '\n\n$1\n\n')
      .split(/\n{2,}/)
      .map((b) => b.trim())
      .filter(Boolean);
  }, [activeContent]);

  const canExport = Boolean(parsedDoc && translatedText.trim().length > 0);
  const images: Record<string, ExtractedImage> = parsedDoc?.images || {};

  return (
    <section className="flex flex-col flex-1 min-w-0 print-root">
      {/* Reader Toolbar (hidden in print) */}
      <div className="no-print sticky top-0 z-10 bg-white border-b border-slate-200 px-4 py-2.5 flex flex-wrap items-center justify-between gap-3">
        {/* Left: View mode toggle */}
        <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg shrink-0">
          <button
            type="button"
            onClick={() => onViewModeChange('translated')}
            className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 min-h-[36px] ${
              viewMode === 'translated'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Bản dịch Tiếng Việt
          </button>
          <button
            type="button"
            onClick={() => onViewModeChange('original')}
            disabled={!parsedDoc}
            className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 min-h-[36px] disabled:opacity-45 ${
              viewMode === 'original'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Văn bản gốc
          </button>
        </div>

        {/* Middle: Reading Theme & Font Size */}
        <div className="flex items-center flex-wrap gap-2.5">
          {/* Theme Switcher */}
          <div
            className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg"
            role="group"
            aria-label="Chế độ màu nền đọc truyện"
          >
            <button
              type="button"
              onClick={() => onReaderThemeChange('light')}
              className={`flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 min-h-[36px] ${
                readerTheme === 'light'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
              title="Chế độ Sáng"
            >
              <Sun className="w-3.5 h-3.5" />
              <span>Sáng</span>
            </button>
            <button
              type="button"
              onClick={() => onReaderThemeChange('sepia')}
              className={`flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 min-h-[36px] ${
                readerTheme === 'sepia'
                  ? 'bg-[#F7F1E3] text-[#2E2418] shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
              title="Chế độ Vàng sách"
            >
              <BookOpen className="w-3.5 h-3.5" />
              <span>Vàng sách</span>
            </button>
            <button
              type="button"
              onClick={() => onReaderThemeChange('dark')}
              className={`flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 min-h-[36px] ${
                readerTheme === 'dark'
                  ? 'bg-[#171A21] text-white shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
              title="Chế độ Ban đêm"
            >
              <Moon className="w-3.5 h-3.5" />
              <span>Ban đêm</span>
            </button>
          </div>

          {/* Font Size Stepper */}
          <div
            className="flex items-center border border-slate-200 rounded-lg bg-white overflow-hidden"
            role="group"
            aria-label="Chỉnh cỡ chữ"
          >
            <button
              type="button"
              onClick={() => onFontSizeChange(Math.max(14, fontSize - 1))}
              disabled={fontSize <= 14}
              className="px-2.5 py-1.5 text-slate-700 hover:bg-slate-50 disabled:opacity-35 transition-colors min-h-[36px] min-w-[36px] flex items-center justify-center"
              aria-label="Giảm cỡ chữ"
            >
              <Minus className="w-3.5 h-3.5" />
            </button>
            <span className="px-2 text-xs font-mono tabular-nums text-slate-700 select-none">
              {fontSize}px
            </span>
            <button
              type="button"
              onClick={() => onFontSizeChange(Math.min(24, fontSize + 1))}
              disabled={fontSize >= 24}
              className="px-2.5 py-1.5 text-slate-700 hover:bg-slate-50 disabled:opacity-35 transition-colors min-h-[36px] min-w-[36px] flex items-center justify-center"
              aria-label="Tăng cỡ chữ"
            >
              <Plus className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {/* Right: Copy, Clean Hanzi, Export Word & PDF Buttons */}
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => void handleCopyClick()}
            disabled={!canExport}
            className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg border transition-colors whitespace-nowrap shrink-0 min-h-[40px] disabled:opacity-45 ${
              justCopied
                ? 'border-emerald-300 bg-emerald-50 text-emerald-800'
                : 'border-slate-300 bg-white text-slate-800 hover:bg-slate-50'
            }`}
          >
            {justCopied ? (
              <>
                <Check className="w-3.5 h-3.5 text-emerald-600" />
                <span>Đã sao chép</span>
              </>
            ) : (
              <span>📋 Copy toàn bộ bản dịch</span>
            )}
          </button>
          {isCleaningHanzi ? (
            <button
              type="button"
              onClick={onStopCleanHanzi}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg border border-amber-400 bg-amber-100 text-amber-950 hover:bg-amber-200 transition-colors whitespace-nowrap shrink-0 min-h-[40px]"
            >
              <Square className="w-3 h-3 fill-current" />
              <span>
                {cleanHanziProgress
                  ? `Dừng dọn (nhóm ${cleanHanziProgress.current}/${cleanHanziProgress.total})`
                  : 'Dừng dọn chữ Hán'}
              </span>
            </button>
          ) : (
            <button
              type="button"
              onClick={onCleanHanzi}
              disabled={!canExport || isTranslating}
              className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg border transition-colors whitespace-nowrap shrink-0 min-h-[40px] disabled:opacity-45 ${
                dirtyHanziParagraphCount > 0
                  ? 'border-amber-300 bg-amber-50 text-amber-900 hover:bg-amber-100'
                  : 'border-slate-300 bg-white text-slate-800 hover:bg-slate-50'
              }`}
              title="Tách từng đoạn còn chữ Hán thành nhóm nhỏ 400–500 ký tự để dịch sạch 100% Tiếng Việt và hiện log chi tiết"
            >
              <span>
                {dirtyHanziParagraphCount > 0
                  ? `🧹 Dọn sạch chữ Hán bị sót (${dirtyHanziParagraphCount} đoạn)`
                  : '🧹 Dọn sạch chữ Hán bị sót'}
              </span>
            </button>
          )}
          <button
            type="button"
            onClick={onExportDocx}
            disabled={!canExport || isExportingDocx || isCleaningHanzi}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg bg-[#1D4ED8] text-white hover:bg-[#1E40AF] disabled:bg-slate-200 disabled:text-slate-500 transition-colors whitespace-nowrap shrink-0 min-h-[40px]"
          >
            <Download className="w-3.5 h-3.5" />
            <span>
              {isExportingDocx ? 'Đang tạo Word...' : 'Tải file Word (.docx)'}
            </span>
          </button>
          <button
            type="button"
            onClick={onExportPdf}
            disabled={!canExport || isCleaningHanzi}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg border border-slate-300 bg-white text-slate-800 hover:bg-slate-50 disabled:opacity-45 transition-colors whitespace-nowrap shrink-0 min-h-[40px]"
          >
            <Printer className="w-3.5 h-3.5" />
            <span>Xuất file PDF (.pdf)</span>
          </button>
        </div>
      </div>

      {/* Main Reading Viewport */}
      <div
        className={`flex-1 overflow-y-auto px-3 sm:px-6 lg:px-10 py-6 sm:py-8 transition-colors duration-200 ${theme.outerBg} print-root`}
      >
        {/* Live Progress Banner during Hanzi Cleanup */}
        {isCleaningHanzi && cleanHanziProgress && (
          <div className="no-print max-w-[760px] mx-auto mb-5 rounded-xl border border-indigo-200 bg-white p-4 shadow-xs space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0">
                <p className="text-xs sm:text-sm font-semibold text-indigo-950">
                  🧹 {cleanHanziProgress.detail}
                </p>
                <p className="text-[11px] text-slate-500 mt-0.5 font-mono truncate">
                  Đang dùng: {activeProvider} · {activeModelName} (temperature: 0.2)
                </p>
              </div>
              <span className="text-xs font-mono tabular-nums font-semibold text-indigo-700 shrink-0">
                Nhóm {cleanHanziProgress.current}/{cleanHanziProgress.total}
              </span>
            </div>
            <div className="h-2 w-full bg-indigo-100 rounded-full overflow-hidden">
              <div
                className="h-full bg-[#1D4ED8] transition-all duration-300"
                style={{
                  width: `${
                    cleanHanziProgress.total > 0
                      ? Math.round(
                          (cleanHanziProgress.current /
                            cleanHanziProgress.total) *
                            100
                        )
                      : 0
                  }%`,
                }}
              />
            </div>
            <p className="text-[11px] text-slate-500">
              Bản dịch trên màn hình và Lịch sử IndexedDB được cập nhật trực tiếp ngay sau mỗi nhóm hoàn thành.
            </p>
          </div>
        )}

        {/* Detailed On-Screen Cleanup Report / Failure Log (never silently skips errors or blocks) */}
        {!isCleaningHanzi && cleanHanziReport && (
          <div
            className={`no-print max-w-[760px] mx-auto mb-5 rounded-xl border p-4 shadow-xs space-y-3 ${
              cleanHanziReport.failures.length > 0 ||
              cleanHanziReport.remainingDirtyParagraphs > 0
                ? 'border-red-200 bg-red-50/95 text-red-950'
                : 'border-emerald-200 bg-emerald-50/95 text-emerald-950'
            }`}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-2.5 min-w-0">
                {cleanHanziReport.failures.length > 0 ||
                cleanHanziReport.remainingDirtyParagraphs > 0 ? (
                  <AlertTriangle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                ) : (
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                )}
                <div className="min-w-0 space-y-1">
                  <p className="text-xs sm:text-sm font-semibold leading-snug">
                    {cleanHanziReport.remainingDirtyParagraphs === 0 &&
                    cleanHanziReport.failures.length === 0
                      ? `Đã dọn sạch 100% chữ Hán cho ${cleanHanziReport.cleanedParagraphs}/${cleanHanziReport.totalDirtyParagraphs} đoạn (${cleanHanziReport.processedGroups}/${cleanHanziReport.totalGroups} nhóm)!`
                      : cleanHanziReport.stoppedByUser
                        ? `Đã dừng dọn tại nhóm ${cleanHanziReport.processedGroups}/${cleanHanziReport.totalGroups}: sạch ${cleanHanziReport.cleanedParagraphs} đoạn, còn ${cleanHanziReport.remainingDirtyParagraphs} đoạn chứa chữ Hán.`
                        : `Hoàn tất quét ${cleanHanziReport.processedGroups}/${cleanHanziReport.totalGroups} nhóm — sạch ${cleanHanziReport.cleanedParagraphs}/${cleanHanziReport.totalDirtyParagraphs} đoạn, còn ${cleanHanziReport.remainingDirtyParagraphs} đoạn chưa sạch (${cleanHanziReport.failures.length} lỗi/bị chặn).`}
                  </p>
                  <p className="text-[11px] font-mono opacity-80">
                    Model đã dùng: {cleanHanziReport.provider} · {cleanHanziReport.model}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={onDismissCleanHanziReport}
                aria-label="Đóng báo cáo dọn chữ Hán"
                className="p-1 rounded-md hover:bg-black/5 shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {cleanHanziReport.failures.length > 0 && (
              <div className="space-y-2">
                <p className="text-xs font-semibold text-red-900">
                  Chi tiết các nhóm bị lỗi / bộ lọc chặn / còn sót chữ Hán:
                </p>
                <div className="max-h-56 overflow-y-auto space-y-2 pr-1">
                  {cleanHanziReport.failures.map((item, idx) => (
                    <div
                      key={`${item.groupIndex}-${idx}`}
                      className="rounded-lg border border-red-200 bg-white/90 p-2.5 text-xs space-y-1"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-semibold text-red-900">
                          Nhóm {item.groupIndex}/{item.totalGroups} ({item.paragraphCount} đoạn)
                          {item.finishReason
                            ? ` · finishReason: ${item.finishReason}`
                            : item.statusCode
                              ? ` · HTTP ${item.statusCode}`
                              : ''}
                        </span>
                        <span className="text-[11px] font-medium text-red-700">
                          {item.reasonType === 'safety_block'
                            ? 'Bị bộ lọc nội dung chặn'
                            : item.reasonType === 'rate_limit'
                              ? 'Giới hạn tốc độ (429)'
                              : item.reasonType === 'empty'
                                ? 'API trả về rỗng'
                                : item.reasonType === 'still_hanzi'
                                  ? 'Kết quả vẫn còn chữ Hán'
                                  : 'Lỗi API'}
                        </span>
                      </div>
                      <p className="text-red-800 leading-relaxed">
                        {item.summary}
                      </p>
                      <p className="text-[11px] font-mono text-slate-700 bg-slate-50 border border-slate-200 rounded px-2 py-1 break-words whitespace-pre-wrap">
                        {item.rawError}
                      </p>
                      {item.sampleSnippet && (
                        <p className="text-[11px] text-slate-500 truncate">
                          Đoạn gặp lỗi: “{item.sampleSnippet}”
                        </p>
                      )}
                    </div>
                  ))}
                </div>

                {/* Quick recovery hint & 1-click switch to OpenRouter */}
                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <p className="text-[11px] text-red-900 leading-relaxed flex-1 min-w-[220px]">
                    Mẹo: Nếu Gemini chặn cảnh nhạy cảm (SAFETY / PROHIBITED_CONTENT) hoặc hết hạn mức, hãy đổi sang OpenRouter (VD: deepseek/deepseek-chat) rồi bấm “🧹 Dọn sạch chữ Hán bị sót” — hệ thống sẽ chỉ dịch bù đúng {cleanHanziReport.remainingDirtyParagraphs} đoạn còn lại.
                  </p>
                  {activeProvider !== 'openrouter' && (
                    <button
                      type="button"
                      onClick={onSwitchToOpenRouter}
                      className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg bg-[#1D4ED8] text-white hover:bg-[#1E40AF] transition-colors whitespace-nowrap shrink-0 min-h-[38px]"
                    >
                      <span>🔄 Đổi sang OpenRouter để dịch bù</span>
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>
        )}
        {!parsedDoc ? (
          /* Empty State: Editorial Welcome Page */
          <div className="no-print max-w-[680px] mx-auto bg-white border border-slate-200 rounded-xl p-8 sm:p-12 my-4">
            <p className="text-xs font-semibold text-[#1D4ED8] mb-2">
              Khung đọc &amp; xuất bản truyện chữ
            </p>
            <h2 className="text-2xl sm:text-3xl font-bold text-slate-900 tracking-tight leading-snug mb-4 [text-wrap:balance]">
              Dịch tiểu thuyết, light novel và tiên hiệp chuẩn sách in
            </h2>
            <p className="text-sm sm:text-[15px] text-slate-600 leading-relaxed mb-8">
              Tải lên file Word (.docx) hoặc PDF (.pdf) Tiếng Anh / Tiếng Trung.
              Ứng dụng tự động tách văn bản cùng toàn bộ hình minh họa theo đúng
              thứ tự đọc, dịch liền mạch theo ngữ cảnh và xuất ra bản sách đẹp
              không bao giờ mất ảnh hay đè chữ.
            </p>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-6 py-6 border-y border-slate-200 mb-8">
              <div>
                <p className="text-xs font-mono tabular-nums text-slate-400 mb-1.5">
                  01
                </p>
                <h3 className="text-sm font-semibold text-slate-900 mb-1">
                  Giữ nguyên 100% ảnh
                </h3>
                <p className="text-xs text-slate-600 leading-relaxed">
                  Lọc bỏ icon dưới 60px, chuyển ảnh minh họa sang PNG và tự khôi
                  phục thẻ ảnh nếu AI bỏ sót.
                </p>
              </div>
              <div>
                <p className="text-xs font-mono tabular-nums text-slate-400 mb-1.5">
                  02
                </p>
                <h3 className="text-sm font-semibold text-slate-900 mb-1">
                  Dịch mượt &amp; lưu tự động
                </h3>
                <p className="text-xs text-slate-600 leading-relaxed">
                  Truyền ngữ cảnh 2 đoạn trước để thống nhất xưng hô, tự lưu sau
                  mỗi phần cho điện thoại Android.
                </p>
              </div>
              <div>
                <p className="text-xs font-mono tabular-nums text-slate-400 mb-1.5">
                  03
                </p>
                <h3 className="text-sm font-semibold text-slate-900 mb-1">
                  Xuất Word &amp; PDF chuẩn A4
                </h3>
                <p className="text-xs text-slate-600 leading-relaxed">
                  Times New Roman, căn đều, thụt đầu dòng, ảnh căn giữa tự co
                  tỷ lệ không cắt đôi sang trang.
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={onTriggerUpload}
                className="inline-flex items-center gap-2 px-5 py-3 text-sm font-semibold rounded-lg bg-[#1D4ED8] text-white hover:bg-[#1E40AF] transition-colors min-h-[44px]"
              >
                <Upload className="w-4 h-4" />
                <span>Chọn file truyện (.docx hoặc .pdf)</span>
              </button>
              {onSwitchToPaste && (
                <button
                  type="button"
                  onClick={onSwitchToPaste}
                  className="inline-flex items-center gap-2 px-5 py-3 text-sm font-semibold rounded-lg border border-slate-300 bg-white text-slate-800 hover:bg-slate-50 transition-colors min-h-[44px]"
                >
                  <span>📝 Dán văn bản dịch nhanh</span>
                </button>
              )}
            </div>
          </div>
        ) : blocks.length === 0 ? (
          /* Document loaded, not yet translated */
          <div
            className={`no-print max-w-[740px] mx-auto border rounded-xl p-8 sm:p-12 text-center transition-colors ${theme.pageBg} ${theme.pageBorder}`}
          >
            <div className="w-11 h-11 rounded-lg bg-slate-100 text-slate-700 mx-auto flex items-center justify-center mb-4">
              <FileText className="w-5 h-5" />
            </div>
            <h3 className={`text-lg font-semibold mb-2 ${theme.heading}`}>
              Đã sẵn sàng dịch “{parsedDoc.fileName}”
            </h3>
            <p className={`text-sm max-w-md mx-auto leading-relaxed mb-5 ${theme.caption}`}>
              Bản dịch Tiếng Việt kèm hình ảnh minh họa sẽ hiển thị trực tiếp
              tại đây ngay khi từng phần hoàn thành. Bạn cũng có thể chuyển sang
              tab “Văn bản gốc” để kiểm tra nội dung và ảnh đã tách.
            </p>
            <div
              className={`inline-flex items-center gap-2 text-xs font-mono tabular-nums ${theme.caption}`}
            >
              <span>{parsedDoc.paragraphCount.toLocaleString('vi-VN')} đoạn văn</span>
              <span aria-hidden="true">·</span>
              <span>{parsedDoc.imageOrder.length} ảnh minh họa</span>
              <span aria-hidden="true">·</span>
              <span>{totalChunks} phần dịch</span>
            </div>
          </div>
        ) : (
          /* Rendered Book Page */
          <article
            className={`printable-book book-prose max-w-[760px] mx-auto border rounded-xl px-5 sm:px-10 md:px-14 py-8 sm:py-12 transition-colors duration-200 ${theme.pageBg} ${theme.pageBorder} ${theme.text}`}
            style={{ fontSize: `${fontSize}px`, lineHeight: 1.82 }}
          >
            {/* Quiet Document Header inside page (hidden in print unless user wants clean body) */}
            <header
              className={`no-print pb-5 mb-7 border-b flex flex-wrap items-baseline justify-between gap-2 ${theme.divider}`}
            >
              <h1 className={`text-base font-sans font-semibold truncate ${theme.heading}`}>
                {parsedDoc.fileName.replace(/\.(docx|pdf)$/i, '')}
              </h1>
              <div
                className={`text-xs font-sans tabular-nums flex items-center gap-2 ${theme.caption}`}
              >
                <span>
                  {viewMode === 'translated'
                    ? `Đã dịch ${completedChunks}/${totalChunks} phần`
                    : 'Đang xem bản gốc'}
                </span>
                <span aria-hidden="true">·</span>
                <span>{parsedDoc.imageOrder.length} ảnh minh họa</span>
              </div>
            </header>

            <div className="space-y-4">
              {blocks.map((block, index) => {
                if (SINGLE_IMAGE_TAG_REGEX.test(block)) {
                  const img = images[block];
                  if (!img) {
                    return (
                      <div
                        key={`${block}-${index}`}
                        className={`book-figure my-6 py-4 px-4 rounded-lg border text-center text-xs font-sans ${theme.pageBorder} ${theme.caption}`}
                      >
                        Không tìm thấy dữ liệu cho {block}
                      </div>
                    );
                  }
                  return (
                    <figure
                      key={`${block}-${index}`}
                      className="book-figure my-7 text-center"
                    >
                      <img
                        src={img.dataUrl}
                        alt={`Ảnh minh họa ${img.id}`}
                        width={img.width}
                        height={img.height}
                        referrerPolicy="no-referrer"
                        loading="lazy"
                        className={`mx-auto max-w-full max-h-[75vh] w-auto h-auto object-contain rounded-md border ${theme.imgBorder}`}
                      />
                      <figcaption
                        className={`mt-2 text-xs font-sans tabular-nums ${theme.caption}`}
                      >
                        Minh họa {img.id.replace('IMG_', '#')} · {img.width}×{img.height}px
                      </figcaption>
                    </figure>
                  );
                }

                if (isHeadingParagraph(block)) {
                  return (
                    <h2
                      key={`h-${index}`}
                      className={`book-heading text-center font-bold pt-4 pb-2 ${theme.heading}`}
                      style={{ fontSize: `${Math.round(fontSize * 1.24)}px` }}
                    >
                      {block}
                    </h2>
                  );
                }

                return (
                  <p key={`p-${index}`} className="book-paragraph">
                    {block}
                  </p>
                );
              })}
            </div>

            {isTranslating && viewMode === 'translated' && (
              <div
                className={`no-print mt-8 pt-5 border-t text-center text-xs font-sans ${theme.divider} ${theme.caption}`}
              >
                Đang tiếp tục dịch phần {Math.min(completedChunks + 1, totalChunks)}/{totalChunks}...
              </div>
            )}
          </article>
        )}
      </div>
    </section>
  );
}
