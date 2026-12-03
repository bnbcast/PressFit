import { useMemo, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronRight,
  Eye,
  GitBranch,
  GitCommitHorizontal,
  History,
  RotateCcw,
  X,
} from 'lucide-react';
import type { FileEditHistoryRecord, PdfPageAnnotation } from '../../types/editor';
import { computeCommitDiff, describeAnnotationChange } from '../../utils/editorGitHistory';

interface GitHistoryPanelProps {
  record: FileEditHistoryRecord;
  workingAnnotations: PdfPageAnnotation[];
  autoCommitEnabled: boolean;
  isFullscreen?: boolean;
  previewCommitId?: string | null;
  onToggleAutoCommit: () => void;
  onCommit: (message: string) => void;
  onPreviewCommit?: (commitId: string | null) => void;
  onCheckout: (commitId: string) => void;
  onResetToInitial: () => void;
  onClose: () => void;
}

function formatCommitTime(ts: number): string {
  const diffSec = Math.max(0, Math.round((Date.now() - ts) / 1000));
  if (diffSec < 10) return 'Just now';
  if (diffSec < 60) return `${diffSec}s ago`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  return new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

export function GitHistoryPanel({
  record,
  workingAnnotations,
  autoCommitEnabled,
  isFullscreen = false,
  previewCommitId = null,
  onToggleAutoCommit,
  onCommit,
  onPreviewCommit,
  onCheckout,
  onResetToInitial,
  onClose,
}: GitHistoryPanelProps) {
  const [commitMessage, setCommitMessage] = useState('');
  const [expandedCommitId, setExpandedCommitId] = useState<string | null>(null);

  const headCommit = useMemo(
    () => record.commits.find((c) => c.id === record.headCommitId) ?? record.commits[0] ?? null,
    [record.commits, record.headCommitId]
  );

  const workingDiff = useMemo(
    () => computeCommitDiff(headCommit?.annotations ?? [], workingAnnotations),
    [headCommit, workingAnnotations]
  );

  const hasUncommittedChanges = workingDiff.items.length > 0;
  const suggestedPlaceholder = useMemo(
    () =>
      hasUncommittedChanges
        ? describeAnnotationChange(headCommit?.annotations ?? [], workingAnnotations)
        : 'Optional checkpoint note…',
    [hasUncommittedChanges, headCommit, workingAnnotations]
  );

  const orderedCommits = useMemo(() => [...record.commits].reverse(), [record.commits]);
  const initialCommit = record.commits[0] ?? null;
  const isAtInitial =
    Boolean(initialCommit) &&
    !hasUncommittedChanges &&
    record.headCommitId === initialCommit?.id;

  const handleSubmitCommit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!hasUncommittedChanges) return;
    onCommit(commitMessage.trim());
    setCommitMessage('');
  };

  return (
    <aside
      aria-label="Git-style file edit history"
      data-testid="pdf-git-history-panel"
      className={`flex flex-col overflow-hidden rounded-xl border border-[#E4E7EC] bg-white lg:sticky lg:self-start ${
        isFullscreen
          ? 'lg:top-[64px] lg:max-h-[calc(100vh-96px)]'
          : 'lg:top-[76px] lg:max-h-[calc(100vh-148px)]'
      }`}
    >
      {/* Header */}
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-[#ECEEF2] px-3.5 py-2.5">
        <div className="flex items-center gap-2 min-w-0">
          <History className="h-4 w-4 shrink-0 text-[#1D4ED8]" aria-hidden="true" />
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <h2 className="font-display text-xs font-semibold text-[#111827]">
                Edit History
              </h2>
              <span className="inline-flex items-center gap-0.5 rounded bg-[#EFF6FF] px-1.5 py-0.5 font-mono text-[10px] font-medium text-[#1D4ED8]">
                <GitBranch className="h-2.5 w-2.5" aria-hidden="true" />
                main
              </span>
            </div>
            <p className="truncate font-mono text-[10px] text-[#6B7280] tabular-nums">
              HEAD #{record.headCommitId ?? 'initial'} · {record.commits.length}{' '}
              {record.commits.length === 1 ? 'commit' : 'commits'}
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close edit history"
          className="rounded-md p-1 text-[#6B7280] hover:bg-[#F3F4F6] hover:text-[#111827]"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>

      {/* Working Tree Status + Checkpoint Commit Form */}
      <div className="shrink-0 border-b border-[#ECEEF2] bg-[#F9FAFB] px-3.5 py-2.5 space-y-2">
        <div className="flex items-center justify-between gap-2 text-[11px]">
          {hasUncommittedChanges ? (
            <span className="font-medium text-[#B45309]">
              Uncommitted changes (
              <span className="font-mono tabular-nums">
                +{workingDiff.stats.added} ~{workingDiff.stats.modified} -{workingDiff.stats.removed}
              </span>
              )
            </span>
          ) : (
            <span className="inline-flex items-center gap-1 font-medium text-[#15803D]">
              <Check className="h-3 w-3" aria-hidden="true" />
              Clean working tree
            </span>
          )}
        </div>

        <form onSubmit={handleSubmitCommit} className="flex items-center gap-1.5">
          <input
            type="text"
            value={commitMessage}
            onChange={(e) => setCommitMessage(e.target.value)}
            placeholder={suggestedPlaceholder}
            disabled={!hasUncommittedChanges}
            data-testid="pdf-git-commit-input"
            className="h-7 min-w-0 flex-1 rounded-md border border-[#D0D5DD] bg-white px-2 text-xs text-[#111827] placeholder:text-[#9CA3AF] focus:border-[#1D4ED8] focus:outline-none disabled:bg-[#F3F4F6] disabled:text-[#9CA3AF]"
          />
          <button
            type="submit"
            disabled={!hasUncommittedChanges}
            data-testid="pdf-git-commit-btn"
            title="Create named checkpoint commit (Ctrl+Shift+S)"
            className="inline-flex h-7 shrink-0 items-center gap-1 rounded-md bg-[#1D4ED8] px-2.5 text-[11px] font-semibold text-white hover:bg-[#1E40AF] disabled:cursor-not-allowed disabled:bg-[#CBD5E1] disabled:text-[#64748B]"
          >
            <GitCommitHorizontal className="h-3 w-3" aria-hidden="true" />
            <span>Commit</span>
          </button>
        </form>

        <div className="flex items-center justify-between gap-2 pt-0.5 text-[11px]">
          <label className="inline-flex cursor-pointer items-center gap-1.5 text-[#4B5563]">
            <input
              type="checkbox"
              checked={autoCommitEnabled}
              onChange={onToggleAutoCommit}
              className="h-3.5 w-3.5 rounded border-[#D0D5DD] accent-[#1D4ED8]"
            />
            <span>Auto-checkpoint edits</span>
          </label>
          {!isAtInitial && initialCommit && (
            <button
              type="button"
              onClick={onResetToInitial}
              className="inline-flex items-center gap-1 text-[11px] font-medium text-[#4B5563] hover:text-[#B91C1C]"
              title="Revert working page to original unedited PDF"
            >
              <RotateCcw className="h-3 w-3" aria-hidden="true" />
              <span>Original</span>
            </button>
          )}
        </div>
      </div>

      {/* Active Preview Notice inside History Rail */}
      {previewCommitId && (
        <div className="shrink-0 flex items-center justify-between gap-2 border-b border-amber-200 bg-amber-50 px-3.5 py-2 text-[11px] text-[#92400E]">
          <span className="truncate font-medium">
            Previewing #{previewCommitId}
          </span>
          {onPreviewCommit && (
            <button
              type="button"
              onClick={() => onPreviewCommit(null)}
              className="shrink-0 rounded border border-amber-300 bg-white px-2 py-0.5 text-[10px] font-semibold text-[#92400E] hover:bg-amber-100"
            >
              Exit Preview
            </button>
          )}
        </div>
      )}

      {/* Git Commit Graph List */}
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 py-2.5 space-y-2 max-h-[380px] lg:max-h-none">
        {orderedCommits.map((commit, idx) => {
          const isHead = commit.id === record.headCommitId;
          const isPreviewing = previewCommitId === commit.id;
          const parent = commit.parentId
            ? record.commits.find((c) => c.id === commit.parentId) ?? null
            : null;
          const diffVsParent = computeCommitDiff(
            parent?.annotations ?? [],
            commit.annotations
          );
          const isExpanded = expandedCommitId === commit.id;
          const canCheckout = !isHead || hasUncommittedChanges;

          return (
            <div
              key={commit.id}
              role={onPreviewCommit ? 'button' : undefined}
              tabIndex={onPreviewCommit ? 0 : undefined}
              onClick={() => onPreviewCommit?.(isPreviewing ? null : commit.id)}
              onKeyDown={(e) => {
                if (!onPreviewCommit) return;
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  onPreviewCommit(isPreviewing ? null : commit.id);
                }
              }}
              data-testid={`git-commit-${commit.id}`}
              title={
                onPreviewCommit
                  ? isPreviewing
                    ? 'Click to exit preview and return to live edits'
                    : 'Click to preview this version on the PDF page'
                  : undefined
              }
              className={`relative rounded-lg border p-2.5 transition-colors ${
                onPreviewCommit ? 'cursor-pointer' : ''
              } ${
                isPreviewing
                  ? 'border-[#D97706] bg-amber-50/80 ring-1 ring-[#D97706]/30'
                  : isHead
                  ? 'border-[#1D4ED8]/50 bg-[#EFF6FF]/60 hover:border-[#1D4ED8]'
                  : 'border-[#E4E7EC] bg-white hover:border-[#1D4ED8]/50 hover:bg-[#F9FAFB]'
              }`}
            >
              {idx < orderedCommits.length - 1 && (
                <span
                  aria-hidden="true"
                  className="absolute -bottom-2.5 left-4 h-2.5 w-px bg-[#D0D5DD]"
                />
              )}

              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span
                      className={`h-2 w-2 shrink-0 rounded-full ${
                        isHead ? 'bg-[#1D4ED8]' : 'bg-[#94A3B8]'
                      }`}
                      aria-hidden="true"
                    />
                    <span className="font-mono text-[10px] font-semibold text-[#4B5563]">
                      #{commit.id}
                    </span>
                    {isHead && (
                      <span className="rounded bg-[#1D4ED8] px-1 py-0.5 font-mono text-[9px] font-semibold text-white">
                        HEAD
                      </span>
                    )}
                    {isPreviewing && (
                      <span className="rounded bg-[#D97706] px-1 py-0.5 font-mono text-[9px] font-semibold text-white">
                        PREVIEW
                      </span>
                    )}
                    <span className="rounded bg-[#F3F4F6] px-1 py-0.5 text-[9px] font-medium text-[#4B5563]">
                      {commit.parentId === null
                        ? 'Root'
                        : commit.isAuto
                        ? 'Auto'
                        : 'Manual'}
                    </span>
                    <span className="ml-auto font-mono text-[10px] text-[#6B7280] tabular-nums">
                      {formatCommitTime(commit.timestamp)}
                    </span>
                  </div>

                  <p className="mt-1 text-xs font-medium leading-snug text-[#111827] break-words">
                    {commit.message}
                  </p>

                  <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2">
                    <span className="font-mono text-[10px] text-[#6B7280] tabular-nums">
                      {commit.parentId === null ? (
                        '0 edits'
                      ) : (
                        <>
                          <span className="text-[#15803D]">+{commit.stats.added}</span>{' '}
                          <span className="text-[#B45309]">~{commit.stats.modified}</span>{' '}
                          <span className="text-[#B91C1C]">-{commit.stats.removed}</span>
                          {' · '}
                          {commit.stats.totalEdits} total
                        </>
                      )}
                    </span>

                    <div
                      className="flex items-center gap-1"
                      onClick={(e) => e.stopPropagation()}
                    >
                      {onPreviewCommit && (
                        <button
                          type="button"
                          onClick={() => onPreviewCommit(isPreviewing ? null : commit.id)}
                          data-testid={`git-preview-${commit.id}`}
                          className={`inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 text-[10px] font-medium ${
                            isPreviewing
                              ? 'bg-[#D97706] text-white'
                              : 'text-[#4B5563] hover:bg-[#F3F4F6] hover:text-[#111827]'
                          }`}
                        >
                          <Eye className="h-3 w-3" aria-hidden="true" />
                          <span>{isPreviewing ? 'Live' : 'Preview'}</span>
                        </button>
                      )}
                      {diffVsParent.items.length > 0 && (
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedCommitId((curr) =>
                              curr === commit.id ? null : commit.id
                            )
                          }
                          className="inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 text-[10px] font-medium text-[#4B5563] hover:bg-[#F3F4F6] hover:text-[#111827]"
                        >
                          {isExpanded ? (
                            <ChevronDown className="h-3 w-3" />
                          ) : (
                            <ChevronRight className="h-3 w-3" />
                          )}
                          <span>Diff</span>
                        </button>
                      )}
                      {canCheckout && (
                        <button
                          type="button"
                          onClick={() => onCheckout(commit.id)}
                          data-testid={`git-checkout-${commit.id}`}
                          className="rounded border border-[#D0D5DD] bg-white px-2 py-0.5 text-[10px] font-semibold text-[#111827] hover:border-[#1D4ED8] hover:text-[#1D4ED8]"
                        >
                          {isHead ? 'Discard changes' : 'Restore'}
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              </div>

              {isExpanded && diffVsParent.items.length > 0 && (
                <ul className="mt-2 space-y-1 border-t border-[#ECEEF2] pt-2 font-mono text-[10px]">
                  {diffVsParent.items.map((d, dIdx) => (
                    <li
                      key={`${d.annotationId}-${dIdx}`}
                      className={`truncate ${
                        d.kind === 'added'
                          ? 'text-[#15803D]'
                          : d.kind === 'removed'
                          ? 'text-[#B91C1C]'
                          : 'text-[#B45309]'
                      }`}
                      title={d.summary}
                    >
                      {d.kind === 'added' ? '+ ' : d.kind === 'removed' ? '- ' : '~ '}
                      {d.summary}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          );
        })}
      </div>
    </aside>
  );
}
