import { useState } from 'react';
import { BookOpen, Play, Trash2 } from 'lucide-react';
import { GENRE_OPTIONS, type HistorySessionRecord } from '../types';

interface HistoryTabPanelProps {
  sessions: HistorySessionRecord[];
  activeSessionId: string | null;
  isRunning: boolean;
  onContinueSession: (session: HistorySessionRecord) => void;
  onReadSession: (session: HistorySessionRecord) => void;
  onDeleteSession: (id: string) => Promise<void>;
}

function formatDateTime(ts: number): string {
  try {
    return new Intl.DateTimeFormat('vi-VN', {
      hour: '2-digit',
      minute: '2-digit',
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
    }).format(new Date(ts));
  } catch {
    return '';
  }
}

export function HistoryTabPanel({
  sessions,
  activeSessionId,
  isRunning,
  onContinueSession,
  onReadSession,
  onDeleteSession,
}: HistoryTabPanelProps) {
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const handleConfirmDelete = async (id: string) => {
    setDeletingId(id);
    try {
      await onDeleteSession(id);
    } finally {
      setDeletingId(null);
      setConfirmDeleteId(null);
    }
  };

  if (sessions.length === 0) {
    return (
      <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50/70 p-6 text-center space-y-2">
        <p className="text-sm font-semibold text-slate-800">
          Chưa có lịch sử dịch nào được lưu
        </p>
        <p className="text-xs text-slate-500 leading-relaxed">
          Ngay khi bạn bấm bắt đầu dịch (cả file Word/PDF lẫn văn bản dán trực tiếp), hệ thống sẽ tự động lưu toàn bộ nội dung gốc, hình minh họa và bản dịch vào IndexedDB sau từng phần. Tắt máy hay tải lại trang đều không mất bài.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <p className="text-xs text-slate-500 leading-relaxed">
        Lưu trữ toàn bộ văn bản gốc, ảnh minh họa và bản dịch trong IndexedDB. Bấm “Dịch tiếp” để chạy nối tiếp mà không cần tải lại file gốc.
      </p>

      <ul className="space-y-3">
        {sessions.map((item) => {
          const isCompleted =
            item.totalCount > 0 && item.completedCount >= item.totalCount;
          const pct =
            item.totalCount > 0
              ? Math.min(100, Math.round((item.completedCount / item.totalCount) * 100))
              : 0;
          const imgCount = item.imageOrder?.length || 0;
          const isCurrent = activeSessionId === item.id;
          const genreLabel =
            GENRE_OPTIONS.find((g) => g.id === item.genre)?.label || item.genre;
          const sourceLabel =
            item.fileType === 'pdf'
              ? 'PDF'
              : item.fileType === 'docx'
                ? 'Word'
                : 'Dán nhanh';

          return (
            <li
              key={item.id}
              className={`rounded-xl border p-3.5 transition-colors space-y-2.5 ${
                isCurrent
                  ? 'border-[#1D4ED8]/50 bg-blue-50/35'
                  : 'border-slate-200 bg-white'
              }`}
            >
              {/* Title & metadata */}
              <div className="min-w-0">
                <p
                  className="text-sm font-semibold text-slate-900 truncate"
                  title={item.title}
                >
                  {item.title}
                </p>
                <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-slate-500 tabular-nums">
                  <span>{formatDateTime(item.updatedAt)}</span>
                  <span aria-hidden="true">·</span>
                  <span>{sourceLabel}</span>
                  <span aria-hidden="true">·</span>
                  <span>{item.sourceLang === 'zh' ? 'Tiếng Trung' : 'Tiếng Anh'}</span>
                  <span aria-hidden="true">·</span>
                  <span className="truncate max-w-[140px]">{genreLabel}</span>
                </div>
              </div>

              {/* Status line + Progress bar */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span
                    className={`font-medium tabular-nums ${
                      isCompleted ? 'text-emerald-700' : 'text-amber-700'
                    }`}
                  >
                    {isCompleted
                      ? `✅ Hoàn thành ${item.completedCount}/${item.totalCount} phần${
                          imgCount > 0 ? ` • ${imgCount} ảnh` : ''
                        }`
                      : `⏳ Đang dở: ${item.completedCount}/${item.totalCount} phần${
                          imgCount > 0 ? ` • ${imgCount} ảnh` : ''
                        }`}
                  </span>
                  <span className="font-mono tabular-nums text-[11px] text-slate-500 shrink-0">
                    {pct}%
                  </span>
                </div>
                <div className="h-1.5 w-full bg-slate-100 rounded-full overflow-hidden">
                  <div
                    className={`h-full transition-all ${
                      isCompleted ? 'bg-emerald-600' : 'bg-[#1D4ED8]'
                    }`}
                    style={{ width: `${pct}%` }}
                  />
                </div>
              </div>

              {/* Action buttons or Inline Delete Confirmation */}
              {confirmDeleteId === item.id ? (
                <div className="pt-1 flex items-center justify-between gap-2 rounded-lg bg-red-50 border border-red-200 px-3 py-2">
                  <span className="text-xs font-medium text-red-900">
                    Xóa truyện này khỏi lịch sử?
                  </span>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      disabled={deletingId === item.id}
                      onClick={() => void handleConfirmDelete(item.id)}
                      className="px-2.5 py-1.5 text-xs font-semibold rounded-md bg-red-600 text-white hover:bg-red-700 disabled:opacity-50 min-h-[34px]"
                    >
                      {deletingId === item.id ? 'Đang xóa...' : 'Xóa ngay'}
                    </button>
                    <button
                      type="button"
                      disabled={deletingId === item.id}
                      onClick={() => setConfirmDeleteId(null)}
                      className="px-2.5 py-1.5 text-xs font-medium rounded-md border border-slate-300 bg-white text-slate-700 hover:bg-slate-50 min-h-[34px]"
                    >
                      Hủy
                    </button>
                  </div>
                </div>
              ) : (
                <div className="pt-1 flex flex-wrap items-center gap-2">
                  {!isCompleted && (
                    <button
                      type="button"
                      disabled={isRunning}
                      onClick={() => onContinueSession(item)}
                      className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg bg-[#1D4ED8] text-white hover:bg-[#1E40AF] disabled:opacity-50 transition-colors whitespace-nowrap min-h-[40px]"
                    >
                      <Play className="w-3.5 h-3.5" />
                      <span>▶️ Dịch tiếp</span>
                    </button>
                  )}

                  <button
                    type="button"
                    disabled={item.completedCount === 0}
                    onClick={() => onReadSession(item)}
                    className={`${
                      isCompleted ? 'flex-1' : ''
                    } inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg border border-slate-300 bg-white text-slate-800 hover:bg-slate-50 disabled:opacity-45 transition-colors whitespace-nowrap min-h-[40px]`}
                  >
                    <BookOpen className="w-3.5 h-3.5" />
                    <span>📖 Đọc &amp; Tải về</span>
                  </button>

                  <button
                    type="button"
                    disabled={isRunning && isCurrent}
                    onClick={() => setConfirmDeleteId(item.id)}
                    className="inline-flex items-center justify-center gap-1 px-2.5 py-2 text-xs font-medium rounded-lg border border-slate-200 bg-white text-slate-600 hover:text-red-700 hover:border-red-200 hover:bg-red-50 disabled:opacity-40 transition-colors whitespace-nowrap min-h-[40px]"
                    aria-label={`Xóa ${item.title}`}
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>🗑️ Xóa</span>
                  </button>
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
