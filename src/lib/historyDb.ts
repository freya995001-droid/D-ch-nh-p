import type { HistorySessionRecord } from '../types';

const DB_NAME = 'NovelTranslatorHistoryDB';
const DB_VERSION = 1;
const STORE_NAME = 'sessions';

let dbPromise: Promise<IDBDatabase> | null = null;

function openHistoryDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;

  dbPromise = new Promise((resolve, reject) => {
    if (typeof window === 'undefined' || !window.indexedDB) {
      reject(new Error('Trình duyệt không hỗ trợ IndexedDB.'));
      return;
    }

    const request = window.indexedDB.open(DB_NAME, DB_VERSION);

    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        const store = db.createObjectStore(STORE_NAME, { keyPath: 'id' });
        store.createIndex('updatedAt', 'updatedAt', { unique: false });
      }
    };

    request.onsuccess = () => {
      resolve(request.result);
    };

    request.onerror = () => {
      dbPromise = null;
      reject(request.error || new Error('Không thể mở cơ sở dữ liệu IndexedDB.'));
    };
  });

  return dbPromise;
}

export function createSessionId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `sess_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
}

export async function saveHistorySession(
  record: HistorySessionRecord
): Promise<void> {
  const db = await openHistoryDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    store.put(record);
    tx.oncomplete = () => resolve();
    tx.onerror = () =>
      reject(tx.error || new Error('Lỗi lưu lịch sử dịch vào IndexedDB.'));
    tx.onabort = () =>
      reject(tx.error || new Error('Giao dịch lưu IndexedDB bị hủy.'));
  });
}

export async function getAllHistorySessions(): Promise<HistorySessionRecord[]> {
  try {
    const db = await openHistoryDb();
    return await new Promise<HistorySessionRecord[]>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.getAll();
      req.onsuccess = () => {
        const rows = (req.result as HistorySessionRecord[]) || [];
        rows.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
        resolve(rows);
      };
      req.onerror = () => reject(req.error || new Error('Lỗi đọc lịch sử IndexedDB.'));
    });
  } catch {
    return [];
  }
}

export async function getHistorySessionById(
  id: string
): Promise<HistorySessionRecord | null> {
  try {
    const db = await openHistoryDb();
    return await new Promise<HistorySessionRecord | null>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.get(id);
      req.onsuccess = () =>
        resolve((req.result as HistorySessionRecord | undefined) || null);
      req.onerror = () => reject(req.error || new Error('Lỗi đọc bản ghi IndexedDB.'));
    });
  } catch {
    return null;
  }
}

export async function findHistorySessionByFile(
  fileName: string,
  fileSize: number
): Promise<HistorySessionRecord | null> {
  const all = await getAllHistorySessions();
  return (
    all.find(
      (item) =>
        item.inputMode === 'file' &&
        item.fileName === fileName &&
        item.fileSize === fileSize
    ) || null
  );
}

export async function deleteHistorySession(id: string): Promise<void> {
  const db = await openHistoryDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    store.delete(id);
    tx.oncomplete = () => resolve();
    tx.onerror = () =>
      reject(tx.error || new Error('Lỗi xóa bản ghi khỏi IndexedDB.'));
  });
}

export function buildPasteTitle(rawText: string): string {
  const firstLine = rawText
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((l) => l.trim())
    .find((l) => l.length > 0);
  if (!firstLine) return 'Văn bản dán trực tiếp';
  return firstLine.length > 58 ? `${firstLine.slice(0, 58).trim()}…` : firstLine;
}
