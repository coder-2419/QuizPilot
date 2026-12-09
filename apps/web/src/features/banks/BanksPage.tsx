import * as React from 'react';
import { Link } from 'react-router-dom';
import {
  BookOpen,
  ChevronLeft,
  ChevronRight,
  CopyCheck,
  Download,
  FileUp,
  History,
  Layers,
  Pencil,
  Plus,
  RotateCcw,
  Search,
  Trash2,
  Upload,
} from 'lucide-react';
import type {
  DifficultyLevel,
  Question,
  QuestionBank,
  QuestionGroup,
  QuestionType,
  QuestionVersion,
} from '@quizpilot/shared';
import type { DuplicateScanReport } from '@quizpilot/shared/duplicates';
import { MathText } from '../../components/MathText.js';
import {
  Alert,
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  Label,
  Skeleton,
  Textarea,
} from '../../components/ui/index.js';
import { useAuth } from '../auth/AuthContext.js';
import { banksApi, type UpsertQuestionInput } from './api.js';
import { QuestionEditorDialog } from './QuestionEditorDialog.js';

function triggerDownload(filename: string, content: string, contentType: string) {
  const blob = new Blob([content], { type: contentType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

const TYPE_LABELS: Record<QuestionType, string> = {
  single_mcq: 'Single MCQ',
  multi_mcq: 'Multi MCQ',
  true_false: 'True / False',
  short_answer: 'Short Answer',
  numeric: 'Numeric',
};

export function BanksPage(): React.ReactElement {
  const { actor, loading: authLoading } = useAuth();
  const canManageBanks = Boolean(
    actor && !actor.isGuest && (actor.role === 'creator' || actor.role === 'admin')
  );

  const [banks, setBanks] = React.useState<QuestionBank[]>([]);
  const [selectedBankId, setSelectedBankId] = React.useState<string | null>(null);
  const [bankDetail, setBankDetail] = React.useState<QuestionBank | null>(null);
  const [groups, setGroups] = React.useState<QuestionGroup[]>([]);
  const [facets, setFacets] = React.useState<{ subjects: string[]; topics: string[] }>({
    subjects: [],
    topics: [],
  });

  const [questions, setQuestions] = React.useState<Question[]>([]);
  const [totalQuestions, setTotalQuestions] = React.useState(0);
  const [page, setPage] = React.useState(1);
  const [pageSize, setPageSize] = React.useState(25);
  const [totalPages, setTotalPages] = React.useState(1);

  // Filters
  const [searchInput, setSearchInput] = React.useState('');
  const [debouncedQuery, setDebouncedQuery] = React.useState('');
  const [filterSubject, setFilterSubject] = React.useState('');
  const [filterTopic, setFilterTopic] = React.useState('');
  const [filterDifficulty, setFilterDifficulty] = React.useState<DifficultyLevel | ''>('');
  const [filterType, setFilterType] = React.useState<QuestionType | ''>('');

  const [loadingBanks, setLoadingBanks] = React.useState(true);
  const [loadingQuestions, setLoadingQuestions] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [statusMessage, setStatusMessage] = React.useState<string | null>(null);

  // Selection & Modals
  const [selectedIds, setSelectedIds] = React.useState<Set<string>>(new Set());
  const [createBankOpen, setCreateBankOpen] = React.useState(false);
  const [newBankTitle, setNewBankTitle] = React.useState('');
  const [newBankSubject, setNewBankSubject] = React.useState('');
  const [newBankDescription, setNewBankDescription] = React.useState('');

  const [editorOpen, setEditorOpen] = React.useState(false);
  const [editingQuestion, setEditingQuestion] = React.useState<Question | null>(null);

  const [groupDialogOpen, setGroupDialogOpen] = React.useState(false);
  const [groupTitle, setGroupTitle] = React.useState('');
  const [groupStimulus, setGroupStimulus] = React.useState('');

  const [historyQuestion, setHistoryQuestion] = React.useState<Question | null>(null);
  const [versions, setVersions] = React.useState<QuestionVersion[]>([]);
  const [loadingVersions, setLoadingVersions] = React.useState(false);

  const [dupReport, setDupReport] = React.useState<DuplicateScanReport | null>(null);
  const [dupOpen, setDupOpen] = React.useState(false);
  const [scanningDups, setScanningDups] = React.useState(false);

  const [importOpen, setImportOpen] = React.useState(false);
  const [importFormat, setImportFormat] = React.useState<'csv' | 'json'>('csv');
  const [importText, setImportText] = React.useState('');
  const [importing, setImporting] = React.useState(false);

  const [bulkTopic, setBulkTopic] = React.useState('');
  const [bulkDifficulty, setBulkDifficulty] = React.useState<DifficultyLevel | ''>('');

  React.useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedQuery(searchInput.trim());
      setPage(1);
    }, 250);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  const loadBanks = React.useCallback(async () => {
    if (!canManageBanks) {
      setLoadingBanks(false);
      return;
    }
    setLoadingBanks(true);
    try {
      const res = await banksApi.listBanks();
      setBanks(res.banks);
      setSelectedBankId((prev) => {
        if (prev && res.banks.some((b) => b.id === prev)) return prev;
        return res.banks[0]?.id ?? null;
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load banks.');
    } finally {
      setLoadingBanks(false);
    }
  }, [canManageBanks]);

  React.useEffect(() => {
    void loadBanks();
  }, [loadBanks]);

  const loadBankMeta = React.useCallback(async (bankId: string) => {
    try {
      const res = await banksApi.getBank(bankId);
      setBankDetail(res.bank);
      setGroups(res.groups);
      setFacets(res.facets);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load bank details.');
    }
  }, []);

  const loadQuestions = React.useCallback(
    async (bankId: string) => {
      setLoadingQuestions(true);
      setError(null);
      try {
        const res = await banksApi.listQuestions(bankId, {
          page,
          pageSize,
          q: debouncedQuery || undefined,
          subject: filterSubject || undefined,
          topic: filterTopic || undefined,
          difficulty: filterDifficulty || undefined,
          type: filterType || undefined,
        });
        setQuestions(res.items);
        setTotalQuestions(res.total);
        setTotalPages(res.totalPages);
        setSelectedIds(new Set());
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to load questions.');
      } finally {
        setLoadingQuestions(false);
      }
    },
    [page, pageSize, debouncedQuery, filterSubject, filterTopic, filterDifficulty, filterType]
  );

  React.useEffect(() => {
    if (!selectedBankId) {
      setBankDetail(null);
      setQuestions([]);
      return;
    }
    void loadBankMeta(selectedBankId);
  }, [selectedBankId, loadBankMeta]);

  React.useEffect(() => {
    if (!selectedBankId) return;
    void loadQuestions(selectedBankId);
  }, [selectedBankId, loadQuestions]);

  async function handleCreateBank(e: React.FormEvent) {
    e.preventDefault();
    if (!newBankTitle.trim()) return;
    try {
      const res = await banksApi.createBank({
        title: newBankTitle.trim(),
        subject: newBankSubject.trim() || null,
        description: newBankDescription.trim() || null,
      });
      setCreateBankOpen(false);
      setNewBankTitle('');
      setNewBankSubject('');
      setNewBankDescription('');
      await loadBanks();
      setSelectedBankId(res.bank.id);
      setStatusMessage(`Created bank "${res.bank.title}".`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create bank.');
    }
  }

  async function handleDeleteBank(bankId: string) {
    try {
      await banksApi.deleteBank(bankId);
      setStatusMessage('Question bank deleted.');
      await loadBanks();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not delete bank.');
    }
  }

  async function handleSaveQuestion(input: UpsertQuestionInput) {
    if (!selectedBankId) return;
    if (editingQuestion) {
      await banksApi.updateQuestion(selectedBankId, editingQuestion.id, input);
      setStatusMessage('Saved new immutable question version.');
    } else {
      await banksApi.createQuestion(selectedBankId, input);
      setStatusMessage('Added new question to bank.');
    }
    await Promise.all([
      loadBankMeta(selectedBankId),
      loadQuestions(selectedBankId),
      loadBanks(),
    ]);
  }

  async function handleDeleteQuestion(questionId: string) {
    if (!selectedBankId) return;
    try {
      await banksApi.deleteQuestion(selectedBankId, questionId);
      setStatusMessage('Question removed.');
      await Promise.all([
        loadBankMeta(selectedBankId),
        loadQuestions(selectedBankId),
        loadBanks(),
      ]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete question.');
    }
  }

  async function handleOpenVersions(q: Question) {
    if (!selectedBankId) return;
    setHistoryQuestion(q);
    setLoadingVersions(true);
    try {
      const res = await banksApi.listVersions(selectedBankId, q.id);
      setVersions(res.versions);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load version history.');
    } finally {
      setLoadingVersions(false);
    }
  }

  async function handleRestoreVersion(versionId: string) {
    if (!selectedBankId || !historyQuestion) return;
    try {
      await banksApi.restoreVersion(selectedBankId, historyQuestion.id, versionId);
      setHistoryQuestion(null);
      setStatusMessage('Restored historical version as a new immutable version.');
      await loadQuestions(selectedBankId);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not restore version.');
    }
  }

  async function handleCreateGroup(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedBankId || !groupStimulus.trim()) return;
    try {
      await banksApi.createGroup(selectedBankId, {
        title: groupTitle.trim() || null,
        stimulusMd: groupStimulus.trim(),
      });
      setGroupTitle('');
      setGroupStimulus('');
      setGroupDialogOpen(false);
      await loadBankMeta(selectedBankId);
      setStatusMessage('Created shared stimulus group.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create group.');
    }
  }

  async function handleScanDuplicates() {
    if (!selectedBankId) return;
    setScanningDups(true);
    setDupOpen(true);
    try {
      const report = await banksApi.scanDuplicates(selectedBankId, 0.72);
      setDupReport(report);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Duplicate scan failed.');
      setDupOpen(false);
    } finally {
      setScanningDups(false);
    }
  }

  async function handleBulkDelete() {
    if (!selectedBankId || selectedIds.size === 0) return;
    try {
      const res = await banksApi.bulkQuestions(selectedBankId, {
        action: 'delete',
        questionIds: Array.from(selectedIds),
      });
      setStatusMessage(`Deleted ${res.affectedCount} question(s).`);
      await Promise.all([loadQuestions(selectedBankId), loadBanks()]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Bulk delete failed.');
    }
  }

  async function handleBulkMetadata() {
    if (!selectedBankId || selectedIds.size === 0) return;
    const patch: { topic?: string; difficulty?: DifficultyLevel } = {};
    if (bulkTopic.trim()) patch.topic = bulkTopic.trim();
    if (bulkDifficulty) patch.difficulty = bulkDifficulty;
    if (Object.keys(patch).length === 0) return;

    try {
      const res = await banksApi.bulkQuestions(selectedBankId, {
        action: 'update_metadata',
        questionIds: Array.from(selectedIds),
        patch,
      });
      setBulkTopic('');
      setBulkDifficulty('');
      setStatusMessage(`Updated ${res.affectedCount} question(s) (new versions created).`);
      await Promise.all([loadBankMeta(selectedBankId), loadQuestions(selectedBankId)]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Bulk update failed.');
    }
  }

  async function handleExport(format: 'csv' | 'json') {
    if (!selectedBankId) return;
    try {
      if (format === 'csv') {
        const res = await banksApi.exportBankCsvEnvelope(selectedBankId);
        triggerDownload(res.filename, res.csv, res.contentType);
      } else {
        const res = await banksApi.exportBankJsonEnvelope(selectedBankId);
        triggerDownload(
          res.filename,
          JSON.stringify(res.data, null, 2),
          res.contentType
        );
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Export failed.');
    }
  }

  async function handleImportSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedBankId || !importText.trim()) return;
    setImporting(true);
    try {
      const payload =
        importFormat === 'csv'
          ? { format: 'csv' as const, csv: importText }
          : {
              format: 'json' as const,
              questions: (() => {
                const parsed = JSON.parse(importText) as unknown;
                if (Array.isArray(parsed)) return parsed;
                if (
                  parsed &&
                  typeof parsed === 'object' &&
                  'questions' in parsed &&
                  Array.isArray((parsed as { questions: unknown[] }).questions)
                ) {
                  return (parsed as { questions: unknown[] }).questions;
                }
                return [];
              })(),
            };

      const res = await banksApi.importBank(selectedBankId, payload);
      setImportOpen(false);
      setImportText('');
      setStatusMessage(
        `Imported ${res.importedCount} question(s)${res.errorCount > 0 ? ` (${res.errorCount} skipped)` : ''}.`
      );
      await Promise.all([
        loadBankMeta(selectedBankId),
        loadQuestions(selectedBankId),
        loadBanks(),
      ]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Import failed.');
    } finally {
      setImporting(false);
    }
  }

  if (authLoading) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-8 w-56" />
        <Skeleton className="h-48 w-full rounded-xl" />
      </div>
    );
  }

  if (!canManageBanks) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>Creator Access Required</CardTitle>
          <CardDescription>
            Sign in with a Creator or Admin account to create and version question banks.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Link to="/login">
            <Button>Sign In as Creator</Button>
          </Link>
        </CardContent>
      </Card>
    );
  }

  const questionById = new Map(questions.map((q) => [q.id, q]));

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            Question Banks
          </h1>
          <p className="text-sm text-slate-600">
            Organize versioned items, shared passage groups, deduplication, and CSV/JSON
            workflows.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Link to="/import">
            <Button variant="outline" size="sm">
              <FileUp className="h-4 w-4" />
              Universal Import
            </Button>
          </Link>
          <Button size="sm" onClick={() => setCreateBankOpen(true)}>
            <Plus className="h-4 w-4" />
            New Bank
          </Button>
        </div>
      </div>

      {error ? (
        <Alert variant="error" title="Error">
          {error}
        </Alert>
      ) : null}
      {statusMessage ? (
        <Alert variant="success" title="Updated">
          {statusMessage}
        </Alert>
      ) : null}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Banks List */}
        <Card className="lg:col-span-4">
          <CardHeader className="pb-2">
            <CardTitle className="flex items-center justify-between">
              <span>Your Banks</span>
              <Badge variant="outline" className="tabular-nums">
                {banks.length}
              </Badge>
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-2">
            {loadingBanks ? (
              <div className="space-y-2">
                <Skeleton className="h-14 w-full" />
                <Skeleton className="h-14 w-full" />
              </div>
            ) : banks.length === 0 ? (
              <div className="rounded-lg border border-dashed border-slate-300 p-5 text-center space-y-2">
                <BookOpen className="h-6 w-6 mx-auto text-slate-400" />
                <p className="text-sm font-medium text-slate-800">No question banks yet</p>
                <p className="text-xs text-slate-500">
                  Create your first bank to add questions manually or via CSV/JSON.
                </p>
                <Button size="sm" onClick={() => setCreateBankOpen(true)}>
                  Create Bank
                </Button>
              </div>
            ) : (
              banks.map((b) => {
                const active = b.id === selectedBankId;
                return (
                  <div
                    key={b.id}
                    className={`group rounded-lg border p-3 transition-colors cursor-pointer ${
                      active
                        ? 'border-indigo-600 bg-indigo-50/50'
                        : 'border-slate-200 hover:bg-slate-50'
                    }`}
                    onClick={() => {
                      setSelectedBankId(b.id);
                      setPage(1);
                    }}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="truncate text-sm font-semibold text-slate-900">
                          {b.title}
                        </p>
                        <p className="truncate text-xs text-slate-500">
                          {b.subject || 'General'} ·{' '}
                          <span className="tabular-nums">{b.questionCount ?? 0}</span>{' '}
                          questions
                        </p>
                      </div>
                      <button
                        type="button"
                        aria-label={`Delete bank ${b.title}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          void handleDeleteBank(b.id);
                        }}
                        className="rounded p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600 cursor-pointer"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </CardContent>
        </Card>

        {/* Active Bank Workspace */}
        <div className="lg:col-span-8 space-y-4">
          {!bankDetail ? (
            <Card>
              <CardContent className="py-12 text-center text-sm text-slate-500">
                Select or create a question bank to browse and author questions.
              </CardContent>
            </Card>
          ) : (
            <>
              <Card>
                <CardHeader className="pb-3">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <CardTitle>{bankDetail.title}</CardTitle>
                      <CardDescription>
                        {bankDetail.description || 'No description'} ·{' '}
                        <span className="tabular-nums">{totalQuestions}</span> matching
                        question(s)
                      </CardDescription>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => setGroupDialogOpen(true)}
                      >
                        <Layers className="h-3.5 w-3.5" />
                        Groups ({groups.length})
                      </Button>
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => void handleScanDuplicates()}
                      >
                        <CopyCheck className="h-3.5 w-3.5" />
                        Duplicates
                      </Button>
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => setImportOpen(true)}
                      >
                        <Upload className="h-3.5 w-3.5" />
                        Import
                      </Button>
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => void handleExport('csv')}
                      >
                        <Download className="h-3.5 w-3.5" />
                        CSV
                      </Button>
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => void handleExport('json')}
                      >
                        <Download className="h-3.5 w-3.5" />
                        JSON
                      </Button>
                      <Button
                        size="sm"
                        onClick={() => {
                          setEditingQuestion(null);
                          setEditorOpen(true);
                        }}
                      >
                        <Plus className="h-3.5 w-3.5" />
                        Add Question
                      </Button>
                    </div>
                  </div>
                </CardHeader>

                <CardContent className="space-y-3">
                  {/* Search & Filter Toolbar */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2">
                    <div className="relative sm:col-span-2">
                      <Search className="h-4 w-4 text-slate-400 absolute left-3 top-2.5" />
                      <Input
                        placeholder="Search stems, topics, tags..."
                        value={searchInput}
                        onChange={(e) => setSearchInput(e.target.value)}
                        className="pl-9"
                      />
                    </div>
                    <select
                      aria-label="Filter by subject"
                      value={filterSubject}
                      onChange={(e) => {
                        setFilterSubject(e.target.value);
                        setPage(1);
                      }}
                      className="h-9 rounded-lg border border-slate-300 bg-white px-2.5 text-sm"
                    >
                      <option value="">All Subjects</option>
                      {facets.subjects.map((s) => (
                        <option key={s} value={s}>
                          {s}
                        </option>
                      ))}
                    </select>
                    <select
                      aria-label="Filter by difficulty"
                      value={filterDifficulty}
                      onChange={(e) => {
                        setFilterDifficulty(e.target.value as DifficultyLevel | '');
                        setPage(1);
                      }}
                      className="h-9 rounded-lg border border-slate-300 bg-white px-2.5 text-sm"
                    >
                      <option value="">All Difficulties</option>
                      <option value="easy">Easy</option>
                      <option value="medium">Medium</option>
                      <option value="hard">Hard</option>
                    </select>
                    <select
                      aria-label="Filter by type"
                      value={filterType}
                      onChange={(e) => {
                        setFilterType(e.target.value as QuestionType | '');
                        setPage(1);
                      }}
                      className="h-9 rounded-lg border border-slate-300 bg-white px-2.5 text-sm"
                    >
                      <option value="">All Types</option>
                      <option value="single_mcq">Single MCQ</option>
                      <option value="multi_mcq">Multi MCQ</option>
                      <option value="true_false">True / False</option>
                      <option value="short_answer">Short Answer</option>
                      <option value="numeric">Numeric</option>
                    </select>
                  </div>

                  {facets.topics.length > 0 ? (
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-xs text-slate-500">Topic:</span>
                      <select
                        aria-label="Filter by topic"
                        value={filterTopic}
                        onChange={(e) => {
                          setFilterTopic(e.target.value);
                          setPage(1);
                        }}
                        className="h-7 rounded border border-slate-300 bg-white px-2 text-xs"
                      >
                        <option value="">All Topics</option>
                        {facets.topics.map((t) => (
                          <option key={t} value={t}>
                            {t}
                          </option>
                        ))}
                      </select>
                    </div>
                  ) : null}

                  {/* Bulk Action Bar */}
                  {selectedIds.size > 0 ? (
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-indigo-200 bg-indigo-50/70 px-3 py-2">
                      <span className="text-xs font-medium text-indigo-950 tabular-nums">
                        {selectedIds.size} selected
                      </span>
                      <div className="flex flex-wrap items-center gap-2">
                        <Input
                          placeholder="Set topic..."
                          value={bulkTopic}
                          onChange={(e) => setBulkTopic(e.target.value)}
                          className="h-7 w-32 text-xs"
                        />
                        <select
                          value={bulkDifficulty}
                          onChange={(e) =>
                            setBulkDifficulty(e.target.value as DifficultyLevel | '')
                          }
                          className="h-7 rounded border border-slate-300 bg-white px-2 text-xs"
                        >
                          <option value="">Difficulty...</option>
                          <option value="easy">Easy</option>
                          <option value="medium">Medium</option>
                          <option value="hard">Hard</option>
                        </select>
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => void handleBulkMetadata()}
                        >
                          Apply Metadata
                        </Button>
                        <Button
                          size="sm"
                          variant="destructive"
                          onClick={() => void handleBulkDelete()}
                        >
                          Delete Selected
                        </Button>
                      </div>
                    </div>
                  ) : null}

                  {/* Questions List */}
                  {loadingQuestions ? (
                    <div className="space-y-3">
                      <Skeleton className="h-24 w-full" />
                      <Skeleton className="h-24 w-full" />
                    </div>
                  ) : questions.length === 0 ? (
                    <div className="rounded-lg border border-dashed border-slate-300 p-8 text-center space-y-2">
                      <p className="text-sm font-medium text-slate-800">
                        No questions match your filters
                      </p>
                      <p className="text-xs text-slate-500">
                        Add a question manually, import a CSV/JSON file, or clear search
                        filters.
                      </p>
                    </div>
                  ) : (
                    <div className="space-y-2.5">
                      <div className="flex items-center justify-between text-xs text-slate-500 px-1">
                        <label className="flex items-center gap-2 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={
                              questions.length > 0 &&
                              questions.every((q) => selectedIds.has(q.id))
                            }
                            onChange={(e) => {
                              if (e.target.checked) {
                                setSelectedIds(new Set(questions.map((q) => q.id)));
                              } else {
                                setSelectedIds(new Set());
                              }
                            }}
                            className="accent-indigo-600"
                          />
                          Select page ({questions.length})
                        </label>
                        <div className="flex items-center gap-2">
                          <span>Per page:</span>
                          <select
                            value={pageSize}
                            onChange={(e) => {
                              setPageSize(Number(e.target.value));
                              setPage(1);
                            }}
                            className="h-6 rounded border border-slate-300 bg-white px-1.5 text-xs"
                          >
                            <option value={25}>25</option>
                            <option value={50}>50</option>
                            <option value={100}>100</option>
                          </select>
                        </div>
                      </div>

                      {questions.map((q) => {
                        const v = q.currentVersion;
                        if (!v) return null;
                        return (
                          <div
                            key={q.id}
                            className="rounded-lg border border-slate-200 bg-white p-3.5 space-y-2"
                          >
                            <div className="flex items-start justify-between gap-3">
                              <div className="flex items-start gap-2.5 min-w-0 flex-1">
                                <input
                                  type="checkbox"
                                  aria-label={`Select question ${q.id}`}
                                  checked={selectedIds.has(q.id)}
                                  onChange={(e) => {
                                    setSelectedIds((prev) => {
                                      const next = new Set(prev);
                                      if (e.target.checked) next.add(q.id);
                                      else next.delete(q.id);
                                      return next;
                                    });
                                  }}
                                  className="mt-1 accent-indigo-600 cursor-pointer"
                                />
                                <div className="min-w-0 flex-1 space-y-1.5">
                                  <div className="flex flex-wrap items-center gap-1.5">
                                    <Badge variant="indigo">
                                      {TYPE_LABELS[v.type]}
                                    </Badge>
                                    <Badge variant="outline" className="capitalize">
                                      {v.difficulty}
                                    </Badge>
                                    <Badge variant="default" className="tabular-nums">
                                      +{v.marks} / -{v.negativeMarks}
                                    </Badge>
                                    <Badge variant="outline" className="tabular-nums">
                                      v{v.versionNum}
                                    </Badge>
                                    {v.topic ? (
                                      <Badge variant="outline">{v.topic}</Badge>
                                    ) : null}
                                    {q.group ? (
                                      <Badge variant="warning">
                                        Group: {q.group.title || 'Stimulus'}
                                      </Badge>
                                    ) : null}
                                  </div>
                                  <MathText content={v.stemMd} className="text-sm" />
                                </div>
                              </div>

                              <div className="flex items-center gap-1 shrink-0">
                                <Button
                                  variant="ghost"
                                  size="icon"
                                  title="Version History"
                                  onClick={() => void handleOpenVersions(q)}
                                >
                                  <History className="h-4 w-4" />
                                </Button>
                                <Button
                                  variant="ghost"
                                  size="icon"
                                  title="Edit Question"
                                  onClick={() => {
                                    setEditingQuestion(q);
                                    setEditorOpen(true);
                                  }}
                                >
                                  <Pencil className="h-4 w-4" />
                                </Button>
                                <Button
                                  variant="ghost"
                                  size="icon"
                                  title="Delete Question"
                                  onClick={() => void handleDeleteQuestion(q.id)}
                                >
                                  <Trash2 className="h-4 w-4 text-rose-600" />
                                </Button>
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {/* Pagination */}
                  {totalPages > 1 ? (
                    <div className="flex items-center justify-between pt-2 border-t border-slate-100">
                      <span className="text-xs text-slate-600 tabular-nums">
                        Page {page} of {totalPages} ({totalQuestions} total)
                      </span>
                      <div className="flex items-center gap-2">
                        <Button
                          variant="outline"
                          size="sm"
                          disabled={page <= 1}
                          onClick={() => setPage((p) => Math.max(1, p - 1))}
                        >
                          <ChevronLeft className="h-4 w-4" />
                          Previous
                        </Button>
                        <Button
                          variant="outline"
                          size="sm"
                          disabled={page >= totalPages}
                          onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                        >
                          Next
                          <ChevronRight className="h-4 w-4" />
                        </Button>
                      </div>
                    </div>
                  ) : null}
                </CardContent>
              </Card>
            </>
          )}
        </div>
      </div>

      {/* Create Bank Dialog */}
      <Dialog open={createBankOpen} onOpenChange={setCreateBankOpen}>
        <DialogContent onClose={() => setCreateBankOpen(false)}>
          <DialogHeader>
            <DialogTitle>Create Question Bank</DialogTitle>
            <DialogDescription>
              Organize questions by course, subject, or exam series.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleCreateBank} className="space-y-3">
            <div>
              <Label htmlFor="bank-title">Bank Title</Label>
              <Input
                id="bank-title"
                required
                placeholder="e.g. Calculus II Midterm Bank"
                value={newBankTitle}
                onChange={(e) => setNewBankTitle(e.target.value)}
              />
            </div>
            <div>
              <Label htmlFor="bank-subject">Default Subject (optional)</Label>
              <Input
                id="bank-subject"
                placeholder="e.g. Mathematics"
                value={newBankSubject}
                onChange={(e) => setNewBankSubject(e.target.value)}
              />
            </div>
            <div>
              <Label htmlFor="bank-desc">Description (optional)</Label>
              <Textarea
                id="bank-desc"
                rows={2}
                value={newBankDescription}
                onChange={(e) => setNewBankDescription(e.target.value)}
              />
            </div>
            <DialogFooter>
              <Button variant="outline" onClick={() => setCreateBankOpen(false)}>
                Cancel
              </Button>
              <Button type="submit">Create Bank</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Question Editor */}
      <QuestionEditorDialog
        open={editorOpen}
        onOpenChange={setEditorOpen}
        question={editingQuestion}
        groups={groups}
        defaultSubject={bankDetail?.subject}
        onSave={handleSaveQuestion}
      />

      {/* Shared Stimulus Groups Dialog */}
      <Dialog open={groupDialogOpen} onOpenChange={setGroupDialogOpen}>
        <DialogContent onClose={() => setGroupDialogOpen(false)} className="max-w-2xl">
          <DialogHeader>
            <DialogTitle>Shared Reading &amp; Diagram Groups</DialogTitle>
            <DialogDescription>
              Link multiple questions to one passage or scenario stimulus.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4">
            {groups.length > 0 ? (
              <div className="max-h-48 overflow-y-auto space-y-2">
                {groups.map((g) => (
                  <div
                    key={g.id}
                    className="rounded-lg border border-slate-200 p-3 flex items-start justify-between gap-3"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-semibold text-slate-900">
                        {g.title || 'Untitled Passage'}
                      </p>
                      <MathText content={g.stimulusMd} className="text-xs mt-1" />
                    </div>
                    <Button
                      variant="ghost"
                      size="icon"
                      onClick={async () => {
                        if (!selectedBankId) return;
                        await banksApi.deleteGroup(selectedBankId, g.id);
                        await loadBankMeta(selectedBankId);
                      }}
                    >
                      <Trash2 className="h-3.5 w-3.5 text-rose-600" />
                    </Button>
                  </div>
                ))}
              </div>
            ) : null}

            <form onSubmit={handleCreateGroup} className="space-y-3 border-t pt-3">
              <div>
                <Label htmlFor="grp-title">Group Title</Label>
                <Input
                  id="grp-title"
                  placeholder="e.g. Passage 1: Electromagnetic Induction"
                  value={groupTitle}
                  onChange={(e) => setGroupTitle(e.target.value)}
                />
              </div>
              <div>
                <Label htmlFor="grp-stim">Stimulus Content (Markdown + KaTeX)</Label>
                <Textarea
                  id="grp-stim"
                  required
                  rows={3}
                  value={groupStimulus}
                  onChange={(e) => setGroupStimulus(e.target.value)}
                />
              </div>
              <DialogFooter>
                <Button variant="outline" onClick={() => setGroupDialogOpen(false)}>
                  Close
                </Button>
                <Button type="submit">Add Stimulus Group</Button>
              </DialogFooter>
            </form>
          </div>
        </DialogContent>
      </Dialog>

      {/* Version History Dialog */}
      <Dialog
        open={Boolean(historyQuestion)}
        onOpenChange={(o) => {
          if (!o) setHistoryQuestion(null);
        }}
      >
        <DialogContent
          onClose={() => setHistoryQuestion(null)}
          className="max-w-2xl max-h-[85vh] overflow-y-auto"
        >
          <DialogHeader>
            <DialogTitle>Immutable Version History</DialogTitle>
            <DialogDescription>
              Every edit appends a new immutable version. Restoring creates a new version.
            </DialogDescription>
          </DialogHeader>
          {loadingVersions ? (
            <Skeleton className="h-32 w-full" />
          ) : (
            <div className="space-y-3">
              {versions.map((v) => {
                const isCurrent = v.id === historyQuestion?.currentVersionId;
                return (
                  <div
                    key={v.id}
                    className="rounded-lg border border-slate-200 p-3 space-y-2"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <Badge variant={isCurrent ? 'indigo' : 'outline'}>
                          v{v.versionNum}
                        </Badge>
                        {isCurrent ? <Badge variant="success">Current</Badge> : null}
                        <span className="text-xs text-slate-500">
                          {new Date(v.createdAt).toLocaleString()}
                        </span>
                      </div>
                      {!isCurrent ? (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => void handleRestoreVersion(v.id)}
                        >
                          <RotateCcw className="h-3.5 w-3.5" />
                          Restore
                        </Button>
                      ) : null}
                    </div>
                    <MathText content={v.stemMd} className="text-sm" />
                  </div>
                );
              })}
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* Duplicate Review Dialog */}
      <Dialog open={dupOpen} onOpenChange={setDupOpen}>
        <DialogContent
          onClose={() => setDupOpen(false)}
          className="max-w-2xl max-h-[85vh] overflow-y-auto"
        >
          <DialogHeader>
            <DialogTitle>Duplicate &amp; Similarity Scan</DialogTitle>
            <DialogDescription>
              Deterministic SHA-256 content hashes + n-gram Jaccard similarity review.
            </DialogDescription>
          </DialogHeader>
          {scanningDups ? (
            <Skeleton className="h-32 w-full" />
          ) : dupReport ? (
            <div className="space-y-3">
              <div className="flex flex-wrap gap-2 text-xs">
                <Badge variant="outline">Scanned: {dupReport.totalScanned}</Badge>
                <Badge variant="warning">Exact Matches: {dupReport.exactCount}</Badge>
                <Badge variant="indigo">Near Matches: {dupReport.nearCount}</Badge>
              </div>
              {dupReport.matches.length === 0 ? (
                <Alert variant="success" title="No duplicates detected">
                  All active questions in this bank appear unique.
                </Alert>
              ) : (
                <div className="space-y-2.5">
                  {dupReport.matches.slice(0, 50).map((m, i) => {
                    const qA = questionById.get(m.questionIdA);
                    const qB = questionById.get(m.questionIdB);
                    return (
                      <div
                        key={`${m.questionIdA}-${m.questionIdB}-${i}`}
                        className="rounded-lg border border-slate-200 p-3 space-y-2 text-xs"
                      >
                        <div className="flex items-center justify-between">
                          <Badge
                            variant={m.reason === 'exact_hash' ? 'danger' : 'warning'}
                          >
                            {m.reason === 'exact_hash'
                              ? 'Exact Duplicate'
                              : `${Math.round(m.similarity * 100)}% Similar`}
                          </Badge>
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => void handleDeleteQuestion(m.questionIdB)}
                          >
                            Delete Second Copy
                          </Button>
                        </div>
                        <p className="text-slate-700">
                          <strong>A:</strong>{' '}
                          {qA?.currentVersion?.stemMd ?? m.questionIdA}
                        </p>
                        <p className="text-slate-700">
                          <strong>B:</strong>{' '}
                          {qB?.currentVersion?.stemMd ?? m.questionIdB}
                        </p>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          ) : null}
        </DialogContent>
      </Dialog>

      {/* CSV / JSON Import Dialog */}
      <Dialog open={importOpen} onOpenChange={setImportOpen}>
        <DialogContent onClose={() => setImportOpen(false)} className="max-w-2xl">
          <DialogHeader>
            <DialogTitle>Import CSV or JSON Questions</DialogTitle>
            <DialogDescription>
              Paste or load a CSV/JSON file directly into this question bank.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleImportSubmit} className="space-y-3">
            <div className="flex items-center gap-3">
              <Label className="mb-0">Format:</Label>
              <select
                value={importFormat}
                onChange={(e) => setImportFormat(e.target.value as 'csv' | 'json')}
                className="h-8 rounded border border-slate-300 bg-white px-2 text-xs"
              >
                <option value="csv">CSV</option>
                <option value="json">JSON</option>
              </select>
              <input
                type="file"
                accept=".csv,.json,text/csv,application/json"
                onChange={async (e) => {
                  const file = e.target.files?.[0];
                  if (!file) return;
                  if (file.name.endsWith('.json')) setImportFormat('json');
                  else setImportFormat('csv');
                  setImportText(await file.text());
                }}
                className="text-xs text-slate-600"
              />
            </div>

            <Textarea
              rows={8}
              placeholder={
                importFormat === 'csv'
                  ? 'type,stemMd,optionA,optionB,correctAnswer,difficulty,topic,marks,negativeMarks\nsingle_mcq,"What is 2+2?",3,4,b,easy,Arithmetic,1,0'
                  : '[{"type":"single_mcq","stemMd":"What is 2+2?","options":[{"id":"a","textMd":"3"},{"id":"b","textMd":"4"}],"answerKey":{"type":"single_mcq","correctOptionId":"b"}}]'
              }
              value={importText}
              onChange={(e) => setImportText(e.target.value)}
              className="font-mono text-xs"
            />

            <DialogFooter>
              <Button variant="outline" onClick={() => setImportOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" isLoading={importing}>
                Import Questions
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}

export default BanksPage;
