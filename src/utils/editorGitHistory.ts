import type {
  FileEditHistoryRecord,
  FileHistoryCommit,
  FileHistoryCommitStats,
  PdfPageAnnotation,
} from '../types/editor';

export interface CommitDiffItem {
  kind: 'added' | 'modified' | 'removed';
  annotationId: string;
  pageIndex: number;
  summary: string;
}

export interface CommitDiffReport {
  stats: FileHistoryCommitStats;
  items: CommitDiffItem[];
}

export function computeFileKey(filename: string, bytes: Uint8Array): string {
  // Fast FNV-1a over sampled chunks + byteLength + normalized filename
  let hash = 0x811c9dc5;
  const len = bytes.byteLength;
  const step = Math.max(1, Math.floor(len / 4096));
  for (let i = 0; i < len; i += step) {
    hash ^= bytes[i];
    hash = Math.imul(hash, 0x01000193);
  }
  const cleanName = filename.trim().toLowerCase() || 'document.pdf';
  return `${cleanName}::${len}::${(hash >>> 0).toString(16).padStart(8, '0')}`;
}

export function generateShortCommitId(): string {
  const rand = Math.floor(Math.random() * 0xffffffff) >>> 0;
  const timePart = (Date.now() & 0xfffff) >>> 0;
  return ((rand ^ timePart) >>> 0).toString(16).padStart(7, '0').slice(0, 7);
}

export function cloneAnnotations(list: PdfPageAnnotation[]): PdfPageAnnotation[] {
  return list.map((item) => ({ ...item }));
}

export function annotationsEqual(a: PdfPageAnnotation[], b: PdfPageAnnotation[]): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    const left = a[i];
    const right = b[i];
    if (left.id !== right.id || left.type !== right.type) return false;
    if (JSON.stringify(left) !== JSON.stringify(right)) return false;
  }
  return true;
}

function summarizeAnnotationTarget(annot: PdfPageAnnotation): string {
  const pageLabel = `p.${annot.pageIndex + 1}`;
  if (annot.type === 'replace-text') {
    const preview = annot.text.trim();
    if (!preview) return `erased text (${pageLabel})`;
    const short = preview.length > 24 ? `${preview.slice(0, 24)}…` : preview;
    return `text "${short}" (${pageLabel})`;
  }
  if (annot.type === 'add-text') {
    const preview = annot.text.trim();
    const short = preview.length > 24 ? `${preview.slice(0, 24)}…` : preview || 'empty box';
    return `text box "${short}" (${pageLabel})`;
  }
  if (annot.type === 'image') {
    if (annot.deleted) return `deleted ${annot.label ?? 'image'} (${pageLabel})`;
    return `${annot.label ?? 'image'} (${pageLabel})`;
  }
  if (annot.type === 'shape') {
    return `${annot.kind} icon (${pageLabel})`;
  }
  if (annot.type === 'whiteout') {
    return `erase mask (${pageLabel})`;
  }
  return `highlight (${pageLabel})`;
}

export function computeCommitDiff(
  prev: PdfPageAnnotation[],
  next: PdfPageAnnotation[]
): CommitDiffReport {
  const prevById = new Map(prev.map((a) => [a.id, a]));
  const nextById = new Map(next.map((a) => [a.id, a]));
  const items: CommitDiffItem[] = [];
  let added = 0;
  let modified = 0;
  let removed = 0;

  for (const item of next) {
    const old = prevById.get(item.id);
    if (!old) {
      added++;
      items.push({
        kind: 'added',
        annotationId: item.id,
        pageIndex: item.pageIndex,
        summary: `Added ${summarizeAnnotationTarget(item)}`,
      });
    } else if (JSON.stringify(old) !== JSON.stringify(item)) {
      modified++;
      let detail = `Updated ${summarizeAnnotationTarget(item)}`;
      if (item.type === 'replace-text' && old.type === 'replace-text') {
        if (item.text.trim().length === 0 && old.text.trim().length > 0) {
          detail = `Erased text on p.${item.pageIndex + 1}`;
        } else if (item.text !== old.text) {
          detail = `Edited ${summarizeAnnotationTarget(item)}`;
        } else if (item.xPt !== old.xPt || item.yPt !== old.yPt || item.widthPt !== old.widthPt) {
          detail = `Moved/resized text on p.${item.pageIndex + 1}`;
        } else {
          detail = `Restyled ${summarizeAnnotationTarget(item)}`;
        }
      } else if (item.type === 'image' && old.type === 'image') {
        if (item.deleted && !old.deleted) {
          detail = `Deleted ${item.label ?? 'graphic'} on p.${item.pageIndex + 1}`;
        } else if (item.src !== old.src) {
          detail = `Replaced image on p.${item.pageIndex + 1}`;
        } else {
          detail = `Moved/resized ${item.label ?? 'image'} on p.${item.pageIndex + 1}`;
        }
      } else if (item.xPt !== old.xPt || item.yPt !== old.yPt) {
        detail = `Moved ${summarizeAnnotationTarget(item)}`;
      }
      items.push({
        kind: 'modified',
        annotationId: item.id,
        pageIndex: item.pageIndex,
        summary: detail,
      });
    }
  }

  for (const old of prev) {
    if (!nextById.has(old.id)) {
      removed++;
      items.push({
        kind: 'removed',
        annotationId: old.id,
        pageIndex: old.pageIndex,
        summary: `Removed ${summarizeAnnotationTarget(old)}`,
      });
    }
  }

  return {
    stats: {
      added,
      modified,
      removed,
      totalEdits: next.length,
    },
    items,
  };
}

export function describeAnnotationChange(
  prev: PdfPageAnnotation[],
  next: PdfPageAnnotation[]
): string {
  const diff = computeCommitDiff(prev, next);
  if (diff.items.length === 0) return 'Checkpoint';
  if (diff.items.length === 1) return diff.items[0].summary;
  const parts: string[] = [];
  if (diff.stats.added > 0) parts.push(`${diff.stats.added} added`);
  if (diff.stats.modified > 0) parts.push(`${diff.stats.modified} updated`);
  if (diff.stats.removed > 0) parts.push(`${diff.stats.removed} removed`);
  const pages = Array.from(new Set(diff.items.map((i) => i.pageIndex + 1))).sort((a, b) => a - b);
  const pageText =
    pages.length === 1
      ? `on p.${pages[0]}`
      : pages.length <= 3
      ? `on p.${pages.join(', ')}`
      : `across ${pages.length} pages`;
  return `${parts.join(', ')} ${pageText}`;
}

export function createInitialHistoryRecord(
  fileKey: string,
  filename: string
): FileEditHistoryRecord {
  const rootId = generateShortCommitId();
  const rootCommit: FileHistoryCommit = {
    id: rootId,
    parentId: null,
    message: 'Initial document',
    timestamp: Date.now(),
    annotations: [],
    activePageIndex: 0,
    isAuto: false,
    stats: {
      added: 0,
      modified: 0,
      removed: 0,
      totalEdits: 0,
    },
  };
  return {
    fileKey,
    filename,
    headCommitId: rootId,
    commits: [rootCommit],
    updatedAt: rootCommit.timestamp,
  };
}

export function appendHistoryCommit(
  record: FileEditHistoryRecord,
  options: {
    annotations: PdfPageAnnotation[];
    activePageIndex: number;
    message?: string;
    isAuto?: boolean;
  }
): { record: FileEditHistoryRecord; commit: FileHistoryCommit | null } {
  const head = record.commits.find((c) => c.id === record.headCommitId) ?? record.commits[0] ?? null;
  const baseAnnotations = head ? head.annotations : [];
  if (annotationsEqual(baseAnnotations, options.annotations) && head) {
    return { record, commit: null };
  }
  const diff = computeCommitDiff(baseAnnotations, options.annotations);
  const commitMessage =
    options.message?.trim() || describeAnnotationChange(baseAnnotations, options.annotations);
  const newCommit: FileHistoryCommit = {
    id: generateShortCommitId(),
    parentId: head?.id ?? null,
    message: commitMessage,
    timestamp: Date.now(),
    annotations: cloneAnnotations(options.annotations),
    activePageIndex: options.activePageIndex,
    isAuto: Boolean(options.isAuto),
    stats: diff.stats,
  };
  // Keep up to 80 commits per file so IndexedDB stays fast and compact
  const trimmed = [...record.commits, newCommit];
  const commits =
    trimmed.length > 80 ? [trimmed[0], ...trimmed.slice(-(80 - 1))] : trimmed;

  return {
    record: {
      ...record,
      headCommitId: newCommit.id,
      commits,
      updatedAt: newCommit.timestamp,
    },
    commit: newCommit,
  };
}

export function checkoutHistoryCommit(
  record: FileEditHistoryRecord,
  commitId: string
): { record: FileEditHistoryRecord; commit: FileHistoryCommit } | null {
  const target = record.commits.find((c) => c.id === commitId);
  if (!target) return null;
  return {
    record: {
      ...record,
      headCommitId: target.id,
      updatedAt: Date.now(),
    },
    commit: {
      ...target,
      annotations: cloneAnnotations(target.annotations),
    },
  };
}
