import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Clock,
  Combine,
  Download,
  Eye,
  FilePenLine,
  Files,
  FileUp,
  Folder,
  FolderOpen,
  FolderPlus,
  HardDrive,
  Loader2,
  Pencil,
  RotateCcw,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import type { FileEditHistoryRecord } from '../types/editor';
import type {
  PdfQueueItem,
  PdfToolId,
  QueueItemStatus,
  SessionRetention,
  WorkspaceFolder,
} from '../types/pdf';
import { clampProgressPercent, computeBatchProgress } from '../utils/compressionProgress';
import { calculateReductionPercent, formatBytes } from '../utils/formatters';
import type { SessionMeta } from '../utils/sessionStorage';

interface BatchQueueViewProps {
  items: PdfQueueItem[];
  folders: WorkspaceFolder[];
  fileHistories?: Record<string, FileEditHistoryRecord>;
  activeId: string | null;
  targetLabel: string;
  canCompressAll: boolean;
  isCompressingAny: boolean;
  sessionRetention: SessionRetention;
  sessionMeta: SessionMeta | null;
  isSavingSession: boolean;
  onChangeSessionRetention: (retention: SessionRetention) => void;
  onSaveSessionNow: () => void;
  onDeleteAllLocalData: () => Promise<void> | void;
  onCreateFolder: (name: string) => string;
  onRenameFolder: (folderId: string, name: string) => void;
  onDeleteFolder: (folderId: string) => void;
  onMoveItemsToFolder: (itemIds: string[], folderId: string | null) => void;
  onRenameItem: (itemId: string, name: string) => void;
  onInspectItem: (id: string) => void;
  onOpenInEditor: (item: PdfQueueItem) => void;
  onOpenTool: (tool: PdfToolId) => void;
  onCompressAll: () => void;
  onCompressSelected: (itemIds: string[]) => void;
  onRestoreOriginal: (id: string) => void;
  onRestoreOriginalItems: (itemIds: string[]) => void;
  onDownloadItem: (item: PdfQueueItem) => void;
  onDownloadOriginalItem: (item: PdfQueueItem) => void;
  onDownloadAll: () => void;
  onRemoveItem: (id: string) => void;
  onRemoveItems: (itemIds: string[]) => void;
  onClearAll: () => void;
  onSingleUploadClick: (targetFolderId?: string | null) => void;
  onBulkUploadClick: (targetFolderId?: string | null) => void;
  onFilesSelected: (
    files: FileList | File[],
    options?: { stayOnCurrentSection?: boolean; targetFolderId?: string | null }
  ) => void;
}

type StatusFilter = 'all' | QueueItemStatus;
type FolderFilter = 'all' | 'unfiled' | string;
type SortOption = 'last-updated' | 'newest' | 'last-edited' | 'name' | 'size' | 'pages';

function formatExpiryLabel(expiresAt: number | null): string {
  if (!expiresAt) return 'Session active';
  const remainingMs = expiresAt - Date.now();
  if (remainingMs <= 0) return 'Expired';
  const hours = remainingMs / (60 * 60 * 1000);
  if (hours >= 24) {
    const days = Math.ceil(hours / 24);
    return `Kept for ${days} ${days === 1 ? 'day' : 'days'}`;
  }
  if (hours >= 1) {
    const roundedH = Math.ceil(hours);
    return `Kept for ${roundedH}h`;
  }
  return 'Expires in <1h';
}

function formatSavedTime(savedAt: number): string {
  try {
    return new Date(savedAt).toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return 'just now';
  }
}

function formatTimestamp(ts?: number): { short: string; full: string } | null {
  if (!ts) return null;
  try {
    const date = new Date(ts);
    const now = new Date();
    const sameDay =
      date.getFullYear() === now.getFullYear() &&
      date.getMonth() === now.getMonth() &&
      date.getDate() === now.getDate();
    const timeStr = date.toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
    });
    const short = sameDay
      ? timeStr
      : `${date.toLocaleDateString([], { month: 'short', day: 'numeric' })}, ${timeStr}`;
    return {
      short,
      full: date.toLocaleString(),
    };
  } catch {
    return null;
  }
}

interface DroppedEntryFile {
  file: File;
  folderName: string | null;
}

async function readAllDirectoryEntries(
  reader: FileSystemDirectoryReader
): Promise<FileSystemEntry[]> {
  const entries: FileSystemEntry[] = [];
  while (true) {
    const batch = await new Promise<FileSystemEntry[]>((resolve, reject) => {
      reader.readEntries(resolve, reject);
    });
    if (batch.length === 0) break;
    entries.push(...batch);
  }
  return entries;
}

async function collectDroppedEntryFiles(
  entry: FileSystemEntry,
  topFolderName: string | null
): Promise<DroppedEntryFile[]> {
  if (entry.isFile) {
    const file = await new Promise<File>((resolve, reject) => {
      (entry as FileSystemFileEntry).file(resolve, reject);
    });
    return [{ file, folderName: topFolderName }];
  }
  if (entry.isDirectory) {
    const dir = entry as FileSystemDirectoryEntry;
    const folder = topFolderName ?? dir.name;
    const reader = dir.createReader();
    const children = await readAllDirectoryEntries(reader);
    const out: DroppedEntryFile[] = [];
    for (const child of children) {
      const nested = await collectDroppedEntryFiles(child, folder);
      out.push(...nested);
    }
    return out;
  }
  return [];
}

export function BatchQueueView({
  items,
  folders,
  fileHistories,
  activeId,
  targetLabel,
  canCompressAll,
  isCompressingAny,
  sessionRetention,
  sessionMeta,
  isSavingSession,
  onChangeSessionRetention,
  onSaveSessionNow,
  onDeleteAllLocalData,
  onCreateFolder,
  onRenameFolder,
  onDeleteFolder,
  onMoveItemsToFolder,
  onRenameItem,
  onInspectItem,
  onOpenInEditor,
  onOpenTool,
  onCompressAll,
  onCompressSelected,
  onRestoreOriginal,
  onRestoreOriginalItems,
  onDownloadItem,
  onDownloadOriginalItem,
  onDownloadAll,
  onRemoveItem,
  onRemoveItems,
  onClearAll,
  onSingleUploadClick,
  onBulkUploadClick,
  onFilesSelected,
}: BatchQueueViewProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [folderFilter, setFolderFilter] = useState<FolderFilter>('all');
  const [sortBy, setSortBy] = useState<SortOption>('last-updated');
  const [isDragOver, setIsDragOver] = useState(false);

  // Multi-select state for bulk folder move / compress / restore / delete
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [bulkMoveTarget, setBulkMoveTarget] = useState<string>('');

  // Folder create / rename / delete confirmation UI state
  const [isCreatingFolder, setIsCreatingFolder] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');
  const [editingFolderId, setEditingFolderId] = useState<string | null>(null);
  const [editingFolderName, setEditingFolderName] = useState('');

  // Inline file rename UI state
  const [editingFileId, setEditingFileId] = useState<string | null>(null);
  const [editingFileName, setEditingFileName] = useState('');

  // Inline confirmation for destructive local wipe (never window.confirm)
  const [confirmWipeOpen, setConfirmWipeOpen] = useState(false);
  const [isWiping, setIsWiping] = useState(false);
  const [justSavedSession, setJustSavedSession] = useState(false);

  const newFolderInputRef = useRef<HTMLInputElement | null>(null);

  const openCreateFolderForm = () => {
    setIsCreatingFolder(true);
    setNewFolderName('');
    window.setTimeout(() => newFolderInputRef.current?.focus(), 20);
  };

  const activeFolderTargetId =
    folderFilter !== 'all' && folderFilter !== 'unfiled' ? folderFilter : null;

  // Keep folderFilter valid if active folder was deleted
  useEffect(() => {
    if (
      folderFilter !== 'all' &&
      folderFilter !== 'unfiled' &&
      !folders.some((f) => f.id === folderFilter)
    ) {
      setFolderFilter('all');
    }
  }, [folderFilter, folders]);

  // Prune stale selected IDs when items change
  useEffect(() => {
    const validIds = new Set(items.map((i) => i.id));
    setSelectedIds((prev) => {
      const filtered = prev.filter((id) => validIds.has(id));
      return filtered.length === prev.length ? prev : filtered;
    });
  }, [items]);

  const folderNameMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const f of folders) map.set(f.id, f.name);
    return map;
  }, [folders]);

  const folderCounts = useMemo(() => {
    const counts = new Map<string, number>();
    let unfiled = 0;
    for (const item of items) {
      if (!item.folderId || !folderNameMap.has(item.folderId)) {
        unfiled += 1;
      } else {
        counts.set(item.folderId, (counts.get(item.folderId) ?? 0) + 1);
      }
    }
    return { counts, unfiled };
  }, [folderNameMap, items]);

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = items.filter((item) => {
      const matchesQuery = q.length === 0 || item.name.toLowerCase().includes(q);
      const matchesStatus = statusFilter === 'all' || item.status === statusFilter;
      const itemFolder =
        item.folderId && folderNameMap.has(item.folderId) ? item.folderId : null;
      const matchesFolder =
        folderFilter === 'all'
          ? true
          : folderFilter === 'unfiled'
          ? itemFolder === null
          : itemFolder === folderFilter;
      return matchesQuery && matchesStatus && matchesFolder;
    });

    const getLiveEditedAt = (it: PdfQueueItem): number => {
      const histUpdated = it.fileKey ? fileHistories?.[it.fileKey]?.updatedAt ?? 0 : 0;
      const histCommits = it.fileKey ? fileHistories?.[it.fileKey]?.commits.length ?? 0 : 0;
      const effectiveHistTs = histCommits > 1 ? histUpdated : 0;
      return Math.max(it.lastEditedAt ?? 0, effectiveHistTs);
    };

    const sorted = [...list];
    if (sortBy === 'name') {
      sorted.sort((a, b) => a.name.localeCompare(b.name));
    } else if (sortBy === 'size') {
      sorted.sort((a, b) => b.originalSize - a.originalSize);
    } else if (sortBy === 'pages') {
      sorted.sort((a, b) => b.pageCount - a.pageCount);
    } else if (sortBy === 'last-edited') {
      sorted.sort(
        (a, b) =>
          (getLiveEditedAt(b) || b.lastModifiedAt || b.addedAt || 0) -
          (getLiveEditedAt(a) || a.lastModifiedAt || a.addedAt || 0)
      );
    } else if (sortBy === 'newest') {
      sorted.sort((a, b) => (b.addedAt ?? 0) - (a.addedAt ?? 0));
    } else {
      sorted.sort(
        (a, b) =>
          Math.max(b.lastModifiedAt ?? 0, b.addedAt ?? 0, getLiveEditedAt(b)) -
          Math.max(a.lastModifiedAt ?? 0, a.addedAt ?? 0, getLiveEditedAt(a))
      );
    }
    return sorted;
  }, [fileHistories, folderFilter, folderNameMap, items, searchQuery, sortBy, statusFilter]);

  const anySelectedRestorable = useMemo(
    () =>
      selectedIds.some((id) => {
        const match = items.find((i) => i.id === id);
        return Boolean(match && (match.result || match.status === 'error'));
      }),
    [items, selectedIds]
  );

  const batchProgress = useMemo(() => computeBatchProgress(items), [items]);
  const completedCount = batchProgress.completedCount;
  const totalOriginal = items.reduce((acc, i) => acc + i.originalSize, 0);
  const totalOutput = items.reduce((acc, i) => acc + (i.result?.byteLength ?? 0), 0);

  const visibleIds = useMemo(() => filteredItems.map((i) => i.id), [filteredItems]);
  const allVisibleSelected =
    visibleIds.length > 0 && visibleIds.every((id) => selectedIds.includes(id));

  const toggleSelectAllVisible = () => {
    if (allVisibleSelected) {
      const visibleSet = new Set(visibleIds);
      setSelectedIds((prev) => prev.filter((id) => !visibleSet.has(id)));
    } else {
      setSelectedIds((prev) => Array.from(new Set([...prev, ...visibleIds])));
    }
  };

  const toggleSelectOne = (id: string) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((existing) => existing !== id) : [...prev, id]
    );
  };

  const handleSubmitNewFolder = () => {
    const trimmed = newFolderName.trim();
    if (!trimmed) return;
    const createdId = onCreateFolder(trimmed);
    setNewFolderName('');
    setIsCreatingFolder(false);
    setFolderFilter(createdId);
  };

  const handleCommitRenameFolder = () => {
    if (!editingFolderId) return;
    const trimmed = editingFolderName.trim();
    if (trimmed) {
      onRenameFolder(editingFolderId, trimmed);
    }
    setEditingFolderId(null);
    setEditingFolderName('');
  };

  const handleCommitRenameFile = () => {
    if (!editingFileId) return;
    const trimmed = editingFileName.trim();
    if (trimmed) {
      const normalized = trimmed.toLowerCase().endsWith('.pdf')
        ? trimmed
        : `${trimmed}.pdf`;
      onRenameItem(editingFileId, normalized);
    }
    setEditingFileId(null);
    setEditingFileName('');
  };

  const ingestGroupedFilesByFolder = (grouped: DroppedEntryFile[]) => {
    if (grouped.length === 0) return;

    const knownFolders = new Map<string, string>();
    for (const f of folders) {
      knownFolders.set(f.name.trim().toLowerCase(), f.id);
    }

    const resolveFolderId = (folderName: string | null): string | null => {
      if (!folderName) return activeFolderTargetId;
      const key = folderName.trim().toLowerCase();
      if (!key) return activeFolderTargetId;
      const existing = knownFolders.get(key);
      if (existing) return existing;
      const createdId = onCreateFolder(folderName.trim());
      knownFolders.set(key, createdId);
      return createdId;
    };

    const buckets = new Map<string, { targetFolderId: string | null; files: File[] }>();
    for (const entry of grouped) {
      const targetId = resolveFolderId(entry.folderName);
      const bucketKey = targetId ?? '__unfiled__';
      const bucket = buckets.get(bucketKey) ?? { targetFolderId: targetId, files: [] };
      bucket.files.push(entry.file);
      buckets.set(bucketKey, bucket);
    }

      for (const bucket of buckets.values()) {
      onFilesSelected(bucket.files, {
        stayOnCurrentSection: true,
        targetFolderId: bucket.targetFolderId,
      });
    }
  };

  const handleDragOver = (e: React.DragEvent<HTMLElement>) => {
    e.preventDefault();
    setIsDragOver(true);
  };

  const handleDragLeave = (e: React.DragEvent<HTMLElement>) => {
    e.preventDefault();
    setIsDragOver(false);
  };

  const handleDrop = async (e: React.DragEvent<HTMLElement>) => {
    e.preventDefault();
    setIsDragOver(false);

    const itemList = e.dataTransfer.items ? Array.from(e.dataTransfer.items) : [];
    const entries = itemList
      .map((item) => item.webkitGetAsEntry?.())
      .filter((entry): entry is FileSystemEntry => Boolean(entry));

    if (entries.length > 0 && entries.some((en) => en.isDirectory)) {
      const collected: DroppedEntryFile[] = [];
      for (const entry of entries) {
        try {
          const files = await collectDroppedEntryFiles(entry, null);
          collected.push(...files);
        } catch {
          // Skip unreadable entry
        }
      }
      if (collected.length > 0) {
        ingestGroupedFilesByFolder(collected);
        return;
      }
    }

    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      onFilesSelected(e.dataTransfer.files, {
        stayOnCurrentSection: true,
        targetFolderId: activeFolderTargetId,
      });
    }
  };

  const handleTriggerSaveSession = () => {
    onSaveSessionNow();
    setJustSavedSession(true);
    window.setTimeout(() => setJustSavedSession(false), 1800);
  };

  const handleConfirmWipe = async () => {
    setIsWiping(true);
    try {
      await onDeleteAllLocalData();
      setConfirmWipeOpen(false);
      setFolderFilter('all');
      setSelectedIds([]);
    } finally {
      setIsWiping(false);
    }
  };

  return (
    <section
      aria-label="Files, folders, and local session organizer"
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={(e) => void handleDrop(e)}
      className="space-y-4"
    >

      {/* Local Browser Session & Privacy Bar */}
      <div className="mac-card flex flex-col gap-2.5 px-3.5 py-3 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between sm:gap-3 sm:px-4">
        <div className="flex flex-wrap items-center gap-2 text-xs sm:gap-2.5">
          <span className="inline-flex items-center gap-1.5 font-semibold text-[#111827]">
            <HardDrive className="h-3.5 w-3.5 text-[#1D4ED8]" aria-hidden="true" />
            <span>Browser Session</span>
          </span>

          <div
            role="group"
            aria-label="Local session retention duration"
            className="mac-segmented inline-flex items-center gap-0.5 rounded-lg p-0.5"
          >
            {(
              [
                { id: 'off', label: 'Off' },
                { id: '1d', label: '1 Day' },
                { id: '1w', label: '1 Week' },
              ] as const
            ).map((opt) => {
              const active = sessionRetention === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  data-testid={`session-retention-${opt.id}`}
                  aria-pressed={active}
                  onClick={() => onChangeSessionRetention(opt.id)}
                  className={`rounded-md px-2.5 py-1 text-[11px] font-medium transition-colors whitespace-nowrap ${
                    active
                      ? 'mac-segmented-pill-active font-semibold'
                      : 'text-[#4B5563] hover:text-[#111827]'
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>

          <span className="inline-flex items-center gap-1 text-[11px] text-[#6B7280]">
            <Clock className="h-3 w-3 shrink-0" aria-hidden="true" />
            {sessionRetention === 'off' ? (
              <span>Auto-save off · Current tab only</span>
            ) : sessionMeta && sessionMeta.retention !== 'off' ? (
              <span>
                Saved locally at {formatSavedTime(sessionMeta.savedAt)} ·{' '}
                {formatExpiryLabel(sessionMeta.expiresAt)}
              </span>
            ) : (
              <span>
                Auto-saves locally ({sessionRetention === '1d' ? '1 day' : '1 week'})
              </span>
            )}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {sessionRetention !== 'off' && (
            <button
              type="button"
              disabled={isSavingSession}
              onClick={handleTriggerSaveSession}
              data-testid="save-session-btn"
              className="inline-flex min-h-[34px] flex-1 items-center justify-center gap-1.5 rounded-xl border border-[#BFDBFE] bg-[#EFF6FF] px-3 py-1 text-xs font-semibold text-[#1D4ED8] hover:bg-[#DBEAFE] disabled:opacity-50 whitespace-nowrap sm:min-h-[32px] sm:flex-initial"
            >
              {isSavingSession ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              ) : justSavedSession ? (
                <Check className="h-3.5 w-3.5" aria-hidden="true" />
              ) : (
                <HardDrive className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              <span>
                {isSavingSession
                  ? 'Saving…'
                  : justSavedSession
                  ? 'Session Saved'
                  : 'Save Session'}
              </span>
            </button>
          )}

          {!confirmWipeOpen ? (
            <button
              type="button"
              disabled={isCompressingAny || isWiping}
              onClick={() => setConfirmWipeOpen(true)}
              data-testid="delete-local-data-btn"
              className="inline-flex min-h-[34px] flex-1 items-center justify-center gap-1.5 rounded-xl border border-red-200 bg-white px-3 py-1 text-xs font-medium text-[#B91C1C] hover:bg-red-50 disabled:opacity-45 whitespace-nowrap sm:min-h-[32px] sm:flex-initial"
            >
              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Delete All Local Data</span>
            </button>
          ) : (
            <div
              data-testid="confirm-delete-local-data"
              className="flex flex-wrap items-center gap-1.5 rounded-lg border border-red-300 bg-red-50 px-2.5 py-1 text-xs"
            >
              <span className="font-medium text-[#991B1B]">
                Clear all saved files, folders &amp; edits?
              </span>
              <button
                type="button"
                disabled={isWiping}
                onClick={() => void handleConfirmWipe()}
                data-testid="confirm-delete-local-data-yes"
                className="rounded-md bg-[#B91C1C] px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-[#991B1B] disabled:opacity-50 whitespace-nowrap"
              >
                {isWiping ? 'Clearing…' : 'Confirm Delete'}
              </button>
              <button
                type="button"
                disabled={isWiping}
                onClick={() => setConfirmWipeOpen(false)}
                className="rounded-md border border-[#D0D5DD] bg-white px-2 py-1 text-[11px] font-medium text-[#374151] hover:bg-[#F3F4F6] whitespace-nowrap"
              >
                Cancel
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Main Files & Folders Workspace */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[248px_minmax(0,1fr)]">
        {/* Left Folders Rail */}
        <aside
          aria-label="Folders organizer"
          className="mac-card flex flex-col gap-3 p-3.5 lg:self-start"
        >
          <div className="flex items-center justify-between border-b border-[#ECEEF2] pb-2.5">
            <h2 className="font-display text-xs font-bold tracking-wide text-[#111827] uppercase">
              Folders
            </h2>
            <button
              type="button"
              onClick={() => {
                setIsCreatingFolder((v) => !v);
                setNewFolderName('');
              }}
              data-testid="new-folder-btn"
              className="inline-flex items-center gap-1 rounded-md border border-[#E4E7EC] bg-[#F9FAFB] px-2 py-1 text-[11px] font-medium text-[#111827] hover:border-[#1D4ED8] hover:text-[#1D4ED8]"
            >
              <FolderPlus className="h-3 w-3 text-[#1D4ED8]" aria-hidden="true" />
              <span>New</span>
            </button>
          </div>

          {isCreatingFolder && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                handleSubmitNewFolder();
              }}
              className="flex items-center gap-1.5"
            >
              <input
                ref={newFolderInputRef}
                type="text"
                autoFocus
                value={newFolderName}
                onChange={(e) => setNewFolderName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') {
                    setIsCreatingFolder(false);
                    setNewFolderName('');
                  }
                }}
                placeholder="Folder name…"
                aria-label="New folder name"
                data-testid="new-folder-input"
                className="h-7 min-w-0 flex-1 rounded-md border border-[#1D4ED8] bg-white px-2 text-xs text-[#111827] focus:outline-none"
              />
              <button
                type="submit"
                aria-label="Create folder"
                className="inline-flex h-7 items-center rounded-md bg-[#1D4ED8] px-2 text-[11px] font-semibold text-white hover:bg-[#1E40AF]"
              >
                Add
              </button>
            </form>
          )}

          <nav
            aria-label="Folder filter"
            className="flex items-center gap-1.5 overflow-x-auto pb-0.5 text-xs lg:block lg:space-y-1 lg:overflow-visible lg:pb-0"
          >
            <button
              type="button"
              onClick={() => setFolderFilter('all')}
              className={`flex shrink-0 items-center justify-between gap-2 rounded-xl px-2.5 py-2 text-left font-medium transition-colors lg:w-full lg:rounded-lg ${
                folderFilter === 'all'
                  ? 'bg-[#EFF6FF] text-[#1D4ED8]'
                  : 'bg-[#F9FAFB] text-[#374151] hover:bg-[#F7F8FA] lg:bg-transparent'
              }`}
            >
              <span className="inline-flex items-center gap-1.5 truncate lg:gap-2">
                <Files className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span className="truncate">All Files</span>
              </span>
              <span className="font-mono text-[11px] tabular-nums opacity-75">
                {items.length}
              </span>
            </button>

            <button
              type="button"
              onClick={() => setFolderFilter('unfiled')}
              className={`flex shrink-0 items-center justify-between gap-2 rounded-xl px-2.5 py-2 text-left font-medium transition-colors lg:w-full lg:rounded-lg ${
                folderFilter === 'unfiled'
                  ? 'bg-[#EFF6FF] text-[#1D4ED8]'
                  : 'bg-[#F9FAFB] text-[#374151] hover:bg-[#F7F8FA] lg:bg-transparent'
              }`}
            >
              <span className="inline-flex items-center gap-1.5 truncate lg:gap-2">
                <Folder className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span className="truncate">Unfiled</span>
              </span>
              <span className="font-mono text-[11px] tabular-nums opacity-75">
                {folderCounts.unfiled}
              </span>
            </button>

            {folders.length > 0 && <div className="hidden my-1 border-t border-[#ECEEF2] lg:block" />}

            {folders.map((folder) => {
              const isSelected = folderFilter === folder.id;
              const isEditing = editingFolderId === folder.id;
              const count = folderCounts.counts.get(folder.id) ?? 0;

              if (isEditing) {
                return (
                  <form
                    key={folder.id}
                    onSubmit={(e) => {
                      e.preventDefault();
                      handleCommitRenameFolder();
                    }}
                    className="flex items-center gap-1 px-1 py-0.5"
                  >
                    <input
                      type="text"
                      autoFocus
                      value={editingFolderName}
                      onChange={(e) => setEditingFolderName(e.target.value)}
                      onBlur={handleCommitRenameFolder}
                      onKeyDown={(e) => {
                        if (e.key === 'Escape') {
                          setEditingFolderId(null);
                          setEditingFolderName('');
                        }
                      }}
                      aria-label="Rename folder"
                      className="h-7 min-w-0 flex-1 rounded-md border border-[#1D4ED8] bg-white px-2 text-xs text-[#111827] focus:outline-none"
                    />
                  </form>
                );
              }

              return (
                <div
                  key={folder.id}
                  className={`group flex shrink-0 items-center justify-between gap-1 rounded-xl px-2.5 py-1.5 transition-colors lg:rounded-lg ${
                    isSelected
                      ? 'bg-[#EFF6FF] text-[#1D4ED8]'
                      : 'bg-[#F9FAFB] text-[#374151] hover:bg-[#F7F8FA] lg:bg-transparent'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => setFolderFilter(folder.id)}
                    className="flex min-w-0 flex-1 items-center gap-1.5 py-0.5 text-left font-medium lg:gap-2"
                  >
                    {isSelected ? (
                      <FolderOpen className="h-3.5 w-3.5 shrink-0 text-[#1D4ED8]" aria-hidden="true" />
                    ) : (
                      <Folder className="h-3.5 w-3.5 shrink-0 text-[#6B7280]" aria-hidden="true" />
                    )}
                    <span className="max-w-[120px] truncate lg:max-w-none">{folder.name}</span>
                  </button>
                  <div className="flex shrink-0 items-center gap-1">
                    <button
                      type="button"
                      title="Rename folder"
                      aria-label={`Rename folder ${folder.name}`}
                      onClick={() => {
                        setEditingFolderId(folder.id);
                        setEditingFolderName(folder.name);
                      }}
                      className={`rounded p-0.5 text-[#6B7280] hover:bg-white hover:text-[#111827] ${
                        isSelected ? 'inline-flex' : 'hidden group-hover:inline-flex'
                      }`}
                    >
                      <Pencil className="h-3 w-3" />
                    </button>
                    <button
                      type="button"
                      title="Delete folder (files move to Unfiled)"
                      aria-label={`Delete folder ${folder.name}`}
                      onClick={() => onDeleteFolder(folder.id)}
                      className={`rounded p-0.5 text-[#6B7280] hover:bg-white hover:text-[#DC2626] ${
                        isSelected ? 'inline-flex' : 'hidden group-hover:inline-flex'
                      }`}
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                    <span className="font-mono text-[11px] tabular-nums opacity-75">
                      {count}
                    </span>
                  </div>
                </div>
              );
            })}
          </nav>

          <div className="hidden border-t border-[#ECEEF2] pt-2.5 lg:block">
            <button
              type="button"
              onClick={openCreateFolderForm}
              data-testid="create-folder-btn"
              className="flex w-full items-center justify-center gap-1.5 rounded-lg border border-[#D0D5DD] bg-[#F9FAFB] px-2.5 py-2 text-xs font-medium text-[#111827] hover:border-[#1D4ED8] hover:text-[#1D4ED8]"
            >
              <FolderPlus className="h-3.5 w-3.5 text-[#1D4ED8]" aria-hidden="true" />
              <span>Create Folder</span>
            </button>
          </div>
        </aside>

        {/* Right File Organizer & Queue Table */}
        <div
          className={`min-w-0 rounded-xl border bg-white transition-colors ${
            isDragOver ? 'border-[#1D4ED8] ring-2 ring-[#BFDBFE]' : 'border-[#E4E7EC]'
          }`}
        >
          {/* Header & Primary Batch Actions */}
          <div className="flex flex-col gap-3 border-b border-[#ECEEF2] px-3.5 py-3.5 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between sm:gap-4 sm:px-5 sm:py-4">
            <div>
              <h1 className="font-display text-lg font-bold text-[#111827]">
                {folderFilter === 'all'
                  ? 'All Open Files & Folders'
                  : folderFilter === 'unfiled'
                  ? 'Unfiled Documents'
                  : folderNameMap.get(folderFilter) ?? 'Folder'}
              </h1>
              <p className="mt-0.5 text-xs text-[#6B7280] tabular-nums">
                {items.length} {items.length === 1 ? 'file' : 'files'} ·{' '}
                {folders.length} {folders.length === 1 ? 'folder' : 'folders'}
                {items.length > 0 && ` · Original total ${formatBytes(totalOriginal)}`}
                {completedCount > 0 && ` · Compressed ${formatBytes(totalOutput)}`}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => onSingleUploadClick(activeFolderTargetId)}
                disabled={isCompressingAny}
                className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-[#D0D5DD] bg-white px-3 py-1.5 text-xs font-medium text-[#111827] hover:bg-[#F7F8FA] disabled:opacity-45 whitespace-nowrap"
              >
                <FileUp className="h-3.5 w-3.5 text-[#4B5563]" aria-hidden="true" />
                <span>+ PDF</span>
              </button>

              <button
                type="button"
                onClick={() => onBulkUploadClick(activeFolderTargetId)}
                disabled={isCompressingAny}
                className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-[#D0D5DD] bg-white px-3 py-1.5 text-xs font-medium text-[#111827] hover:border-[#1D4ED8] hover:text-[#1D4ED8] disabled:opacity-45 whitespace-nowrap"
              >
                <Files className="h-3.5 w-3.5 text-[#1D4ED8]" aria-hidden="true" />
                <span>+ Multiple</span>
              </button>

              {items.length > 0 && (
                <>
                  <button
                    type="button"
                    onClick={onCompressAll}
                    disabled={!canCompressAll}
                    className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg bg-[#1D4ED8] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#1E40AF] disabled:cursor-not-allowed disabled:bg-[#CBD5E1] disabled:text-[#64748B] whitespace-nowrap"
                  >
                    {isCompressingAny ? (
                      <>
                        <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                        <span>Compressing…</span>
                      </>
                    ) : (
                      <span>Compress all to {targetLabel}</span>
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={onDownloadAll}
                    disabled={completedCount === 0}
                    className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-[#D0D5DD] bg-white px-3 py-1.5 text-xs font-medium text-[#111827] hover:bg-[#F7F8FA] disabled:cursor-not-allowed disabled:opacity-45 whitespace-nowrap"
                  >
                    <Download className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Download ({completedCount})</span>
                  </button>

                  {items.length >= 2 && (
                    <button
                      type="button"
                      onClick={() => onOpenTool('merge')}
                      className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-[#BFDBFE] bg-[#EFF6FF] px-3 py-1.5 text-xs font-semibold text-[#1D4ED8] hover:bg-[#DBEAFE] whitespace-nowrap"
                    >
                      <Combine className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Merge</span>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={onClearAll}
                    disabled={isCompressingAny}
                    className="inline-flex min-h-[36px] items-center rounded-lg border border-[#E4E7EC] bg-white px-3 py-1.5 text-xs font-medium text-[#4B5563] hover:text-[#DC2626] disabled:opacity-45 whitespace-nowrap"
                  >
                    Clear files
                  </button>
                </>
              )}
            </div>
          </div>

          {/* Live Batch Overall Progress Bar */}
          {isCompressingAny && (
            <div
              aria-live="polite"
              className="border-b border-[#BFDBFE] bg-[#EFF6FF]/60 px-5 py-3.5"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-2 font-medium text-[#1E3A8A]">
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-[#1D4ED8]" aria-hidden="true" />
                  <span>
                    Compressing {batchProgress.activeItemName ?? 'batch'} ({batchProgress.completedCount} of{' '}
                    {batchProgress.totalCount} complete)
                  </span>
                </div>
                <span className="font-mono font-semibold text-[#1D4ED8] tabular-nums">
                  {batchProgress.percent}%
                </span>
              </div>
              <div
                role="progressbar"
                aria-label="Batch compression progress"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={batchProgress.percent}
                className="mt-2 h-2 w-full overflow-hidden rounded-full bg-[#DBEAFE]"
              >
                <div
                  className="h-full rounded-full bg-[#1D4ED8] transition-all duration-200 ease-out"
                  style={{ width: `${Math.max(4, batchProgress.percent)}%` }}
                />
              </div>
              {batchProgress.activeMessage && (
                <p className="mt-1.5 font-mono text-[11px] text-[#3B82F6] tabular-nums">
                  {batchProgress.activeMessage}
                </p>
              )}
            </div>
          )}

          {items.length === 0 ? (
            <div className="flex flex-col items-center justify-center px-6 py-14 text-center">
              <div className="mb-3 flex h-11 w-11 items-center justify-center rounded-xl border border-[#E4E7EC] bg-[#F9FAFB] text-[#1D4ED8]">
                <FolderOpen className="h-5 w-5" aria-hidden="true" />
              </div>
              <h2 className="font-display text-base font-bold text-[#111827]">
                Drop PDFs here to organize &amp; track changes across tabs
              </h2>
              <p className="mt-1.5 max-w-md text-xs leading-relaxed text-[#4B5563]">
                Create folders to organize documents, track upload and edit timestamps, and save
                your workspace locally for 1 day or 1 week.
              </p>
              <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
                <button
                  type="button"
                  onClick={() => onBulkUploadClick(activeFolderTargetId)}
                  className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg bg-[#1D4ED8] px-4 py-2 text-xs font-semibold text-white hover:bg-[#1E40AF] whitespace-nowrap"
                >
                  <Files className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Upload PDFs</span>
                </button>
                <button
                  type="button"
                  onClick={openCreateFolderForm}
                  className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-[#D0D5DD] bg-white px-4 py-2 text-xs font-medium text-[#111827] hover:bg-[#F7F8FA] whitespace-nowrap"
                >
                  <FolderPlus className="h-3.5 w-3.5 text-[#1D4ED8]" aria-hidden="true" />
                  <span>Create Folder</span>
                </button>
              </div>
            </div>
          ) : (
            <>
              {/* Search + Status + Sort + Bulk Selection Bar */}
              <div className="flex flex-col gap-2.5 border-b border-[#ECEEF2] bg-[#F9FAFB] px-3.5 py-2.5 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between sm:gap-3 sm:px-5">
                <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
                  <div className="relative w-full sm:w-64">
                    <Search
                      className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-[#6B7280]"
                      aria-hidden="true"
                    />
                    <input
                      type="search"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      aria-label="Filter files by filename"
                      placeholder="Filter by filename…"
                      className="min-h-[34px] w-full rounded-lg border border-[#D0D5DD] bg-white py-1 pr-3 pl-8 text-xs text-[#111827] focus:border-[#1D4ED8] focus:outline-none focus:ring-2 focus:ring-blue-100 sm:min-h-[32px]"
                    />
                  </div>

                  <select
                    aria-label="Sort files"
                    value={sortBy}
                    onChange={(e) => setSortBy(e.target.value as SortOption)}
                    className="h-[34px] w-full rounded-lg border border-[#D0D5DD] bg-white px-2.5 text-xs font-medium text-[#374151] focus:border-[#1D4ED8] focus:outline-none sm:h-[32px] sm:w-auto"
                  >
                    <option value="last-updated">Sort: Last Changed</option>
                    <option value="newest">Sort: Uploaded (Newest)</option>
                    <option value="last-edited">Sort: Last Edited</option>
                    <option value="name">Sort: Name (A–Z)</option>
                    <option value="size">Sort: Largest</option>
                    <option value="pages">Sort: Most pages</option>
                  </select>
                </div>

                <div
                  role="group"
                  aria-label="Filter queue by status"
                  className="mac-segmented grid w-full grid-cols-3 items-center gap-1 rounded-xl p-0.5 sm:flex sm:w-auto sm:rounded-lg"
                >
                  {(
                    [
                      { id: 'all', label: 'All' },
                      { id: 'ready', label: 'Pending' },
                      { id: 'done', label: 'Compressed' },
                    ] as const
                  ).map((tab) => (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setStatusFilter(tab.id)}
                      aria-pressed={statusFilter === tab.id}
                      className={`min-h-[30px] rounded-lg px-2.5 text-xs font-medium transition-colors whitespace-nowrap sm:min-h-[28px] sm:rounded-md ${
                        statusFilter === tab.id
                          ? 'mac-segmented-pill-active font-semibold'
                          : 'text-[#4B5563] hover:text-[#111827]'
                      }`}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>
              </div>

              {selectedIds.length > 0 && (
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#BFDBFE] bg-[#EFF6FF] px-5 py-2 text-xs">
                  <div className="flex items-center gap-2 font-medium text-[#1E3A8A]">
                    <span>{selectedIds.length} selected</span>
                    <button
                      type="button"
                      onClick={() => setSelectedIds([])}
                      className="rounded p-0.5 text-[#1D4ED8] hover:bg-white"
                      aria-label="Clear selection"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <div className="inline-flex items-center gap-1.5">
                      <select
                        aria-label="Move selected files to folder"
                        value={bulkMoveTarget}
                        onChange={(e) => setBulkMoveTarget(e.target.value)}
                        className="h-7 max-w-[160px] min-w-0 rounded-md border border-[#BFDBFE] bg-white px-2 text-xs text-[#111827]"
                      >
                        <option value="">Unfiled</option>
                        {folders.map((f) => (
                          <option key={f.id} value={f.id}>
                            {f.name}
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        onClick={() => {
                          onMoveItemsToFolder(selectedIds, bulkMoveTarget || null);
                          setSelectedIds([]);
                        }}
                        className="h-7 rounded-md border border-[#1D4ED8] bg-white px-2.5 text-xs font-semibold text-[#1D4ED8] hover:bg-[#DBEAFE]"
                      >
                        Move
                      </button>
                    </div>
                    <button
                      type="button"
                      disabled={isCompressingAny}
                      onClick={() => onCompressSelected(selectedIds)}
                      className="h-7 rounded-md bg-[#1D4ED8] px-2.5 text-xs font-semibold text-white hover:bg-[#1E40AF] disabled:opacity-45"
                    >
                      Compress Selected
                    </button>
                    {anySelectedRestorable && (
                      <button
                        type="button"
                        disabled={isCompressingAny}
                        onClick={() => {
                          onRestoreOriginalItems(selectedIds);
                          setSelectedIds([]);
                        }}
                        className="inline-flex h-7 items-center gap-1 rounded-md border border-amber-300 bg-amber-50 px-2.5 text-xs font-medium text-[#B45309] hover:bg-amber-100 disabled:opacity-45"
                      >
                        <RotateCcw className="h-3 w-3" aria-hidden="true" />
                        <span>Restore Original</span>
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={isCompressingAny}
                      onClick={() => {
                        onRemoveItems(selectedIds);
                        setSelectedIds([]);
                      }}
                      className="h-7 rounded-md border border-red-200 bg-white px-2.5 text-xs font-medium text-[#B91C1C] hover:bg-red-50 disabled:opacity-45"
                    >
                      Remove Selected
                    </button>
                  </div>
                </div>
              )}

              {/* Mobile File Card List (< md) — zero horizontal table scrolling */}
              <div className="divide-y divide-[#ECEEF2] md:hidden">
                {filteredItems.map((item) => {
                  const reduction = item.result
                    ? calculateReductionPercent(item.originalSize, item.result.byteLength)
                    : null;
                  const isActive = item.id === activeId;
                  const isChecked = selectedIds.includes(item.id);
                  const validFolderId =
                    item.folderId && folderNameMap.has(item.folderId)
                      ? item.folderId
                      : '';
                  const isRenamingThis = editingFileId === item.id;
                  const uploadedFmt = formatTimestamp(item.addedAt);

                  return (
                    <div
                      key={item.id}
                      className={`space-y-2.5 p-3.5 ${isActive ? 'bg-blue-50/40' : ''}`}
                    >
                      <div className="flex items-start gap-2.5">
                        <input
                          type="checkbox"
                          checked={isChecked}
                          onChange={() => toggleSelectOne(item.id)}
                          aria-label={`Select ${item.name}`}
                          className="mt-0.5 h-4 w-4 shrink-0 rounded border-[#D0D5DD] accent-[#1D4ED8]"
                        />
                        <div className="min-w-0 flex-1">
                          {isRenamingThis ? (
                            <form
                              onSubmit={(e) => {
                                e.preventDefault();
                                handleCommitRenameFile();
                              }}
                            >
                              <input
                                type="text"
                                autoFocus
                                value={editingFileName}
                                onChange={(e) => setEditingFileName(e.target.value)}
                                onBlur={handleCommitRenameFile}
                                onKeyDown={(e) => {
                                  if (e.key === 'Escape') {
                                    setEditingFileId(null);
                                    setEditingFileName('');
                                  }
                                }}
                                aria-label="Rename document"
                                className="h-8 w-full rounded-lg border border-[#1D4ED8] bg-white px-2 text-xs text-[#111827] focus:outline-none"
                              />
                            </form>
                          ) : (
                            <div className="flex items-center gap-1.5">
                              <span
                                className="truncate text-sm font-semibold text-[#111827]"
                                title={item.name}
                              >
                                {item.name}
                              </span>
                              <button
                                type="button"
                                aria-label={`Rename ${item.name}`}
                                onClick={() => {
                                  setEditingFileId(item.id);
                                  setEditingFileName(item.name);
                                }}
                                className="shrink-0 rounded p-1 text-[#9CA3AF] hover:bg-[#F3F4F6] hover:text-[#111827]"
                              >
                                <Pencil className="h-3 w-3" />
                              </button>
                            </div>
                          )}

                          <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 font-mono text-[11px] text-[#4B5563] tabular-nums">
                            <span>{item.pageCount}p</span>
                            <span>·</span>
                            <span>{formatBytes(item.originalSize)}</span>
                            {item.result && (
                              <span
                                className={`font-semibold ${
                                  item.result.hitTarget ? 'text-[#16A34A]' : 'text-[#D97706]'
                                }`}
                              >
                                → {formatBytes(item.result.byteLength)}
                                {reduction !== null ? ` (-${reduction.toFixed(0)}%)` : ''}
                              </span>
                            )}
                            {uploadedFmt && (
                              <span className="text-[#9CA3AF]">· {uploadedFmt.short}</span>
                            )}
                          </div>
                        </div>

                        <div className="shrink-0 text-[11px] font-medium">
                          {item.status === 'compressing' ? (
                            <span className="inline-flex items-center gap-1 rounded-full bg-[#EFF6FF] px-2 py-0.5 font-mono text-[#1D4ED8] tabular-nums">
                              <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                              {Math.max(
                                4,
                                clampProgressPercent(
                                  item.progressState?.ratio ?? item.progressRatio
                                )
                              )}
                              %
                            </span>
                          ) : item.status === 'done' && item.result ? (
                            item.result.hitTarget ? (
                              <span className="inline-flex items-center gap-1 rounded-full bg-[#F0FDF4] px-2 py-0.5 text-[#15803D]">
                                <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                                Fits
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2 py-0.5 text-[#B45309]">
                                <AlertTriangle className="h-3 w-3" aria-hidden="true" />
                                Floor
                              </span>
                            )
                          ) : item.status === 'error' ? (
                            <span className="rounded-full bg-red-50 px-2 py-0.5 text-[#DC2626]">
                              Failed
                            </span>
                          ) : (
                            <span className="rounded-full bg-[#F3F4F6] px-2 py-0.5 text-[#6B7280]">
                              Ready
                            </span>
                          )}
                        </div>
                      </div>

                      {folders.length > 0 && (
                        <div className="flex items-center gap-2 pl-6">
                          <span className="text-[11px] text-[#6B7280]">Folder:</span>
                          <select
                            aria-label={`Folder for ${item.name}`}
                            value={validFolderId}
                            onChange={(e) =>
                              onMoveItemsToFolder([item.id], e.target.value || null)
                            }
                            className="h-7 min-w-0 max-w-full flex-1 rounded-lg border border-[#E4E7EC] bg-white px-2 text-[11px] text-[#374151] focus:border-[#1D4ED8] focus:outline-none"
                          >
                            <option value="">Unfiled</option>
                            {folders.map((f) => (
                              <option key={f.id} value={f.id}>
                                {f.name}
                              </option>
                            ))}
                          </select>
                        </div>
                      )}

                      <div className="flex items-center gap-1.5 pl-6">
                        <button
                          type="button"
                          onClick={() => onInspectItem(item.id)}
                          className="inline-flex h-8 flex-1 items-center justify-center gap-1 rounded-xl border border-[#E4E7EC] bg-white px-2 text-xs font-medium text-[#374151] active:bg-[#F3F4F6] whitespace-nowrap"
                        >
                          <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Inspect</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => onOpenInEditor(item)}
                          className="inline-flex h-8 flex-1 items-center justify-center gap-1 rounded-xl border border-[#BFDBFE] bg-[#EFF6FF] px-2 text-xs font-semibold text-[#1D4ED8] active:bg-[#DBEAFE] whitespace-nowrap"
                        >
                          <FilePenLine className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Edit</span>
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            item.result
                              ? onDownloadItem(item)
                              : onDownloadOriginalItem(item)
                          }
                          className="inline-flex h-8 flex-1 items-center justify-center gap-1 rounded-xl bg-[#111827] px-2 text-xs font-semibold text-white active:bg-[#1F2937] whitespace-nowrap"
                        >
                          <Download className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>{item.result ? 'Save' : 'PDF'}</span>
                        </button>
                        {(item.result || item.status === 'error') &&
                          item.status !== 'compressing' && (
                            <button
                              type="button"
                              disabled={isCompressingAny}
                              onClick={() => onRestoreOriginal(item.id)}
                              aria-label={`Restore original ${item.name}`}
                              className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-amber-200 bg-amber-50 text-[#B45309] disabled:opacity-45"
                            >
                              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                            </button>
                          )}
                        <button
                          type="button"
                          onClick={() => onRemoveItem(item.id)}
                          aria-label={`Remove ${item.name}`}
                          className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-[#E4E7EC] bg-white text-[#6B7280] hover:text-[#DC2626]"
                        >
                          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                      </div>
                    </div>
                  );
                })}

                {filteredItems.length === 0 && (
                  <div className="py-8 text-center text-xs text-[#6B7280]">
                    No files match the current folder or filter.
                  </div>
                )}
              </div>

              {/* High-Density Desktop Files & Folders Table (md+) */}
              <div className="hidden overflow-x-auto md:block">
                <table className="w-full border-collapse text-left text-xs">
                  <thead>
                    <tr className="border-b border-[#E4E7EC] bg-white text-[#6B7280]">
                      <th className="w-9 py-2.5 pl-4 pr-1">
                        <input
                          type="checkbox"
                          checked={allVisibleSelected}
                          onChange={toggleSelectAllVisible}
                          aria-label="Select all visible files"
                          className="h-3.5 w-3.5 rounded border-[#D0D5DD] accent-[#1D4ED8]"
                        />
                      </th>
                      <th className="py-2.5 pr-3 pl-2 font-medium">Document</th>
                      <th className="px-3 py-2.5 font-medium">Folder</th>
                      <th className="px-3 py-2.5 font-medium">Activity &amp; Timestamps</th>
                      <th className="px-3 py-2.5 text-right font-medium">Pages</th>
                      <th className="px-3 py-2.5 text-right font-medium">Original</th>
                      <th className="px-3 py-2.5 text-right font-medium">Output</th>
                      <th className="px-3 py-2.5 font-medium">Status</th>
                      <th className="py-2.5 pr-5 pl-3 text-right font-medium">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#F1F3F6]">
                    {filteredItems.map((item) => {
                      const reduction = item.result
                        ? calculateReductionPercent(item.originalSize, item.result.byteLength)
                        : null;
                      const isActive = item.id === activeId;
                      const isChecked = selectedIds.includes(item.id);
                      const validFolderId =
                        item.folderId && folderNameMap.has(item.folderId)
                          ? item.folderId
                          : '';
                      const isRenamingThis = editingFileId === item.id;
                      const historyRecord = item.fileKey ? fileHistories?.[item.fileKey] : undefined;
                      const historyCommits = historyRecord?.commits.length ?? 0;
                      const liveEditedTs = Math.max(
                        item.lastEditedAt ?? 0,
                        historyCommits > 1 ? historyRecord?.updatedAt ?? 0 : 0
                      );
                      const uploadedFmt = formatTimestamp(item.addedAt);
                      const editedFmt = formatTimestamp(liveEditedTs || undefined);
                      const compressedFmt = formatTimestamp(item.lastCompressedAt);
                      const modifiedFmt = formatTimestamp(item.lastModifiedAt);

                      return (
                        <tr
                          key={item.id}
                          className={`transition-colors hover:bg-[#F9FAFB] ${
                            isActive ? 'bg-blue-50/40' : ''
                          }`}
                        >
                          <td className="py-2.5 pl-4 pr-1">
                            <input
                              type="checkbox"
                              checked={isChecked}
                              onChange={() => toggleSelectOne(item.id)}
                              aria-label={`Select ${item.name}`}
                              className="h-3.5 w-3.5 rounded border-[#D0D5DD] accent-[#1D4ED8]"
                            />
                          </td>
                          <td className="max-w-[240px] py-2.5 pr-3 pl-2 font-medium text-[#111827]">
                            {isRenamingThis ? (
                              <form
                                onSubmit={(e) => {
                                  e.preventDefault();
                                  handleCommitRenameFile();
                                }}
                              >
                                <input
                                  type="text"
                                  autoFocus
                                  value={editingFileName}
                                  onChange={(e) => setEditingFileName(e.target.value)}
                                  onBlur={handleCommitRenameFile}
                                  onKeyDown={(e) => {
                                    if (e.key === 'Escape') {
                                      setEditingFileId(null);
                                      setEditingFileName('');
                                    }
                                  }}
                                  aria-label="Rename document"
                                  className="h-7 w-full rounded border border-[#1D4ED8] bg-white px-2 text-xs text-[#111827] focus:outline-none"
                                />
                              </form>
                            ) : (
                              <div className="flex items-center gap-1.5">
                                <span className="truncate" title={item.name}>
                                  {item.name}
                                </span>
                                <button
                                  type="button"
                                  title="Rename file"
                                  aria-label={`Rename ${item.name}`}
                                  onClick={() => {
                                    setEditingFileId(item.id);
                                    setEditingFileName(item.name);
                                  }}
                                  className="shrink-0 rounded p-0.5 text-[#9CA3AF] hover:bg-[#F3F4F6] hover:text-[#111827]"
                                >
                                  <Pencil className="h-3 w-3" />
                                </button>
                              </div>
                            )}
                          </td>
                          <td className="px-3 py-2.5">
                            <select
                              aria-label={`Folder for ${item.name}`}
                              value={validFolderId}
                              onChange={(e) =>
                                onMoveItemsToFolder([item.id], e.target.value || null)
                              }
                              className="h-7 max-w-[130px] rounded-md border border-[#E4E7EC] bg-white px-2 text-[11px] text-[#374151] focus:border-[#1D4ED8] focus:outline-none"
                            >
                              <option value="">Unfiled</option>
                              {folders.map((f) => (
                                <option key={f.id} value={f.id}>
                                  {f.name}
                                </option>
                              ))}
                            </select>
                          </td>
                          <td className="px-3 py-2.5 whitespace-nowrap">
                            <div className="flex flex-col gap-0.5 text-[11px] leading-tight text-[#4B5563] tabular-nums">
                              {uploadedFmt && (
                                <span title={`Uploaded: ${uploadedFmt.full}`}>
                                  <span className="text-[#9CA3AF]">Uploaded:</span>{' '}
                                  <span className="font-mono text-[#111827]">{uploadedFmt.short}</span>
                                </span>
                              )}
                              {editedFmt && (
                                <span title={`Last edited: ${editedFmt.full}`}>
                                  <span className="text-[#9CA3AF]">Edited:</span>{' '}
                                  <span className="font-mono text-[#1D4ED8]">{editedFmt.short}</span>
                                  {historyCommits > 1 && (
                                    <span className="ml-1 text-[10px] text-[#6B7280]">
                                      ({historyCommits}v)
                                    </span>
                                  )}
                                </span>
                              )}
                              {compressedFmt && (
                                <span title={`Compressed: ${compressedFmt.full}`}>
                                  <span className="text-[#9CA3AF]">Compressed:</span>{' '}
                                  <span className="font-mono text-[#15803D]">{compressedFmt.short}</span>
                                </span>
                              )}
                              {item.lastActionLabel && modifiedFmt && (
                                <span
                                  className="text-[10px] text-[#6B7280]"
                                  title={`${item.lastActionLabel} at ${modifiedFmt.full}`}
                                >
                                  {item.lastActionLabel} · {modifiedFmt.short}
                                </span>
                              )}
                            </div>
                          </td>
                          <td className="px-3 py-2.5 text-right font-mono text-[#4B5563] tabular-nums">
                            {item.pageCount}
                          </td>
                          <td className="px-3 py-2.5 text-right font-mono text-[#111827] tabular-nums">
                            {formatBytes(item.originalSize)}
                          </td>
                          <td className="px-3 py-2.5 text-right font-mono font-semibold tabular-nums">
                            {item.result ? (
                              <span
                                className={
                                  item.result.hitTarget ? 'text-[#16A34A]' : 'text-[#D97706]'
                                }
                              >
                                {formatBytes(item.result.byteLength)}
                                {reduction !== null && (
                                  <span className="ml-1 text-[10px] font-normal text-[#6B7280]">
                                    (-{reduction.toFixed(0)}%)
                                  </span>
                                )}
                              </span>
                            ) : (
                              <span className="text-[#9CA3AF]">—</span>
                            )}
                          </td>
                          <td className="px-3 py-2.5 whitespace-nowrap">
                            {item.status === 'compressing' ? (
                              <div className="flex min-w-[130px] flex-col gap-1">
                                <div className="flex items-center justify-between gap-2 text-[#1D4ED8]">
                                  <span className="inline-flex items-center gap-1.5 font-medium">
                                    <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                                    <span>Solving…</span>
                                  </span>
                                  <span className="font-mono text-[11px] font-semibold tabular-nums">
                                    {Math.max(
                                      4,
                                      clampProgressPercent(
                                        item.progressState?.ratio ?? item.progressRatio
                                      )
                                    )}
                                    %
                                  </span>
                                </div>
                                <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#E4E7EC]">
                                  <div
                                    className="h-full rounded-full bg-[#1D4ED8] transition-all duration-200"
                                    style={{
                                      width: `${Math.max(
                                        4,
                                        clampProgressPercent(
                                          item.progressState?.ratio ?? item.progressRatio
                                        )
                                      )}%`,
                                    }}
                                  />
                                </div>
                              </div>
                            ) : item.status === 'done' && item.result ? (
                              item.result.hitTarget ? (
                                <span className="inline-flex items-center gap-1.5 text-[#15803D]">
                                  <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                                  <span>Fits · {item.result.dpi} DPI</span>
                                </span>
                              ) : (
                                <span className="inline-flex items-center gap-1.5 text-[#B45309]">
                                  <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
                                  <span>At floor</span>
                                </span>
                              )
                            ) : item.status === 'error' ? (
                              <span className="text-[#DC2626]">Failed</span>
                            ) : (
                              <span className="text-[#6B7280]">Ready</span>
                            )}
                          </td>
                          <td className="py-2.5 pr-5 pl-3 text-right">
                            <div className="inline-flex items-center justify-end gap-1.5">
                              <button
                                type="button"
                                onClick={() => onInspectItem(item.id)}
                                aria-label={`Inspect ${item.name}`}
                                className="inline-flex h-8 items-center gap-1 rounded-md border border-[#E4E7EC] bg-white px-2.5 text-xs font-medium text-[#374151] hover:bg-[#F3F4F6] whitespace-nowrap"
                              >
                                <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                                <span>Inspect</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => onOpenInEditor(item)}
                                aria-label={`Edit ${item.name} in PDF Editor`}
                                className="inline-flex h-8 items-center gap-1 rounded-md border border-[#BFDBFE] bg-[#EFF6FF] px-2.5 text-xs font-medium text-[#1D4ED8] hover:bg-[#DBEAFE] whitespace-nowrap"
                              >
                                <FilePenLine className="h-3.5 w-3.5" aria-hidden="true" />
                                <span>Edit</span>
                              </button>
                              {(item.result || item.status === 'error') &&
                                item.status !== 'compressing' && (
                                  <button
                                    type="button"
                                    data-testid={`restore-original-row-${item.id}`}
                                    disabled={isCompressingAny}
                                    onClick={() => onRestoreOriginal(item.id)}
                                    aria-label={`Restore original ${item.name}`}
                                    title="Restore original uncompressed PDF"
                                    className="inline-flex h-8 items-center gap-1 rounded-md border border-amber-200 bg-amber-50 px-2 text-xs font-medium text-[#B45309] hover:bg-amber-100 disabled:opacity-45 whitespace-nowrap"
                                  >
                                    <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                                    <span>Restore</span>
                                  </button>
                                )}
                              <button
                                type="button"
                                onClick={() =>
                                  item.result
                                    ? onDownloadItem(item)
                                    : onDownloadOriginalItem(item)
                                }
                                aria-label={`Download ${item.name}`}
                                title={
                                  item.result
                                    ? 'Download compressed PDF'
                                    : 'Download PDF'
                                }
                                className="inline-flex h-8 items-center gap-1 rounded-md bg-[#111827] px-2.5 text-xs font-medium text-white hover:bg-[#1F2937] whitespace-nowrap"
                              >
                                <Download className="h-3.5 w-3.5" aria-hidden="true" />
                                <span>{item.result ? 'Save' : 'PDF'}</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => onRemoveItem(item.id)}
                                aria-label={`Remove ${item.name}`}
                                className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-[#E4E7EC] bg-white text-[#6B7280] hover:text-[#DC2626]"
                              >
                                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}

                    {filteredItems.length === 0 && (
                      <tr>
                        <td colSpan={9} className="py-8 text-center text-xs text-[#6B7280]">
                          No files match the current folder or filter.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>
      </div>
    </section>
  );
}
