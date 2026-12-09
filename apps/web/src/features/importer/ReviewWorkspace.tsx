import * as React from 'react';
import { Link } from 'react-router-dom';
import type {
  AnswerKey,
  BoundingBox,
  DifficultyLevel,
  ExtractedQuestionDraft,
  ImportFile,
  ImportMergeStrategy,
  QuestionBank,
  QuestionOption,
  QuestionType,
  ReviewStatus,
} from '@quizpilot/shared';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCheck,
  Edit3,
  Eye,
  FileWarning,
  Layers,
  Plus,
  Save,
  Split,
  Trash2,
  X,
} from 'lucide-react';
import { MathText } from '../../components/MathText.js';
import {
  Alert,
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Input,
  Label,
  Textarea,
} from '../../components/ui/index.js';
import {
  importerApi,
  type FinalizeBatchResponse,
} from './api.js';
import {
  PageCropper,
  type LocalSourceFileContext,
} from './PageCropper.js';
import type { ImportWorkerClient } from './workerClient.js';

export interface ReviewDraftItem extends ExtractedQuestionDraft {
  reviewStatus: ReviewStatus;
}

export interface ReviewWorkspaceProps {
  batchId: string;
  files: ImportFile[];
  localFilesById: Record<string, LocalSourceFileContext>;
  drafts: ReviewDraftItem[];
  onChangeDrafts: React.Dispatch<React.SetStateAction<ReviewDraftItem[]>>;
  mergeStrategy: ImportMergeStrategy;
  onChangeMergeStrategy: (strategy: ImportMergeStrategy) => void;
  workerClient: ImportWorkerClient;
  onFinalized: (result: FinalizeBatchResponse) => void;
}

type ReviewFilter =
  | 'all'
  | 'pending'
  | 'warnings'
  | 'missing_key'
  | 'approved'
  | 'rejected';

const WARNING_LABELS: Record<
  string,
  { label: string; variant: 'warning' | 'danger' | 'indigo' }
> = {
  missing_answer_key: { label: 'Missing Answer Key', variant: 'danger' },
  low_confidence: { label: 'Low Confidence', variant: 'warning' },
  multi_column_uncertain: { label: 'Multi-Column Uncertain', variant: 'warning' },
  unparsed_math: { label: 'Unparsed Math', variant: 'indigo' },
};

const OPTION_LETTERS = 'abcdefghijklmnopqrstuvwxyz';

function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return (
    tag === 'INPUT' ||
    tag === 'TEXTAREA' ||
    tag === 'SELECT' ||
    target.isContentEditable
  );
}

function formatAnswerSummary(draft: ReviewDraftItem): string {
  const key = draft.answerKey;
  if (!key) return 'No answer key (requires review)';
  switch (key.type) {
    case 'single_mcq': {
      const idx = draft.options.findIndex((o) => o.id === key.correctOptionId);
      return idx >= 0 ? `Option ${String.fromCharCode(65 + idx)}` : key.correctOptionId;
    }
    case 'multi_mcq': {
      const labels = key.correctOptionIds.map((id) => {
        const idx = draft.options.findIndex((o) => o.id === id);
        return idx >= 0 ? String.fromCharCode(65 + idx) : id;
      });
      return `Options ${labels.join(', ')}`;
    }
    case 'true_false':
      return key.correctBoolean ? 'True' : 'False';
    case 'short_answer':
      return key.acceptedAnswers.join(' | ');
    case 'numeric':
      return `${key.targetValue}${key.tolerance ? ` ± ${key.tolerance}` : ''}${key.unit ? ` ${key.unit}` : ''}`;
  }
}

export function ReviewWorkspace({
  batchId,
  files,
  localFilesById,
  drafts,
  onChangeDrafts,
  mergeStrategy,
  onChangeMergeStrategy,
  workerClient,
  onFinalized,
}: ReviewWorkspaceProps): React.ReactElement {
  const [filter, setFilter] = React.useState<ReviewFilter>('all');
  const [fileFilter, setFileFilter] = React.useState<string>('all');
  const [activeTempId, setActiveTempId] = React.useState<string | null>(
    drafts[0]?.tempId ?? null
  );
  const [selectedIds, setSelectedIds] = React.useState<Set<string>>(new Set());
  const [editing, setEditing] = React.useState(false);

  const [banks, setBanks] = React.useState<QuestionBank[]>([]);
  const [targetBankId, setTargetBankId] = React.useState<string>('');
  const [newBankTitle, setNewBankTitle] = React.useState<string>('');
  const [finalizing, setFinalizing] = React.useState(false);
  const [finalizeError, setFinalizeError] = React.useState<string | null>(null);
  const [finalizeSuccess, setFinalizeSuccess] =
    React.useState<FinalizeBatchResponse | null>(null);

  React.useEffect(() => {
    void importerApi.listBanks().then(setBanks);
  }, []);

  const fileMap = React.useMemo(() => {
    const m = new Map<string, ImportFile>();
    for (const f of files) m.set(f.id, f);
    return m;
  }, [files]);

  const filteredDrafts = React.useMemo(() => {
    return drafts.filter((d) => {
      if (fileFilter !== 'all' && d.sourceFileId !== fileFilter) return false;
      switch (filter) {
        case 'pending':
          return d.reviewStatus === 'pending';
        case 'warnings':
          return d.warnings.length > 0;
        case 'missing_key':
          return d.warnings.includes('missing_answer_key') || d.answerKey === null;
        case 'approved':
          return d.reviewStatus === 'approved';
        case 'rejected':
          return d.reviewStatus === 'rejected';
        default:
          return true;
      }
    });
  }, [drafts, filter, fileFilter]);

  React.useEffect(() => {
    if (filteredDrafts.length === 0) {
      setActiveTempId(null);
      return;
    }
    if (!activeTempId || !filteredDrafts.some((d) => d.tempId === activeTempId)) {
      setActiveTempId(filteredDrafts[0]!.tempId);
    }
  }, [filteredDrafts, activeTempId]);

  const activeIndex = React.useMemo(
    () => filteredDrafts.findIndex((d) => d.tempId === activeTempId),
    [filteredDrafts, activeTempId]
  );
  const activeDraft = activeIndex >= 0 ? filteredDrafts[activeIndex]! : null;

  const counts = React.useMemo(() => {
    let approved = 0;
    let pending = 0;
    let rejected = 0;
    let missingKey = 0;
    let withWarnings = 0;
    for (const d of drafts) {
      if (d.reviewStatus === 'approved') approved++;
      else if (d.reviewStatus === 'rejected') rejected++;
      else pending++;
      if (d.answerKey === null || d.warnings.includes('missing_answer_key')) {
        missingKey++;
      }
      if (d.warnings.length > 0) withWarnings++;
    }
    return { approved, pending, rejected, missingKey, withWarnings };
  }, [drafts]);

  const updateDraftById = React.useCallback(
    (tempId: string, updater: (prev: ReviewDraftItem) => ReviewDraftItem) => {
      onChangeDrafts((prev) =>
        prev.map((d) => (d.tempId === tempId ? updater(d) : d))
      );
    },
    [onChangeDrafts]
  );

  const moveRelative = React.useCallback(
    (delta: number) => {
      if (filteredDrafts.length === 0) return;
      const cur = activeIndex < 0 ? 0 : activeIndex;
      const nextIdx = Math.max(0, Math.min(filteredDrafts.length - 1, cur + delta));
      setActiveTempId(filteredDrafts[nextIdx]!.tempId);
    },
    [filteredDrafts, activeIndex]
  );

  const setStatusAndAdvance = React.useCallback(
    (tempId: string, status: ReviewStatus) => {
      updateDraftById(tempId, (d) => ({ ...d, reviewStatus: status }));
      setEditing(false);
      if (filteredDrafts.length > 1 && activeIndex >= 0) {
        const nextCandidate =
          filteredDrafts[activeIndex + 1] ?? filteredDrafts[activeIndex - 1];
        if (nextCandidate && nextCandidate.tempId !== tempId) {
          setActiveTempId(nextCandidate.tempId);
        }
      }
    },
    [updateDraftById, filteredDrafts, activeIndex]
  );

  // Keyboard-driven review shortcuts: A approve, E edit, R reject, Arrow keys navigate
  React.useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (isTypingTarget(e.target)) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (!activeDraft) return;

      const key = e.key.toLowerCase();
      if (key === 'a') {
        e.preventDefault();
        setStatusAndAdvance(activeDraft.tempId, 'approved');
      } else if (key === 'r') {
        e.preventDefault();
        setStatusAndAdvance(activeDraft.tempId, 'rejected');
      } else if (key === 'e') {
        e.preventDefault();
        setEditing((prev) => !prev);
      } else if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
        e.preventDefault();
        moveRelative(1);
      } else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
        e.preventDefault();
        moveRelative(-1);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeDraft, setStatusAndAdvance, moveRelative]);

  const handleBulkApproveClean = () => {
    onChangeDrafts((prev) =>
      prev.map((d) => {
        if (d.reviewStatus === 'rejected') return d;
        const hasCritical =
          d.answerKey === null ||
          d.warnings.includes('missing_answer_key') ||
          d.warnings.includes('unparsed_math') ||
          d.warnings.includes('low_confidence');
        if (hasCritical) return d;
        return { ...d, reviewStatus: 'approved' };
      })
    );
  };

  const handleBulkSelectedStatus = (status: ReviewStatus) => {
    if (selectedIds.size === 0) return;
    onChangeDrafts((prev) =>
      prev.map((d) =>
        selectedIds.has(d.tempId) ? { ...d, reviewStatus: status } : d
      )
    );
    setSelectedIds(new Set());
  };

  const toggleSelectAllVisible = () => {
    if (
      filteredDrafts.length > 0 &&
      filteredDrafts.every((d) => selectedIds.has(d.tempId))
    ) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(filteredDrafts.map((d) => d.tempId)));
    }
  };

  const handleTypeChange = (draft: ReviewDraftItem, nextType: QuestionType) => {
    let nextOptions = draft.options;
    let nextKey: AnswerKey | null = null;
    let nextRules = draft.shortAnswerRules;

    if (nextType === 'single_mcq' || nextType === 'multi_mcq') {
      if (nextOptions.length < 2) {
        nextOptions = [
          { id: 'a', textMd: 'Option A' },
          { id: 'b', textMd: 'Option B' },
          { id: 'c', textMd: 'Option C' },
          { id: 'd', textMd: 'Option D' },
        ];
      }
      if (nextType === 'single_mcq') {
        nextKey = { type: 'single_mcq', correctOptionId: nextOptions[0]!.id };
      } else {
        nextKey = { type: 'multi_mcq', correctOptionIds: [nextOptions[0]!.id] };
      }
      nextRules = null;
    } else if (nextType === 'true_false') {
      nextOptions = [];
      nextKey = { type: 'true_false', correctBoolean: true };
      nextRules = null;
    } else if (nextType === 'numeric') {
      nextOptions = [];
      nextKey = { type: 'numeric', targetValue: 0, tolerance: 0, unit: null };
      nextRules = null;
    } else {
      nextOptions = [];
      nextKey = draft.answerKey?.type === 'short_answer' ? draft.answerKey : null;
    }

    updateDraftById(draft.tempId, (prev) => ({
      ...prev,
      type: nextType,
      options: nextOptions,
      answerKey: nextKey,
      shortAnswerRules: nextRules,
      warnings: nextKey
        ? prev.warnings.filter((w) => w !== 'missing_answer_key')
        : prev.warnings,
    }));
  };

  const handleAnswerKeyUpdate = (draft: ReviewDraftItem, nextKey: AnswerKey | null) => {
    updateDraftById(draft.tempId, (prev) => {
      const nextWarnings = nextKey
        ? prev.warnings.filter((w) => w !== 'missing_answer_key')
        : Array.from(new Set([...prev.warnings, 'missing_answer_key']));
      const nextRules =
        nextKey?.type === 'short_answer'
          ? {
              acceptedAnswers: nextKey.acceptedAnswers,
              caseSensitive: prev.shortAnswerRules?.caseSensitive ?? false,
              trimWhitespace: prev.shortAnswerRules?.trimWhitespace ?? true,
              normalizeWhitespace: prev.shortAnswerRules?.normalizeWhitespace ?? true,
            }
          : prev.shortAnswerRules;
      return {
        ...prev,
        answerKey: nextKey,
        shortAnswerRules: nextRules,
        warnings: nextWarnings,
      };
    });
  };

  const handleFinalize = async () => {
    const approvedDrafts = drafts.filter((d) => d.reviewStatus === 'approved');
    if (approvedDrafts.length === 0) return;

    setFinalizing(true);
    setFinalizeError(null);
    try {
      const res = await importerApi.finalizeBatch(batchId, {
        targetBankId:
          mergeStrategy === 'combined' && targetBankId ? targetBankId : null,
        newBankTitle: newBankTitle.trim() || undefined,
        mergeStrategy,
        drafts: drafts.map((d) => ({
          ...d,
          approved: d.reviewStatus === 'approved',
        })),
      });
      setFinalizeSuccess(res);
      onFinalized(res);
    } catch (err) {
      setFinalizeError(
        err instanceof Error ? err.message : 'Failed to commit approved drafts.'
      );
    } finally {
      setFinalizing(false);
    }
  };

  const activeSourceFile = activeDraft
    ? localFilesById[activeDraft.sourceFileId] ?? null
    : null;

  return (
    <div className="space-y-4">
      {/* Mandatory Review Header & Keyboard Shortcuts */}
      <Card>
        <CardContent className="pt-4 pb-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant="navy">Mandatory Human Review</Badge>
              <Badge variant="success">{counts.approved} Approved</Badge>
              <Badge variant="default">{counts.pending} Pending</Badge>
              <Badge variant="outline">{counts.rejected} Rejected</Badge>
              {counts.missingKey > 0 ? (
                <Badge variant="danger">
                  <AlertTriangle className="h-3 w-3" />
                  {counts.missingKey} Missing Key
                </Badge>
              ) : null}
            </div>

            <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-slate-600">
              <span className="rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 font-mono">
                A
              </span>
              <span>Approve</span>
              <span className="rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 font-mono ml-1.5">
                E
              </span>
              <span>Edit</span>
              <span className="rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 font-mono ml-1.5">
                R
              </span>
              <span>Reject</span>
              <span className="rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 font-mono ml-1.5">
                ← / →
              </span>
              <span>Navigate</span>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100">
            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  ['all', `All (${drafts.length})`],
                  ['pending', `Pending (${counts.pending})`],
                  ['warnings', `Warnings (${counts.withWarnings})`],
                  ['missing_key', `Missing Key (${counts.missingKey})`],
                  ['approved', `Approved (${counts.approved})`],
                  ['rejected', `Rejected (${counts.rejected})`],
                ] as Array<[ReviewFilter, string]>
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setFilter(key)}
                  className={
                    filter === key
                      ? 'rounded-lg bg-indigo-600 px-2.5 py-1 text-xs font-medium text-white cursor-pointer'
                      : 'rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer'
                  }
                >
                  {label}
                </button>
              ))}

              {files.length > 1 ? (
                <select
                  aria-label="Filter by source file"
                  value={fileFilter}
                  onChange={(e) => setFileFilter(e.target.value)}
                  className="h-7 rounded-lg border border-slate-200 bg-white px-2 text-xs text-slate-700"
                >
                  <option value="all">All files</option>
                  {files.map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.filename}
                    </option>
                  ))}
                </select>
              ) : null}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <Button size="sm" variant="outline" onClick={handleBulkApproveClean}>
                <CheckCheck className="h-3.5 w-3.5 text-emerald-600" />
                Approve Clean Drafts
              </Button>
              {selectedIds.size > 0 ? (
                <>
                  <Button
                    size="sm"
                    variant="primary"
                    onClick={() => handleBulkSelectedStatus('approved')}
                  >
                    Approve ({selectedIds.size})
                  </Button>
                  <Button
                    size="sm"
                    variant="destructive"
                    onClick={() => handleBulkSelectedStatus('rejected')}
                  >
                    Reject ({selectedIds.size})
                  </Button>
                </>
              ) : null}
            </div>
          </div>
        </CardContent>
      </Card>

      {finalizeSuccess ? (
        <Alert variant="success" title="Question Bank Commit Complete">
          <p>
            Committed <strong>{finalizeSuccess.importedCount}</strong> approved
            question(s) with <code>exact</code> provenance across{' '}
            <strong>{finalizeSuccess.banks.length}</strong> bank(s)
            {finalizeSuccess.skippedUnapprovedCount > 0
              ? ` (${finalizeSuccess.skippedUnapprovedCount} unapproved/rejected draft(s) excluded).`
              : '.'}
          </p>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            {finalizeSuccess.banks.map((b) => (
              <Badge key={b.id} variant="success">
                {b.title} ({b.importedCount})
              </Badge>
            ))}
            <Link to="/banks" className="text-xs font-semibold text-indigo-700 underline ml-1">
              Open Question Banks →
            </Link>
          </div>
        </Alert>
      ) : null}

      {finalizeError ? (
        <Alert variant="error" title="Finalization Error">
          {finalizeError}
        </Alert>
      ) : null}

      {/* Main Split Review Workspace */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-start">
        {/* Left: Queue + Active Question Review / Editor */}
        <div className="xl:col-span-7 space-y-4">
          {/* Compact Queue Strip */}
          <Card>
            <CardHeader className="py-3 px-4 flex-row items-center justify-between space-y-0 border-b border-slate-100">
              <div className="flex items-center gap-2">
                <input
                  type="checkbox"
                  aria-label="Select all visible drafts"
                  checked={
                    filteredDrafts.length > 0 &&
                    filteredDrafts.every((d) => selectedIds.has(d.tempId))
                  }
                  onChange={toggleSelectAllVisible}
                  className="rounded border-slate-300 cursor-pointer"
                />
                <CardTitle className="text-sm">
                  Extracted Drafts ({filteredDrafts.length})
                </CardTitle>
              </div>
              <div className="flex items-center gap-1">
                <Button
                  size="sm"
                  variant="outline"
                  disabled={activeIndex <= 0}
                  onClick={() => moveRelative(-1)}
                >
                  <ArrowLeft className="h-3.5 w-3.5" />
                </Button>
                <span className="text-xs text-slate-500 tabular-nums px-1.5">
                  {activeIndex >= 0 ? activeIndex + 1 : 0} / {filteredDrafts.length}
                </span>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={activeIndex < 0 || activeIndex >= filteredDrafts.length - 1}
                  onClick={() => moveRelative(1)}
                >
                  <ArrowRight className="h-3.5 w-3.5" />
                </Button>
              </div>
            </CardHeader>

            <div className="max-h-56 overflow-y-auto divide-y divide-slate-100">
              {filteredDrafts.length === 0 ? (
                <div className="p-6 text-center text-sm text-slate-500">
                  No drafts match this filter.
                </div>
              ) : (
                filteredDrafts.map((draft, idx) => {
                  const isActive = draft.tempId === activeTempId;
                  const srcFile = fileMap.get(draft.sourceFileId);
                  return (
                    <div
                      key={draft.tempId}
                      onClick={() => {
                        setActiveTempId(draft.tempId);
                        setEditing(false);
                      }}
                      className={
                        isActive
                          ? 'flex items-center gap-2.5 px-4 py-2.5 bg-indigo-50/70 cursor-pointer'
                          : 'flex items-center gap-2.5 px-4 py-2.5 hover:bg-slate-50 cursor-pointer'
                      }
                    >
                      <input
                        type="checkbox"
                        aria-label={`Select draft ${idx + 1}`}
                        checked={selectedIds.has(draft.tempId)}
                        onClick={(e) => e.stopPropagation()}
                        onChange={(e) => {
                          setSelectedIds((prev) => {
                            const next = new Set(prev);
                            if (e.target.checked) next.add(draft.tempId);
                            else next.delete(draft.tempId);
                            return next;
                          });
                        }}
                        className="rounded border-slate-300 cursor-pointer"
                      />
                      <span className="text-xs font-mono text-slate-500 w-7 shrink-0">
                        #{idx + 1}
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-xs font-medium text-slate-900">
                          {draft.stemMd}
                        </p>
                        <div className="flex flex-wrap items-center gap-1.5 mt-0.5 text-[11px] text-slate-500">
                          <span>{srcFile?.filename ?? 'File'}</span>
                          {draft.sourcePage ? <span>· p.{draft.sourcePage}</span> : null}
                          <span>· {draft.type}</span>
                          {draft.confidence !== null ? (
                            <span className="tabular-nums">
                              · {Math.round(draft.confidence * 100)}%
                            </span>
                          ) : null}
                        </div>
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        {draft.warnings.includes('missing_answer_key') ? (
                          <Badge variant="danger" className="text-[10px]">
                            No Key
                          </Badge>
                        ) : null}
                        {draft.cropAssetKey ? (
                          <Badge variant="indigo" className="text-[10px]">
                            Crop
                          </Badge>
                        ) : null}
                        <Badge
                          variant={
                            draft.reviewStatus === 'approved'
                              ? 'success'
                              : draft.reviewStatus === 'rejected'
                                ? 'danger'
                                : 'outline'
                          }
                          className="capitalize text-[10px]"
                        >
                          {draft.reviewStatus}
                        </Badge>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </Card>

          {/* Active Draft Inspector & Editor */}
          {activeDraft ? (
            <Card>
              <CardHeader className="border-b border-slate-100 pb-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Badge variant="navy">{activeDraft.type}</Badge>
                    <Badge variant="outline">exact extraction</Badge>
                    {activeDraft.sourcePage ? (
                      <Badge variant="outline">Page {activeDraft.sourcePage}</Badge>
                    ) : null}
                    {activeDraft.confidence !== null ? (
                      <Badge
                        variant={
                          activeDraft.confidence >= 0.75 ? 'success' : 'warning'
                        }
                      >
                        {Math.round(activeDraft.confidence * 100)}% confidence
                      </Badge>
                    ) : null}
                  </div>

                  <div className="flex items-center gap-1.5">
                    <Button
                      size="sm"
                      variant={editing ? 'secondary' : 'outline'}
                      onClick={() => setEditing((v) => !v)}
                    >
                      {editing ? (
                        <>
                          <Eye className="h-3.5 w-3.5" />
                          Preview
                        </>
                      ) : (
                        <>
                          <Edit3 className="h-3.5 w-3.5" />
                          Edit (E)
                        </>
                      )}
                    </Button>
                    <Button
                      size="sm"
                      variant="primary"
                      onClick={() =>
                        setStatusAndAdvance(activeDraft.tempId, 'approved')
                      }
                    >
                      <Check className="h-3.5 w-3.5" />
                      Approve (A)
                    </Button>
                    <Button
                      size="sm"
                      variant="destructive"
                      onClick={() =>
                        setStatusAndAdvance(activeDraft.tempId, 'rejected')
                      }
                    >
                      <X className="h-3.5 w-3.5" />
                      Reject (R)
                    </Button>
                  </div>
                </div>

                {activeDraft.warnings.length > 0 ? (
                  <div className="flex flex-wrap gap-1.5 pt-2">
                    {activeDraft.warnings.map((w) => {
                      const meta = WARNING_LABELS[w] ?? {
                        label: w,
                        variant: 'warning' as const,
                      };
                      return (
                        <Badge key={w} variant={meta.variant}>
                          <FileWarning className="h-3 w-3" />
                          {meta.label}
                        </Badge>
                      );
                    })}
                  </div>
                ) : null}

                {(activeDraft.type === 'single_mcq' ||
                  activeDraft.type === 'multi_mcq') &&
                activeDraft.options.length < 2 ? (
                  <Alert variant="warning" title="Incomplete MCQ Options" className="mt-2">
                    MCQ questions require at least 2 options before finalization. Switch
                    to Edit mode (E) to add options or change the question type.
                  </Alert>
                ) : null}
              </CardHeader>

              <CardContent className="pt-4 space-y-4">
                {editing ? (
                  <div className="space-y-4">
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                      <div>
                        <Label htmlFor="draft-type">Question Type</Label>
                        <select
                          id="draft-type"
                          value={activeDraft.type}
                          onChange={(e) =>
                            handleTypeChange(
                              activeDraft,
                              e.target.value as QuestionType
                            )
                          }
                          className="w-full h-9 rounded-lg border border-slate-300 bg-white px-2.5 text-sm text-slate-900"
                        >
                          <option value="single_mcq">Single MCQ</option>
                          <option value="multi_mcq">Multiple Choice (Multi)</option>
                          <option value="true_false">True / False</option>
                          <option value="short_answer">Short Answer</option>
                          <option value="numeric">Numeric</option>
                        </select>
                      </div>
                      <div>
                        <Label htmlFor="draft-marks">Marks</Label>
                        <Input
                          id="draft-marks"
                          type="number"
                          min={0}
                          step="0.5"
                          value={activeDraft.marks}
                          onChange={(e) =>
                            updateDraftById(activeDraft.tempId, (prev) => ({
                              ...prev,
                              marks: Math.max(0, Number(e.target.value) || 0),
                            }))
                          }
                        />
                      </div>
                      <div>
                        <Label htmlFor="draft-neg-marks">Negative Marks</Label>
                        <Input
                          id="draft-neg-marks"
                          type="number"
                          min={0}
                          step="0.25"
                          value={activeDraft.negativeMarks}
                          onChange={(e) =>
                            updateDraftById(activeDraft.tempId, (prev) => ({
                              ...prev,
                              negativeMarks: Math.max(0, Number(e.target.value) || 0),
                            }))
                          }
                        />
                      </div>
                    </div>

                    <div>
                      <Label htmlFor="draft-stimulus">
                        Shared Passage / Group Stimulus (Optional)
                      </Label>
                      <Textarea
                        id="draft-stimulus"
                        rows={2}
                        value={activeDraft.stimulusMd ?? ''}
                        onChange={(e) =>
                          updateDraftById(activeDraft.tempId, (prev) => ({
                            ...prev,
                            stimulusMd: e.target.value || null,
                            groupTempId:
                              e.target.value.trim().length > 0
                                ? (prev.groupTempId ?? `grp_${prev.tempId}`)
                                : null,
                          }))
                        }
                        placeholder="Shared reading passage or stimulus..."
                      />
                    </div>

                    <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
                      <div>
                        <Label htmlFor="draft-stem">
                          Question Stem (Markdown + KaTeX `$...$`)
                        </Label>
                        <Textarea
                          id="draft-stem"
                          rows={5}
                          value={activeDraft.stemMd}
                          onChange={(e) =>
                            updateDraftById(activeDraft.tempId, (prev) => ({
                              ...prev,
                              stemMd: e.target.value,
                            }))
                          }
                        />
                      </div>
                      <div>
                        <Label>Live MathText Preview</Label>
                        <div className="min-h-[116px] rounded-lg border border-slate-200 bg-slate-50 p-3 text-sm">
                          <MathText content={activeDraft.stemMd} />
                        </div>
                      </div>
                    </div>

                    {activeDraft.type === 'single_mcq' ||
                    activeDraft.type === 'multi_mcq' ? (
                      <div className="space-y-2">
                        <div className="flex items-center justify-between">
                          <Label className="mb-0">Options &amp; Answer Key</Label>
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => {
                              const nextIdx = activeDraft.options.length;
                              const nextId =
                                OPTION_LETTERS[nextIdx] ?? `opt_${nextIdx + 1}`;
                              updateDraftById(activeDraft.tempId, (prev) => ({
                                ...prev,
                                options: [
                                  ...prev.options,
                                  { id: nextId, textMd: `Option ${nextId.toUpperCase()}` },
                                ],
                              }));
                            }}
                          >
                            <Plus className="h-3.5 w-3.5" />
                            Add Option
                          </Button>
                        </div>

                        {activeDraft.options.map((opt: QuestionOption, idx: number) => {
                          const isSelected =
                            activeDraft.answerKey?.type === 'single_mcq'
                              ? activeDraft.answerKey.correctOptionId === opt.id
                              : activeDraft.answerKey?.type === 'multi_mcq'
                                ? activeDraft.answerKey.correctOptionIds.includes(opt.id)
                                : false;

                          return (
                            <div key={opt.id} className="flex items-center gap-2">
                              <input
                                type={
                                  activeDraft.type === 'single_mcq'
                                    ? 'radio'
                                    : 'checkbox'
                                }
                                name={`key-${activeDraft.tempId}`}
                                checked={isSelected}
                                aria-label={`Mark option ${String.fromCharCode(65 + idx)} correct`}
                                onChange={() => {
                                  if (activeDraft.type === 'single_mcq') {
                                    handleAnswerKeyUpdate(activeDraft, {
                                      type: 'single_mcq',
                                      correctOptionId: opt.id,
                                    });
                                  } else {
                                    const current =
                                      activeDraft.answerKey?.type === 'multi_mcq'
                                        ? activeDraft.answerKey.correctOptionIds
                                        : [];
                                    const nextIds = current.includes(opt.id)
                                      ? current.filter((x) => x !== opt.id)
                                      : [...current, opt.id];
                                    handleAnswerKeyUpdate(
                                      activeDraft,
                                      nextIds.length > 0
                                        ? {
                                            type: 'multi_mcq',
                                            correctOptionIds: nextIds,
                                          }
                                        : null
                                    );
                                  }
                                }}
                                className="cursor-pointer"
                              />
                              <span className="w-6 text-xs font-semibold text-slate-600">
                                {String.fromCharCode(65 + idx)})
                              </span>
                              <Input
                                value={opt.textMd}
                                onChange={(e) =>
                                  updateDraftById(activeDraft.tempId, (prev) => ({
                                    ...prev,
                                    options: prev.options.map((o) =>
                                      o.id === opt.id
                                        ? { ...o, textMd: e.target.value }
                                        : o
                                    ),
                                  }))
                                }
                              />
                              <Button
                                size="icon"
                                variant="ghost"
                                aria-label="Delete option"
                                disabled={activeDraft.options.length <= 2}
                                onClick={() =>
                                  updateDraftById(activeDraft.tempId, (prev) => ({
                                    ...prev,
                                    options: prev.options.filter(
                                      (o) => o.id !== opt.id
                                    ),
                                  }))
                                }
                              >
                                <Trash2 className="h-3.5 w-3.5 text-rose-600" />
                              </Button>
                            </div>
                          );
                        })}
                      </div>
                    ) : null}

                    {activeDraft.type === 'true_false' ? (
                      <div>
                        <Label>Correct Boolean Answer</Label>
                        <div className="flex gap-2">
                          {[true, false].map((val) => {
                            const active =
                              activeDraft.answerKey?.type === 'true_false' &&
                              activeDraft.answerKey.correctBoolean === val;
                            return (
                              <Button
                                key={String(val)}
                                size="sm"
                                variant={active ? 'primary' : 'outline'}
                                onClick={() =>
                                  handleAnswerKeyUpdate(activeDraft, {
                                    type: 'true_false',
                                    correctBoolean: val,
                                  })
                                }
                              >
                                {val ? 'True' : 'False'}
                              </Button>
                            );
                          })}
                        </div>
                      </div>
                    ) : null}

                    {activeDraft.type === 'short_answer' ? (
                      <div>
                        <Label htmlFor="draft-sa-keys">
                          Accepted Answers (comma or `|` separated)
                        </Label>
                        <Input
                          id="draft-sa-keys"
                          value={
                            activeDraft.answerKey?.type === 'short_answer'
                              ? activeDraft.answerKey.acceptedAnswers.join(' | ')
                              : ''
                          }
                          onChange={(e) => {
                            const parts = e.target.value
                              .split(/\s*[|,]\s*/)
                              .map((s) => s.trim())
                              .filter(Boolean);
                            handleAnswerKeyUpdate(
                              activeDraft,
                              parts.length > 0
                                ? { type: 'short_answer', acceptedAnswers: parts }
                                : null
                            );
                          }}
                          placeholder="e.g. Au | Gold"
                        />
                      </div>
                    ) : null}

                    {activeDraft.type === 'numeric' ? (
                      <div className="grid grid-cols-3 gap-3">
                        <div>
                          <Label htmlFor="draft-num-val">Target Value</Label>
                          <Input
                            id="draft-num-val"
                            type="number"
                            step="any"
                            value={
                              activeDraft.answerKey?.type === 'numeric'
                                ? activeDraft.answerKey.targetValue
                                : ''
                            }
                            onChange={(e) => {
                              const raw = e.target.value;
                              if (!raw.trim()) {
                                handleAnswerKeyUpdate(activeDraft, null);
                                return;
                              }
                              const num = Number(raw);
                              if (!Number.isFinite(num)) return;
                              const prevTol =
                                activeDraft.answerKey?.type === 'numeric'
                                  ? activeDraft.answerKey.tolerance
                                  : 0;
                              const prevUnit =
                                activeDraft.answerKey?.type === 'numeric'
                                  ? activeDraft.answerKey.unit ?? null
                                  : null;
                              handleAnswerKeyUpdate(activeDraft, {
                                type: 'numeric',
                                targetValue: num,
                                tolerance: prevTol,
                                unit: prevUnit,
                              });
                            }}
                          />
                        </div>
                        <div>
                          <Label htmlFor="draft-num-tol">Tolerance (±)</Label>
                          <Input
                            id="draft-num-tol"
                            type="number"
                            min={0}
                            step="any"
                            value={
                              activeDraft.answerKey?.type === 'numeric'
                                ? activeDraft.answerKey.tolerance
                                : 0
                            }
                            onChange={(e) => {
                              if (activeDraft.answerKey?.type !== 'numeric') return;
                              handleAnswerKeyUpdate(activeDraft, {
                                ...activeDraft.answerKey,
                                tolerance: Math.max(0, Number(e.target.value) || 0),
                              });
                            }}
                          />
                        </div>
                        <div>
                          <Label htmlFor="draft-num-unit">Unit (Optional)</Label>
                          <Input
                            id="draft-num-unit"
                            value={
                              activeDraft.answerKey?.type === 'numeric'
                                ? (activeDraft.answerKey.unit ?? '')
                                : ''
                            }
                            onChange={(e) => {
                              if (activeDraft.answerKey?.type !== 'numeric') return;
                              handleAnswerKeyUpdate(activeDraft, {
                                ...activeDraft.answerKey,
                                unit: e.target.value || null,
                              });
                            }}
                          />
                        </div>
                      </div>
                    ) : null}

                    <div>
                      <Label htmlFor="draft-explanation">Explanation (Optional)</Label>
                      <Textarea
                        id="draft-explanation"
                        rows={2}
                        value={activeDraft.explanationMd ?? ''}
                        onChange={(e) =>
                          updateDraftById(activeDraft.tempId, (prev) => ({
                            ...prev,
                            explanationMd: e.target.value || null,
                          }))
                        }
                      />
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                      <div>
                        <Label htmlFor="draft-diff">Difficulty</Label>
                        <select
                          id="draft-diff"
                          value={activeDraft.difficulty}
                          onChange={(e) =>
                            updateDraftById(activeDraft.tempId, (prev) => ({
                              ...prev,
                              difficulty: e.target.value as DifficultyLevel,
                            }))
                          }
                          className="w-full h-9 rounded-lg border border-slate-300 bg-white px-2.5 text-sm text-slate-900"
                        >
                          <option value="easy">Easy</option>
                          <option value="medium">Medium</option>
                          <option value="hard">Hard</option>
                        </select>
                      </div>
                      <div>
                        <Label htmlFor="draft-subj">Subject</Label>
                        <Input
                          id="draft-subj"
                          value={activeDraft.subject ?? ''}
                          onChange={(e) =>
                            updateDraftById(activeDraft.tempId, (prev) => ({
                              ...prev,
                              subject: e.target.value || null,
                            }))
                          }
                        />
                      </div>
                      <div>
                        <Label htmlFor="draft-topic">Topic</Label>
                        <Input
                          id="draft-topic"
                          value={activeDraft.topic ?? ''}
                          onChange={(e) =>
                            updateDraftById(activeDraft.tempId, (prev) => ({
                              ...prev,
                              topic: e.target.value || null,
                            }))
                          }
                        />
                      </div>
                    </div>
                  </div>
                ) : (
                  /* Preview Mode with MathText */
                  <div className="space-y-4">
                    {activeDraft.stimulusMd ? (
                      <div className="rounded-lg border border-indigo-200 bg-indigo-50/50 p-3 space-y-1">
                        <p className="text-[11px] font-semibold uppercase tracking-wider text-indigo-700">
                          Shared Passage / Stimulus
                        </p>
                        <MathText content={activeDraft.stimulusMd} className="text-sm" />
                      </div>
                    ) : null}

                    <div className="space-y-2">
                      <MathText content={activeDraft.stemMd} className="text-base" />
                    </div>

                    {activeDraft.cropAssetKey ? (
                      <div className="rounded-lg border border-slate-200 bg-slate-50 p-2.5 inline-block">
                        <img
                          src={importerApi.getAssetUrl(activeDraft.cropAssetKey)}
                          alt="Attached question diagram"
                          className="max-h-56 rounded object-contain"
                        />
                      </div>
                    ) : null}

                    {activeDraft.options.length > 0 ? (
                      <div className="space-y-2">
                        {activeDraft.options.map((opt, idx) => {
                          const isCorrect =
                            activeDraft.answerKey?.type === 'single_mcq'
                              ? activeDraft.answerKey.correctOptionId === opt.id
                              : activeDraft.answerKey?.type === 'multi_mcq'
                                ? activeDraft.answerKey.correctOptionIds.includes(
                                    opt.id
                                  )
                                : false;
                          return (
                            <div
                              key={opt.id}
                              className={
                                isCorrect
                                  ? 'flex items-start gap-2.5 rounded-lg border border-emerald-300 bg-emerald-50/60 px-3 py-2'
                                  : 'flex items-start gap-2.5 rounded-lg border border-slate-200 bg-white px-3 py-2'
                              }
                            >
                              <span className="text-xs font-semibold text-slate-600 mt-0.5">
                                {String.fromCharCode(65 + idx)})
                              </span>
                              <div className="flex-1 text-sm">
                                <MathText content={opt.textMd} inline />
                              </div>
                              {isCorrect ? (
                                <Badge variant="success" className="shrink-0">
                                  Key
                                </Badge>
                              ) : null}
                            </div>
                          );
                        })}
                      </div>
                    ) : null}

                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs">
                      <div>
                        <span className="font-medium text-slate-600">Answer Key: </span>
                        <span
                          className={
                            activeDraft.answerKey
                              ? 'font-semibold text-emerald-700'
                              : 'font-semibold text-rose-700'
                          }
                        >
                          {formatAnswerSummary(activeDraft)}
                        </span>
                      </div>
                      <div className="flex items-center gap-3 text-slate-600 tabular-nums">
                        <span>+{activeDraft.marks} marks</span>
                        {activeDraft.negativeMarks > 0 ? (
                          <span>-{activeDraft.negativeMarks} neg</span>
                        ) : null}
                      </div>
                    </div>

                    {activeDraft.explanationMd ? (
                      <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3 space-y-1">
                        <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                          Explanation
                        </p>
                        <MathText
                          content={activeDraft.explanationMd}
                          className="text-sm"
                        />
                      </div>
                    ) : null}
                  </div>
                )}
              </CardContent>
            </Card>
          ) : null}
        </div>

        {/* Right: Sticky Side-by-Side Source Page & Diagram Cropper */}
        <div className="xl:col-span-5 xl:sticky xl:top-20">
          <PageCropper
            batchId={batchId}
            sourceFile={activeSourceFile}
            workerClient={workerClient}
            initialPage={activeDraft?.sourcePage ?? 1}
            cropAssetKey={activeDraft?.cropAssetKey ?? null}
            cropBbox={activeDraft?.cropBbox ?? null}
            onCropAttached={(assetKey, bbox: BoundingBox) => {
              if (!activeDraft) return;
              updateDraftById(activeDraft.tempId, (prev) => ({
                ...prev,
                cropAssetKey: assetKey,
                cropBbox: bbox,
              }));
            }}
            onCropCleared={() => {
              if (!activeDraft) return;
              updateDraftById(activeDraft.tempId, (prev) => ({
                ...prev,
                cropAssetKey: null,
                cropBbox: null,
              }));
            }}
          />
        </div>
      </div>

      {/* Commit / Finalization Bar */}
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base">
            Commit Approved Questions to Question Bank(s)
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <button
              type="button"
              onClick={() => onChangeMergeStrategy('combined')}
              className={
                mergeStrategy === 'combined'
                  ? 'flex items-start gap-3 rounded-xl border-2 border-indigo-600 bg-indigo-50/50 p-3.5 text-left cursor-pointer'
                  : 'flex items-start gap-3 rounded-xl border border-slate-200 bg-white p-3.5 text-left hover:bg-slate-50 cursor-pointer'
              }
            >
              <Layers className="h-5 w-5 text-indigo-600 shrink-0 mt-0.5" />
              <div>
                <p className="text-sm font-semibold text-slate-900">
                  Combined Question Bank
                </p>
                <p className="text-xs text-slate-600 mt-0.5">
                  Merge all approved drafts from this batch into one target bank.
                </p>
              </div>
            </button>

            <button
              type="button"
              onClick={() => onChangeMergeStrategy('separate')}
              className={
                mergeStrategy === 'separate'
                  ? 'flex items-start gap-3 rounded-xl border-2 border-indigo-600 bg-indigo-50/50 p-3.5 text-left cursor-pointer'
                  : 'flex items-start gap-3 rounded-xl border border-slate-200 bg-white p-3.5 text-left hover:bg-slate-50 cursor-pointer'
              }
            >
              <Split className="h-5 w-5 text-indigo-600 shrink-0 mt-0.5" />
              <div>
                <p className="text-sm font-semibold text-slate-900">
                  Separate Bank per File
                </p>
                <p className="text-xs text-slate-600 mt-0.5">
                  Create one dedicated question bank for each uploaded source paper.
                </p>
              </div>
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {mergeStrategy === 'combined' ? (
              <div>
                <Label htmlFor="finalize-target-bank">
                  Target Existing Bank (optional)
                </Label>
                <select
                  id="finalize-target-bank"
                  value={targetBankId}
                  onChange={(e) => setTargetBankId(e.target.value)}
                  className="w-full h-9 rounded-lg border border-slate-300 bg-white px-2.5 text-sm text-slate-900"
                >
                  <option value="">Create a new bank</option>
                  {banks.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.title} ({b.questionCount ?? 0} questions)
                    </option>
                  ))}
                </select>
              </div>
            ) : null}

            {mergeStrategy === 'separate' || !targetBankId ? (
              <div>
                <Label htmlFor="finalize-bank-title">
                  {mergeStrategy === 'separate'
                    ? 'Optional Bank Title Prefix'
                    : 'New Question Bank Title'}
                </Label>
                <Input
                  id="finalize-bank-title"
                  value={newBankTitle}
                  onChange={(e) => setNewBankTitle(e.target.value)}
                  placeholder={
                    mergeStrategy === 'separate'
                      ? 'e.g. Fall 2026 (prefixed to filenames)'
                      : 'e.g. Physics Midterm Imported Bank'
                  }
                />
              </div>
            ) : null}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-100">
            <p className="text-xs text-slate-600">
              Only <strong>{counts.approved}</strong> approved question(s) will enter
              permanent banks.{' '}
              {counts.pending + counts.rejected > 0 ? (
                <span>
                  ({counts.pending + counts.rejected} pending/rejected draft(s) will be
                  excluded.)
                </span>
              ) : null}
            </p>
            <Button
              variant="primary"
              size="lg"
              isLoading={finalizing}
              disabled={counts.approved === 0}
              onClick={() => void handleFinalize()}
            >
              <Save className="h-4 w-4" />
              Commit {counts.approved} Approved Question{counts.approved === 1 ? '' : 's'}
            </Button>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
