import type { FileEditHistoryRecord, PdfPageAnnotation } from '../types/editor';
import type {
  ActiveNavSection,
  CompressionSettings,
  PdfQueueItem,
  PdfToolId,
  SessionRetention,
  WorkspaceFolder,
} from '../types/pdf';

const DB_NAME = 'pressfit-local-db';
const DB_VERSION = 1;
const STORE_NAME = 'sessions';
const SESSION_KEY = 'active-workspace';
const META_STORAGE_KEY = 'pressfit-session-meta-v1';
const NAV_STORAGE_KEY = 'pressfit-nav-state-v1';

export interface PersistedEditorDraft {
  fileKey?: string;
  filename: string;
  bytes: Uint8Array;
  sourceKind?: 'pdf' | 'image';
  annotations: PdfPageAnnotation[];
  activePageIndex: number;
  zoom: number;
  gitHistory?: FileEditHistoryRecord | null;
}

export interface SessionMeta {
  retention: SessionRetention;
  savedAt: number;
  expiresAt: number | null;
}

export interface SessionSnapshot {
  retention: SessionRetention;
  savedAt: number;
  expiresAt: number | null;
  settings: CompressionSettings;
  activeSection: ActiveNavSection;
  activeTool: PdfToolId;
  activeId: string | null;
  queue: PdfQueueItem[];
  folders: WorkspaceFolder[];
  editorDraft: PersistedEditorDraft | null;
  openTabs?: PersistedEditorDraft[];
  activeTabFileKey?: string | null;
  fileHistories: Record<string, FileEditHistoryRecord>;
}

interface StoredQueueItem {
  id: string;
  name: string;
  originalBuffer: ArrayBuffer;
  originalSize: number;
  pageCount: number;
  hasNativeText: boolean;
  pageDimensions: PdfQueueItem['pageDimensions'];
  originalPageDataUrls: string[];
  status: PdfQueueItem['status'];
  folderId?: string | null;
  addedAt?: number;
  errorMessage?: string;
  result?: Omit<NonNullable<PdfQueueItem['result']>, 'pdfBytes'> & {
    pdfBuffer: ArrayBuffer;
  };
}

interface StoredEditorDraft {
  fileKey?: string;
  filename: string;
  buffer: ArrayBuffer;
  sourceKind?: 'pdf' | 'image';
  annotations: PdfPageAnnotation[];
  activePageIndex: number;
  zoom: number;
  gitHistory?: FileEditHistoryRecord | null;
}

interface StoredSessionPayload {
  retention: SessionRetention;
  savedAt: number;
  expiresAt: number | null;
  settings: CompressionSettings;
  activeSection: ActiveNavSection;
  activeTool: PdfToolId;
  activeId: string | null;
  queue: StoredQueueItem[];
  folders: WorkspaceFolder[];
  editorDraft: StoredEditorDraft | null;
  openTabs?: StoredEditorDraft[];
  activeTabFileKey?: string | null;
  fileHistories?: Record<string, FileEditHistoryRecord>;
}

export function getRetentionDurationMs(retention: SessionRetention): number | null {
  if (retention === '1d') return 24 * 60 * 60 * 1000;
  if (retention === '1w') return 7 * 24 * 60 * 60 * 1000;
  return null;
}

function toExactArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

function readMeta(): SessionMeta | null {
  try {
    const raw = window.localStorage.getItem(META_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<SessionMeta>;
    if (!parsed || typeof parsed.retention !== 'string') return null;
    if (
      parsed.retention !== 'off' &&
      parsed.retention !== '1d' &&
      parsed.retention !== '1w'
    ) {
      return null;
    }
    return {
      retention: parsed.retention,
      savedAt: typeof parsed.savedAt === 'number' ? parsed.savedAt : Date.now(),
      expiresAt: typeof parsed.expiresAt === 'number' ? parsed.expiresAt : null,
    };
  } catch {
    return null;
  }
}

function writeMeta(meta: SessionMeta | null) {
  try {
    if (!meta) {
      window.localStorage.removeItem(META_STORAGE_KEY);
    } else {
      window.localStorage.setItem(META_STORAGE_KEY, JSON.stringify(meta));
    }
  } catch {
    // Ignore storage quota / privacy mode errors
  }
}

export function saveNavigationState(
  activeSection: ActiveNavSection,
  activeTool: PdfToolId
): void {
  try {
    if (typeof window === 'undefined') return;
    window.localStorage.setItem(
      NAV_STORAGE_KEY,
      JSON.stringify({ activeSection, activeTool })
    );
  } catch {
    // Ignore storage quota / privacy mode errors
  }
}

export function readNavigationState(): {
  activeSection?: ActiveNavSection;
  activeTool?: PdfToolId;
} | null {
  try {
    if (typeof window === 'undefined') return null;
    const raw = window.localStorage.getItem(NAV_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as {
      activeSection?: ActiveNavSection;
      activeTool?: PdfToolId;
    };
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

function openSessionDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof window === 'undefined' || !('indexedDB' in window)) {
      reject(new Error('IndexedDB is unavailable in this browser.'));
      return;
    }
    const req = window.indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('Failed to open local session database.'));
  });
}

async function idbGet<T>(key: string): Promise<T | null> {
  const db = await openSessionDb();
  try {
    return await new Promise<T | null>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.get(key);
      req.onsuccess = () => resolve((req.result as T | undefined) ?? null);
      req.onerror = () => reject(req.error ?? new Error('Failed to read local session.'));
    });
  } finally {
    db.close();
  }
}

async function idbSet<T>(key: string, value: T): Promise<void> {
  const db = await openSessionDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      store.put(value, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('Failed to save local session.'));
    });
  } finally {
    db.close();
  }
}

async function idbClearAll(): Promise<void> {
  if (typeof window === 'undefined' || !('indexedDB' in window)) return;
  try {
    const db = await openSessionDb();
    try {
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        tx.objectStore(STORE_NAME).clear();
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
    } finally {
      db.close();
    }
  } catch {
    // Best effort
  }
}

export async function saveSessionSnapshot(input: {
  retention: SessionRetention;
  settings: CompressionSettings;
  activeSection: ActiveNavSection;
  activeTool: PdfToolId;
  activeId: string | null;
  queue: PdfQueueItem[];
  folders: WorkspaceFolder[];
  editorDraft: PersistedEditorDraft | null;
  openTabs?: PersistedEditorDraft[];
  activeTabFileKey?: string | null;
  fileHistories?: Record<string, FileEditHistoryRecord>;
}): Promise<SessionMeta> {
  const now = Date.now();
  const durationMs = getRetentionDurationMs(input.retention);

  if (durationMs === null) {
    const meta: SessionMeta = { retention: 'off', savedAt: now, expiresAt: null };
    writeMeta(meta);
    await idbClearAll();
    return meta;
  }

  const expiresAt = now + durationMs;
  const storedQueue: StoredQueueItem[] = input.queue.map((item) => ({
    id: item.id,
    name: item.name,
    originalBuffer: toExactArrayBuffer(item.originalBytes),
    originalSize: item.originalSize,
    pageCount: item.pageCount,
    hasNativeText: item.hasNativeText,
    pageDimensions: item.pageDimensions,
    originalPageDataUrls: item.originalPageDataUrls,
    status: item.status === 'compressing' ? 'ready' : item.status,
    folderId: item.folderId ?? null,
    addedAt: item.addedAt ?? now,
    lastModifiedAt: item.lastModifiedAt ?? item.addedAt ?? now,
    lastEditedAt: item.lastEditedAt,
    lastCompressedAt: item.lastCompressedAt,
    lastActionLabel: item.lastActionLabel,
    fileKey: item.fileKey,
    errorMessage: item.errorMessage,
    result: item.result
      ? {
          pdfBuffer: toExactArrayBuffer(item.result.pdfBytes),
          byteLength: item.result.byteLength,
          targetBytes: item.result.targetBytes,
          hitTarget: item.result.hitTarget,
          dpi: item.result.dpi,
          quality: item.result.quality,
          colorMode: item.result.colorMode,
          priority: item.result.priority,
          codec: item.result.codec,
          codecLabel: item.result.codecLabel,
          outputPixels: item.result.outputPixels,
          passes: item.result.passes,
          durationMs: item.result.durationMs,
          compressedPageDataUrls: item.result.compressedPageDataUrls,
          note: item.result.note,
        }
      : undefined,
  }));

  const serializeDraft = (d: PersistedEditorDraft): StoredEditorDraft => ({
    fileKey: d.fileKey,
    filename: d.filename,
    buffer: toExactArrayBuffer(d.bytes),
    sourceKind: d.sourceKind,
    annotations: d.annotations,
    activePageIndex: d.activePageIndex,
    zoom: d.zoom,
    gitHistory: d.gitHistory ?? null,
  });

  const storedDraft: StoredEditorDraft | null = input.editorDraft
    ? serializeDraft(input.editorDraft)
    : null;
  const storedTabs: StoredEditorDraft[] = (input.openTabs ?? []).map(serializeDraft);

  const payload: StoredSessionPayload = {
    retention: input.retention,
    savedAt: now,
    expiresAt,
    settings: input.settings,
    activeSection: input.activeSection,
    activeTool: input.activeTool,
    activeId: input.activeId,
    queue: storedQueue,
    folders: input.folders,
    editorDraft: storedDraft,
    openTabs: storedTabs,
    activeTabFileKey: input.activeTabFileKey ?? null,
    fileHistories: input.fileHistories ?? {},
  };

  await idbSet(SESSION_KEY, payload);
  const meta: SessionMeta = { retention: input.retention, savedAt: now, expiresAt };
  writeMeta(meta);
  return meta;
}

export async function loadSessionSnapshot(): Promise<SessionSnapshot | null> {
  try {
    const meta = readMeta();
    if (meta && meta.retention === 'off') {
      return null;
    }
    if (meta?.expiresAt && Date.now() > meta.expiresAt) {
      await deleteAllLocalBrowserData();
      return null;
    }

    const stored = await idbGet<StoredSessionPayload>(SESSION_KEY);
    if (!stored) return null;

    if (stored.expiresAt && Date.now() > stored.expiresAt) {
      await deleteAllLocalBrowserData();
      return null;
    }

    const queue: PdfQueueItem[] = (stored.queue ?? []).map((item) => ({
      id: item.id,
      name: item.name,
      originalBytes: new Uint8Array(item.originalBuffer),
      originalSize: item.originalSize,
      pageCount: item.pageCount,
      hasNativeText: item.hasNativeText,
      pageDimensions: item.pageDimensions ?? [],
      originalPageDataUrls: item.originalPageDataUrls ?? [],
      status: item.status === 'compressing' ? 'ready' : item.status,
      folderId: item.folderId ?? null,
      addedAt: item.addedAt,
      lastModifiedAt: (item as StoredQueueItem & { lastModifiedAt?: number }).lastModifiedAt ?? item.addedAt,
      lastEditedAt: (item as StoredQueueItem & { lastEditedAt?: number }).lastEditedAt,
      lastCompressedAt: (item as StoredQueueItem & { lastCompressedAt?: number }).lastCompressedAt,
      lastActionLabel: (item as StoredQueueItem & { lastActionLabel?: string }).lastActionLabel,
      fileKey: (item as StoredQueueItem & { fileKey?: string }).fileKey,
      errorMessage: item.errorMessage,
      result: item.result
        ? {
            pdfBytes: new Uint8Array(item.result.pdfBuffer),
            byteLength: item.result.byteLength,
            targetBytes: item.result.targetBytes,
            hitTarget: item.result.hitTarget,
            dpi: item.result.dpi,
            quality: item.result.quality,
            colorMode: item.result.colorMode,
            priority: item.result.priority,
            codec: item.result.codec,
            codecLabel: item.result.codecLabel,
            outputPixels: item.result.outputPixels,
            passes: item.result.passes,
            durationMs: item.result.durationMs,
            compressedPageDataUrls: item.result.compressedPageDataUrls,
            note: item.result.note,
          }
        : undefined,
    }));

    const deserializeDraft = (d: StoredEditorDraft): PersistedEditorDraft => ({
      fileKey: d.fileKey,
      filename: d.filename,
      bytes: new Uint8Array(d.buffer),
      sourceKind: d.sourceKind,
      annotations: d.annotations ?? [],
      activePageIndex: d.activePageIndex ?? 0,
      zoom: d.zoom ?? 100,
      gitHistory: d.gitHistory ?? null,
    });

    const editorDraft: PersistedEditorDraft | null = stored.editorDraft
      ? deserializeDraft(stored.editorDraft)
      : null;

    const openTabs: PersistedEditorDraft[] = (stored.openTabs ?? []).map(deserializeDraft);
    if (openTabs.length === 0 && editorDraft) {
      openTabs.push(editorDraft);
    }

    const navState = readNavigationState();
    return {
      retention: stored.retention,
      savedAt: stored.savedAt,
      expiresAt: stored.expiresAt,
      settings: stored.settings,
      activeSection: navState?.activeSection ?? stored.activeSection,
      activeTool: navState?.activeTool ?? stored.activeTool,
      activeId: stored.activeId,
      queue,
      folders: stored.folders ?? [],
      editorDraft,
      openTabs,
      activeTabFileKey: stored.activeTabFileKey ?? editorDraft?.fileKey ?? null,
      fileHistories: stored.fileHistories ?? {},
    };
  } catch {
    return null;
  }
}

export function getSavedSessionMeta(): SessionMeta | null {
  const meta = readMeta();
  if (meta?.expiresAt && Date.now() > meta.expiresAt) {
    return null;
  }
  return meta;
}

export async function deleteAllLocalBrowserData(): Promise<void> {
  await idbClearAll();
  try {
    if (typeof window !== 'undefined' && 'indexedDB' in window) {
      await new Promise<void>((resolve) => {
        const req = window.indexedDB.deleteDatabase(DB_NAME);
        req.onsuccess = () => resolve();
        req.onerror = () => resolve();
        req.onblocked = () => resolve();
      });
    }
  } catch {
    // Ignore
  }
  try {
    const keysToRemove: string[] = [];
    for (let i = 0; i < window.localStorage.length; i++) {
      const k = window.localStorage.key(i);
      if (k && k.startsWith('pressfit')) keysToRemove.push(k);
    }
    keysToRemove.forEach((k) => window.localStorage.removeItem(k));
  } catch {
    // Ignore
  }
  try {
    const keysToRemove: string[] = [];
    for (let i = 0; i < window.sessionStorage.length; i++) {
      const k = window.sessionStorage.key(i);
      if (k && k.startsWith('pressfit')) keysToRemove.push(k);
    }
    keysToRemove.forEach((k) => window.sessionStorage.removeItem(k));
  } catch {
    // Ignore
  }
}
