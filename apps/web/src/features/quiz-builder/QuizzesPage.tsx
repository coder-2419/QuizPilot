import * as React from 'react';
import { Link } from 'react-router-dom';
import {
  Check,
  ClipboardList,
  Copy,
  Lock,
  Play,
  Plus,
  Rocket,
  Trash2,
  Users,
} from 'lucide-react';
import type {
  Question,
  QuestionBank,
  Quiz,
  QuizAccessMode,
  QuizConfig,
  QuizMode,
  QuizPoolConfig,
  QuizRosterEntry,
  ResultsReleaseMode,
} from '@quizpilot/shared';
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
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  Textarea,
} from '../../components/ui/index.js';
import { useAuth } from '../auth/AuthContext.js';
import { banksApi } from '../banks/api.js';
import {
  quizzesApi,
  type QuizDetailResponse,
  type QuizQuestionItemInput,
} from './api.js';
import { RegradeAndAttemptsPanel } from './RegradeAndAttemptsPanel.js';

const DEFAULT_CONFIG: QuizConfig = {
  shuffleQuestions: false,
  shuffleOptions: false,
  allowNavigation: true,
  allowMarkForReview: true,
  showCalculator: false,
  requireFullscreen: false,
  negativeMarkingFloorZero: true,
  partialCreditEnabled: true,
  lateJoinAllowed: true,
  profanityFilterEnabled: true,
  pools: [],
};

function toLocalDatetimeValue(iso: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function QuizzesPage(): React.ReactElement {
  const { actor, loading: authLoading } = useAuth();
  const canManage = Boolean(
    actor && !actor.isGuest && (actor.role === 'creator' || actor.role === 'admin')
  );

  const [quizzes, setQuizzes] = React.useState<
    Array<Quiz & { questionCount?: number; attemptCount?: number }>
  >([]);
  const [selectedQuizId, setSelectedQuizId] = React.useState<string | null>(null);
  const [detail, setDetail] = React.useState<QuizDetailResponse | null>(null);
  const [activeTab, setActiveTab] = React.useState('settings');

  // Create Quiz Dialog
  const [createOpen, setCreateOpen] = React.useState(false);
  const [newTitle, setNewTitle] = React.useState('');
  const [newMode, setNewMode] = React.useState<QuizMode>('practice');
  const [newAccessMode, setNewAccessMode] = React.useState<QuizAccessMode>('open_guest');
  const [newPasscode, setNewPasscode] = React.useState('');

  // Editable Quiz Fields
  const [title, setTitle] = React.useState('');
  const [description, setDescription] = React.useState('');
  const [mode, setMode] = React.useState<QuizMode>('practice');
  const [accessMode, setAccessMode] = React.useState<QuizAccessMode>('open_guest');
  const [passcode, setPasscode] = React.useState('');
  const [durationMinutes, setDurationMinutes] = React.useState('30');
  const [startsAtLocal, setStartsAtLocal] = React.useState('');
  const [endsAtLocal, setEndsAtLocal] = React.useState('');
  const [releaseMode, setReleaseMode] = React.useState<ResultsReleaseMode>('immediate');
  const [config, setConfig] = React.useState<QuizConfig>(DEFAULT_CONFIG);
  const [questionItems, setQuestionItems] = React.useState<QuizQuestionItemInput[]>([]);

  // Question picker from banks
  const [banks, setBanks] = React.useState<QuestionBank[]>([]);
  const [pickerBankId, setPickerBankId] = React.useState('');
  const [pickerQuestions, setPickerQuestions] = React.useState<Question[]>([]);
  const [pickerSearch, setPickerSearch] = React.useState('');

  // Roster
  const [roster, setRoster] = React.useState<QuizRosterEntry[]>([]);
  const [rosterCsvText, setRosterCsvText] = React.useState('');

  const [loadingList, setLoadingList] = React.useState(true);
  const [busy, setBusy] = React.useState(false);
  const [copiedCode, setCopiedCode] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [statusMessage, setStatusMessage] = React.useState<string | null>(null);

  const loadQuizzes = React.useCallback(async () => {
    if (!canManage) {
      setLoadingList(false);
      return;
    }
    setLoadingList(true);
    try {
      const [qzRes, banksRes] = await Promise.all([
        quizzesApi.listQuizzes(),
        banksApi.listBanks({ includePublic: true }),
      ]);
      setQuizzes(qzRes.quizzes);
      setBanks(banksRes.banks);
      if (banksRes.banks.length > 0) {
        setPickerBankId((prev) => prev || banksRes.banks[0]!.id);
      }
      setSelectedQuizId((prev) => {
        if (prev && qzRes.quizzes.some((q) => q.id === prev)) return prev;
        return qzRes.quizzes[0]?.id ?? null;
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load quizzes.');
    } finally {
      setLoadingList(false);
    }
  }, [canManage]);

  React.useEffect(() => {
    void loadQuizzes();
  }, [loadQuizzes]);

  const loadQuizDetail = React.useCallback(async (quizId: string) => {
    try {
      const [res, rosterRes] = await Promise.all([
        quizzesApi.getQuiz(quizId),
        quizzesApi.listRoster(quizId),
      ]);
      setDetail(res);
      setTitle(res.quiz.title);
      setDescription(res.quiz.description ?? '');
      setMode(res.quiz.mode);
      setAccessMode(res.quiz.accessMode);
      setPasscode('');
      setDurationMinutes(
        res.quiz.durationSec ? String(Math.round(res.quiz.durationSec / 60)) : ''
      );
      setStartsAtLocal(toLocalDatetimeValue(res.quiz.startsAt));
      setEndsAtLocal(toLocalDatetimeValue(res.quiz.endsAt));
      setReleaseMode(res.quiz.resultsReleaseMode);
      setConfig(res.quiz.config);
      setQuestionItems(res.questionItems);
      setRoster(rosterRes.entries);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load quiz details.');
    }
  }, []);

  React.useEffect(() => {
    if (!selectedQuizId) {
      setDetail(null);
      return;
    }
    void loadQuizDetail(selectedQuizId);
  }, [selectedQuizId, loadQuizDetail]);

  React.useEffect(() => {
    if (!pickerBankId || !canManage) return;
    let cancelled = false;
    void banksApi
      .listQuestions(pickerBankId, { page: 1, pageSize: 100, q: pickerSearch || undefined })
      .then((res) => {
        if (!cancelled) setPickerQuestions(res.items);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [pickerBankId, pickerSearch, canManage]);

  async function handleCreateQuiz(e: React.FormEvent) {
    e.preventDefault();
    if (!newTitle.trim()) return;
    setError(null);
    setBusy(true);
    try {
      const res = await quizzesApi.createQuiz({
        title: newTitle.trim(),
        mode: newMode,
        accessMode: newAccessMode,
        passcode:
          newAccessMode === 'passcode' ? newPasscode.trim() || undefined : undefined,
        config: DEFAULT_CONFIG,
        durationSec: 1800,
        resultsReleaseMode: 'immediate',
        questionItems: [],
      });
      setCreateOpen(false);
      setNewTitle('');
      setNewPasscode('');
      await loadQuizzes();
      setSelectedQuizId(res.quiz.id);
      setActiveTab('settings');
      setStatusMessage(`Created quiz "${res.quiz.title}" (Code: ${res.quiz.joinCode}).`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create quiz.');
    } finally {
      setBusy(false);
    }
  }

  async function handleSaveSettings() {
    if (!detail) return;
    setError(null);
    setStatusMessage(null);
    setBusy(true);
    try {
      const durMin = durationMinutes.trim() ? Number(durationMinutes.trim()) : null;
      const isDraft = detail.quiz.status === 'draft';
      await quizzesApi.updateQuiz(detail.quiz.id, {
        title: title.trim(),
        description: description.trim() || null,
        mode,
        accessMode,
        passcode: passcode.trim() ? passcode.trim() : undefined,
        durationSec: durMin && durMin > 0 ? Math.round(durMin * 60) : null,
        startsAt: startsAtLocal ? new Date(startsAtLocal).toISOString() : null,
        endsAt: endsAtLocal ? new Date(endsAtLocal).toISOString() : null,
        resultsReleaseMode: releaseMode,
        config,
        ...(isDraft ? { questionItems } : {}),
      });
      setStatusMessage('Saved quiz settings.');
      await Promise.all([loadQuizDetail(detail.quiz.id), loadQuizzes()]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save quiz.');
    } finally {
      setBusy(false);
    }
  }

  async function handlePublish() {
    if (!detail) return;
    setError(null);
    setStatusMessage(null);
    setBusy(true);
    try {
      await handleSaveSettings();
      await quizzesApi.publishQuiz(detail.quiz.id, questionItems);
      setStatusMessage(
        'Quiz published and question versions snapshotted immutably into quiz_questions.'
      );
      await Promise.all([loadQuizDetail(detail.quiz.id), loadQuizzes()]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not publish quiz.');
    } finally {
      setBusy(false);
    }
  }

  async function handleUploadRoster(e: React.FormEvent) {
    e.preventDefault();
    if (!detail || !rosterCsvText.trim()) return;
    setError(null);
    setBusy(true);
    try {
      const res = await quizzesApi.uploadRoster(detail.quiz.id, {
        csv: rosterCsvText,
      });
      setRoster(res.entries);
      setRosterCsvText('');
      setStatusMessage(`Added/updated ${res.upsertedCount} roster entries.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Roster upload failed.');
    } finally {
      setBusy(false);
    }
  }

  function addPoolRow() {
    const nextPool: QuizPoolConfig = {
      poolGroup: `pool_${config.pools.length + 1}`,
      label: `Section ${config.pools.length + 1}`,
      count: 1,
    };
    setConfig((prev) => ({ ...prev, pools: [...prev.pools, nextPool] }));
  }

  function toggleQuestionInDraft(questionId: string) {
    setQuestionItems((prev) => {
      if (prev.some((i) => i.questionId === questionId)) {
        return prev.filter((i) => i.questionId !== questionId);
      }
      return [...prev, { questionId, poolGroup: null }];
    });
  }

  function copyJoinCode(code: string) {
    void navigator.clipboard?.writeText(code);
    setCopiedCode(code);
    window.setTimeout(() => setCopiedCode(null), 1500);
  }

  if (authLoading) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-8 w-56" />
        <Skeleton className="h-48 w-full rounded-xl" />
      </div>
    );
  }

  if (!canManage) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>Creator Access Required</CardTitle>
          <CardDescription>
            Sign in with a Creator or Admin account to build quizzes, or use Join Code to
            take an assessment.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex gap-2">
          <Link to="/login">
            <Button>Sign In</Button>
          </Link>
          <Link to="/join">
            <Button variant="outline">Join with Code</Button>
          </Link>
        </CardContent>
      </Card>
    );
  }

  const isDraft = detail?.quiz.status === 'draft';
  const pickerMap = new Map(pickerQuestions.map((q) => [q.id, q]));

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            Quizzes &amp; Snapshots
          </h1>
          <p className="text-sm text-slate-600">
            Build practice, scheduled, or live quizzes with stratified pools and immutable
            snapshots.
          </p>
        </div>

        <Button size="sm" onClick={() => setCreateOpen(true)}>
          <Plus className="h-4 w-4" />
          New Quiz
        </Button>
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
        {/* Quiz List */}
        <Card className="lg:col-span-4">
          <CardHeader className="pb-2">
            <CardTitle className="flex items-center justify-between">
              <span>Your Quizzes</span>
              <Badge variant="outline" className="tabular-nums">
                {quizzes.length}
              </Badge>
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-2">
            {loadingList ? (
              <Skeleton className="h-32 w-full" />
            ) : quizzes.length === 0 ? (
              <div className="rounded-lg border border-dashed border-slate-300 p-5 text-center space-y-2">
                <ClipboardList className="h-6 w-6 mx-auto text-slate-400" />
                <p className="text-sm font-medium text-slate-800">No quizzes yet</p>
                <p className="text-xs text-slate-500">
                  Create a quiz and pick questions from your banks.
                </p>
                <Button size="sm" onClick={() => setCreateOpen(true)}>
                  Create Quiz
                </Button>
              </div>
            ) : (
              quizzes.map((qz) => {
                const active = qz.id === selectedQuizId;
                return (
                  <div
                    key={qz.id}
                    onClick={() => setSelectedQuizId(qz.id)}
                    className={`rounded-lg border p-3 transition-colors cursor-pointer space-y-1.5 ${
                      active
                        ? 'border-indigo-600 bg-indigo-50/50'
                        : 'border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <p className="text-sm font-semibold text-slate-900 truncate">
                        {qz.title}
                      </p>
                      <button
                        type="button"
                        aria-label={`Delete quiz ${qz.title}`}
                        onClick={async (e) => {
                          e.stopPropagation();
                          await quizzesApi.deleteQuiz(qz.id);
                          await loadQuizzes();
                        }}
                        className="rounded p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600 cursor-pointer"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Badge
                        variant={
                          qz.status === 'published' || qz.status === 'active'
                            ? 'success'
                            : qz.status === 'closed'
                              ? 'warning'
                              : 'outline'
                        }
                        className="capitalize"
                      >
                        {qz.status}
                      </Badge>
                      <Badge variant="indigo" className="capitalize">
                        {qz.mode}
                      </Badge>
                      <span className="font-mono text-xs text-slate-600">
                        {qz.joinCode}
                      </span>
                    </div>
                  </div>
                );
              })
            )}
          </CardContent>
        </Card>

        {/* Active Quiz Workspace */}
        <div className="lg:col-span-8 space-y-4">
          {!detail ? (
            <Card>
              <CardContent className="py-12 text-center text-sm text-slate-500">
                Select or create a quiz to configure questions, pools, roster, and
                publishing.
              </CardContent>
            </Card>
          ) : (
            <Card>
              <CardHeader className="pb-3">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2 flex-wrap">
                      <CardTitle>{detail.quiz.title}</CardTitle>
                      <Badge
                        variant={
                          detail.quiz.status === 'published' ? 'success' : 'outline'
                        }
                        className="capitalize"
                      >
                        {detail.quiz.status}
                      </Badge>
                    </div>
                    <CardDescription className="flex flex-wrap items-center gap-2 mt-1">
                      <span>Join Code:</span>
                      <button
                        type="button"
                        onClick={() => copyJoinCode(detail.quiz.joinCode)}
                        className="inline-flex items-center gap-1 rounded border border-slate-300 bg-slate-50 px-2 py-0.5 font-mono text-xs text-slate-900 hover:bg-slate-100 cursor-pointer"
                      >
                        {detail.quiz.joinCode}
                        {copiedCode === detail.quiz.joinCode ? (
                          <Check className="h-3 w-3 text-emerald-600" />
                        ) : (
                          <Copy className="h-3 w-3 text-slate-500" />
                        )}
                      </button>
                    </CardDescription>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {isDraft ? (
                      <Button size="sm" isLoading={busy} onClick={() => void handlePublish()}>
                        <Rocket className="h-3.5 w-3.5" />
                        Publish &amp; Snapshot
                      </Button>
                    ) : (
                      <>
                        <Link
                          to={
                            detail.quiz.mode === 'live'
                              ? `/live?code=${encodeURIComponent(detail.quiz.joinCode)}`
                              : `/attempt/${encodeURIComponent(detail.quiz.id)}`
                          }
                        >
                          <Button size="sm" variant="outline">
                            <Play className="h-3.5 w-3.5" />
                            Launch Runner
                          </Button>
                        </Link>
                        {detail.quiz.status !== 'closed' ? (
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={async () => {
                              await quizzesApi.closeQuiz(detail.quiz.id);
                              await Promise.all([
                                loadQuizDetail(detail.quiz.id),
                                loadQuizzes(),
                              ]);
                              setStatusMessage('Quiz closed.');
                            }}
                          >
                            <Lock className="h-3.5 w-3.5" />
                            Close Quiz
                          </Button>
                        ) : null}
                        {detail.quiz.resultsReleaseMode === 'manual_release' &&
                        !detail.quiz.resultsReleasedAt ? (
                          <Button
                            size="sm"
                            onClick={async () => {
                              await quizzesApi.releaseResults(detail.quiz.id);
                              await loadQuizDetail(detail.quiz.id);
                              setStatusMessage('Results released to participants.');
                            }}
                          >
                            Release Results
                          </Button>
                        ) : null}
                      </>
                    )}
                  </div>
                </div>
              </CardHeader>

              <CardContent>
                <Tabs value={activeTab} onValueChange={setActiveTab}>
                  <TabsList className="flex-wrap">
                    <TabsTrigger value="settings">Settings &amp; Pools</TabsTrigger>
                    <TabsTrigger value="questions">
                      Questions (
                      {isDraft ? questionItems.length : detail.snapshots.length})
                    </TabsTrigger>
                    <TabsTrigger value="roster">
                      Roster ({roster.length})
                    </TabsTrigger>
                    {!isDraft ? (
                      <TabsTrigger value="regrade">
                        Attempts &amp; Errata Regrade
                      </TabsTrigger>
                    ) : null}
                  </TabsList>

                  {/* Settings & Pools Tab */}
                  <TabsContent value="settings" className="space-y-4">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <Label htmlFor="qz-title">Quiz Title</Label>
                        <Input
                          id="qz-title"
                          value={title}
                          onChange={(e) => setTitle(e.target.value)}
                        />
                      </div>
                      <div>
                        <Label htmlFor="qz-mode">Mode</Label>
                        <select
                          id="qz-mode"
                          value={mode}
                          onChange={(e) => setMode(e.target.value as QuizMode)}
                          className="w-full h-9 rounded-lg border border-slate-300 bg-white px-2.5 text-sm"
                        >
                          <option value="practice">Practice (untimed / retakes)</option>
                          <option value="scheduled">Scheduled Examination</option>
                          <option value="live">Live Multiplayer</option>
                        </select>
                      </div>
                    </div>

                    <div>
                      <Label htmlFor="qz-desc">Instructions / Description</Label>
                      <Textarea
                        id="qz-desc"
                        rows={2}
                        value={description}
                        onChange={(e) => setDescription(e.target.value)}
                      />
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                      <div>
                        <Label htmlFor="qz-access">Access Control</Label>
                        <select
                          id="qz-access"
                          value={accessMode}
                          onChange={(e) =>
                            setAccessMode(e.target.value as QuizAccessMode)
                          }
                          className="w-full h-9 rounded-lg border border-slate-300 bg-white px-2.5 text-sm"
                        >
                          <option value="open_guest">Open / Guest Code</option>
                          <option value="passcode">Passcode Protected</option>
                          <option value="roster_verified">Verified Roster</option>
                        </select>
                      </div>
                      <div>
                        <Label htmlFor="qz-dur">Duration (minutes)</Label>
                        <Input
                          id="qz-dur"
                          type="number"
                          min="1"
                          placeholder="Untimed"
                          value={durationMinutes}
                          onChange={(e) => setDurationMinutes(e.target.value)}
                        />
                      </div>
                      <div>
                        <Label htmlFor="qz-release">Results Release</Label>
                        <select
                          id="qz-release"
                          value={releaseMode}
                          onChange={(e) =>
                            setReleaseMode(e.target.value as ResultsReleaseMode)
                          }
                          className="w-full h-9 rounded-lg border border-slate-300 bg-white px-2.5 text-sm"
                        >
                          <option value="immediate">Immediate on submit</option>
                          <option value="after_close">After close window</option>
                          <option value="manual_release">Manual release</option>
                        </select>
                      </div>
                    </div>

                    {accessMode === 'passcode' ? (
                      <div>
                        <Label htmlFor="qz-pass">
                          Quiz Passcode {detail.quiz.hasPasscode ? '(leave blank to keep existing)' : ''}
                        </Label>
                        <Input
                          id="qz-pass"
                          type="password"
                          value={passcode}
                          onChange={(e) => setPasscode(e.target.value)}
                        />
                      </div>
                    ) : null}

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <Label htmlFor="qz-start">Window Opens (optional)</Label>
                        <Input
                          id="qz-start"
                          type="datetime-local"
                          value={startsAtLocal}
                          onChange={(e) => setStartsAtLocal(e.target.value)}
                        />
                      </div>
                      <div>
                        <Label htmlFor="qz-end">Window Closes (optional)</Label>
                        <Input
                          id="qz-end"
                          type="datetime-local"
                          value={endsAtLocal}
                          onChange={(e) => setEndsAtLocal(e.target.value)}
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 rounded-lg border border-slate-200 bg-slate-50/60 p-3 text-xs">
                      {(
                        [
                          ['shuffleQuestions', 'Shuffle questions'],
                          ['shuffleOptions', 'Shuffle MCQ options'],
                          ['allowNavigation', 'Allow back/palette navigation'],
                          ['allowMarkForReview', 'Allow mark for review'],
                          ['showCalculator', 'Enable scientific calculator'],
                          ['requireFullscreen', 'Prompt fullscreen mode'],
                          ['negativeMarkingFloorZero', 'Floor negative score at 0'],
                          ['partialCreditEnabled', 'Allow multi-MCQ partial credit'],
                          ['lateJoinAllowed', 'Allow late live joins'],
                        ] as Array<[keyof QuizConfig, string]>
                      ).map(([key, label]) => (
                        <label
                          key={key}
                          className="flex items-center gap-2 cursor-pointer text-slate-700"
                        >
                          <input
                            type="checkbox"
                            checked={Boolean(config[key])}
                            onChange={(e) =>
                              setConfig((prev) => ({
                                ...prev,
                                [key]: e.target.checked,
                              }))
                            }
                            className="accent-indigo-600"
                          />
                          <span>{label}</span>
                        </label>
                      ))}
                    </div>

                    {/* Stratified Pools Config */}
                    <div className="space-y-2 rounded-lg border border-slate-200 p-3">
                      <div className="flex items-center justify-between">
                        <div>
                          <p className="text-sm font-medium text-slate-900">
                            Stratified Question Pools
                          </p>
                          <p className="text-xs text-slate-500">
                            Sample N questions randomly per participant from tagged pool
                            groups.
                          </p>
                        </div>
                        <Button size="sm" variant="outline" onClick={addPoolRow}>
                          <Plus className="h-3.5 w-3.5" />
                          Add Pool
                        </Button>
                      </div>
                      {config.pools.map((pool, idx) => (
                        <div
                          key={idx}
                          className="grid grid-cols-1 sm:grid-cols-4 gap-2 items-center"
                        >
                          <Input
                            placeholder="Pool key (e.g. algebra)"
                            value={pool.poolGroup}
                            onChange={(e) => {
                              const val = e.target.value;
                              setConfig((prev) => ({
                                ...prev,
                                pools: prev.pools.map((p, i) =>
                                  i === idx ? { ...p, poolGroup: val } : p
                                ),
                              }));
                            }}
                          />
                          <Input
                            placeholder="Label"
                            value={pool.label ?? ''}
                            onChange={(e) => {
                              const val = e.target.value;
                              setConfig((prev) => ({
                                ...prev,
                                pools: prev.pools.map((p, i) =>
                                  i === idx ? { ...p, label: val } : p
                                ),
                              }));
                            }}
                          />
                          <Input
                            type="number"
                            min="1"
                            placeholder="Pick count"
                            value={pool.count}
                            onChange={(e) => {
                              const val = Math.max(1, Number(e.target.value) || 1);
                              setConfig((prev) => ({
                                ...prev,
                                pools: prev.pools.map((p, i) =>
                                  i === idx ? { ...p, count: val } : p
                                ),
                              }));
                            }}
                          />
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() =>
                              setConfig((prev) => ({
                                ...prev,
                                pools: prev.pools.filter((_, i) => i !== idx),
                              }))
                            }
                          >
                            <Trash2 className="h-3.5 w-3.5 text-rose-600" />
                            Remove
                          </Button>
                        </div>
                      ))}
                    </div>

                    <Button isLoading={busy} onClick={() => void handleSaveSettings()}>
                      Save Configuration
                    </Button>
                  </TabsContent>

                  {/* Questions / Snapshots Tab */}
                  <TabsContent value="questions" className="space-y-4">
                    {!isDraft ? (
                      <div className="space-y-2.5">
                        <Alert variant="info" title="Immutable Quiz Snapshots">
                          These question versions were pinned at publish time. Future edits in
                          the Question Bank will not mutate this exam.
                        </Alert>
                        {detail.snapshots.map((s, idx) => (
                          <div
                            key={s.id}
                            className="rounded-lg border border-slate-200 p-3 flex items-start justify-between gap-3 text-sm"
                          >
                            <div className="space-y-1">
                              <div className="flex items-center gap-1.5">
                                <Badge variant="outline">Q{idx + 1}</Badge>
                                <Badge variant="indigo">{s.snapshot.type}</Badge>
                                <Badge variant="default" className="tabular-nums">
                                  +{s.marksOverride ?? s.snapshot.marks} / -
                                  {s.negativeMarksOverride ?? s.snapshot.negativeMarks}
                                </Badge>
                                {s.poolGroup ? (
                                  <Badge variant="warning">Pool: {s.poolGroup}</Badge>
                                ) : null}
                              </div>
                              <p className="text-slate-800">{s.snapshot.stemMd}</p>
                            </div>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <div className="space-y-4">
                        <div className="space-y-2">
                          <div className="flex items-center justify-between">
                            <p className="text-sm font-medium text-slate-900">
                              Selected Questions ({questionItems.length})
                            </p>
                            <Button
                              size="sm"
                              isLoading={busy}
                              onClick={() => void handleSaveSettings()}
                            >
                              Save Question Selection
                            </Button>
                          </div>

                          {questionItems.length === 0 ? (
                            <p className="text-xs text-slate-500">
                              Select questions below from your Question Banks.
                            </p>
                          ) : (
                            <div className="space-y-2 max-h-60 overflow-y-auto">
                              {questionItems.map((item, idx) => {
                                const preview = detail.draftPreviews.find(
                                  (d) => d.questionId === item.questionId
                                );
                                const picked = pickerMap.get(item.questionId);
                                const stem =
                                  picked?.currentVersion?.stemMd ??
                                  preview?.stemMd ??
                                  item.questionId;
                                return (
                                  <div
                                    key={item.questionId}
                                    className="rounded-lg border border-slate-200 p-2.5 flex flex-wrap items-center justify-between gap-2 text-xs"
                                  >
                                    <span className="font-medium text-slate-800 flex-1 min-w-44 truncate">
                                      {idx + 1}. {stem}
                                    </span>
                                    <div className="flex items-center gap-2">
                                      <Input
                                        placeholder="Pool group (optional)"
                                        value={item.poolGroup ?? ''}
                                        onChange={(e) => {
                                          const val = e.target.value || null;
                                          setQuestionItems((prev) =>
                                            prev.map((p) =>
                                              p.questionId === item.questionId
                                                ? { ...p, poolGroup: val }
                                                : p
                                            )
                                          );
                                        }}
                                        className="h-7 w-32 text-xs"
                                      />
                                      <Input
                                        type="number"
                                        step="0.25"
                                        placeholder="Marks"
                                        value={item.marksOverride ?? ''}
                                        onChange={(e) => {
                                          const val = e.target.value
                                            ? Number(e.target.value)
                                            : null;
                                          setQuestionItems((prev) =>
                                            prev.map((p) =>
                                              p.questionId === item.questionId
                                                ? { ...p, marksOverride: val }
                                                : p
                                            )
                                          );
                                        }}
                                        className="h-7 w-20 text-xs"
                                      />
                                      <Button
                                        size="sm"
                                        variant="ghost"
                                        onClick={() =>
                                          toggleQuestionInDraft(item.questionId)
                                        }
                                      >
                                        <Trash2 className="h-3.5 w-3.5 text-rose-600" />
                                      </Button>
                                    </div>
                                  </div>
                                );
                              })}
                            </div>
                          )}
                        </div>

                        <div className="border-t pt-3 space-y-2.5">
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                            <select
                              aria-label="Pick from Question Bank"
                              value={pickerBankId}
                              onChange={(e) => setPickerBankId(e.target.value)}
                              className="h-9 rounded-lg border border-slate-300 bg-white px-2.5 text-sm"
                            >
                              {banks.map((b) => (
                                <option key={b.id} value={b.id}>
                                  {b.title} ({b.questionCount ?? 0})
                                </option>
                              ))}
                            </select>
                            <Input
                              placeholder="Filter bank questions..."
                              value={pickerSearch}
                              onChange={(e) => setPickerSearch(e.target.value)}
                            />
                          </div>

                          <div className="max-h-72 overflow-y-auto space-y-1.5">
                            {pickerQuestions.map((q) => {
                              const selected = questionItems.some(
                                (i) => i.questionId === q.id
                              );
                              return (
                                <label
                                  key={q.id}
                                  className="flex items-start gap-2.5 rounded-lg border border-slate-200 px-3 py-2 text-xs hover:bg-slate-50 cursor-pointer"
                                >
                                  <input
                                    type="checkbox"
                                    checked={selected}
                                    onChange={() => toggleQuestionInDraft(q.id)}
                                    className="mt-0.5 accent-indigo-600"
                                  />
                                  <div className="min-w-0 flex-1">
                                    <p className="text-slate-900 font-medium line-clamp-2">
                                      {q.currentVersion?.stemMd}
                                    </p>
                                    <p className="text-slate-500">
                                      {q.currentVersion?.type} ·{' '}
                                      {q.currentVersion?.difficulty} · +
                                      {q.currentVersion?.marks} marks
                                    </p>
                                  </div>
                                </label>
                              );
                            })}
                          </div>
                        </div>
                      </div>
                    )}
                  </TabsContent>

                  {/* Roster Tab */}
                  <TabsContent value="roster" className="space-y-4">
                    <form onSubmit={handleUploadRoster} className="space-y-3">
                      <Label htmlFor="roster-csv">
                        Upload Roster CSV (<code>identifier,displayName,maxAttempts</code>)
                      </Label>
                      <Textarea
                        id="roster-csv"
                        rows={4}
                        placeholder={
                          'identifier,displayName,maxAttempts\nalice@edu.org,Alice,1\nSTU-102,Bob,2'
                        }
                        value={rosterCsvText}
                        onChange={(e) => setRosterCsvText(e.target.value)}
                        className="font-mono text-xs"
                      />
                      <Button type="submit" size="sm" isLoading={busy}>
                        <Users className="h-3.5 w-3.5" />
                        Save Roster Entries
                      </Button>
                    </form>

                    {roster.length > 0 ? (
                      <div className="space-y-1.5 max-h-64 overflow-y-auto">
                        {roster.map((entry) => (
                          <div
                            key={entry.id}
                            className="flex items-center justify-between rounded-lg border border-slate-200 px-3 py-2 text-xs"
                          >
                            <div>
                              <span className="font-mono font-medium text-slate-900">
                                {entry.identifier}
                              </span>{' '}
                              — <span className="text-slate-700">{entry.displayName}</span>{' '}
                              <Badge variant="outline" className="ml-1 tabular-nums">
                                max {entry.maxAttempts}
                              </Badge>
                            </div>
                            <Button
                              size="sm"
                              variant="ghost"
                              onClick={async () => {
                                await quizzesApi.deleteRosterEntry(
                                  detail.quiz.id,
                                  entry.id
                                );
                                await loadQuizDetail(detail.quiz.id);
                              }}
                            >
                              <Trash2 className="h-3.5 w-3.5 text-rose-600" />
                            </Button>
                          </div>
                        ))}
                      </div>
                    ) : null}
                  </TabsContent>

                  {/* Regrade & Manual Override Tab */}
                  {!isDraft ? (
                    <TabsContent value="regrade">
                      <RegradeAndAttemptsPanel
                        quizId={detail.quiz.id}
                        snapshots={detail.snapshots}
                        onRefresh={() => loadQuizDetail(detail.quiz.id)}
                      />
                    </TabsContent>
                  ) : null}
                </Tabs>
              </CardContent>
            </Card>
          )}
        </div>
      </div>

      {/* Create Quiz Dialog */}
      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent onClose={() => setCreateOpen(false)}>
          <DialogHeader>
            <DialogTitle>Create New Quiz</DialogTitle>
            <DialogDescription>
              Start a draft quiz, configure pools and schedule, and publish when ready.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleCreateQuiz} className="space-y-3">
            <div>
              <Label htmlFor="new-qz-title">Quiz Title</Label>
              <Input
                id="new-qz-title"
                required
                placeholder="e.g. Physics 101 Midterm"
                value={newTitle}
                onChange={(e) => setNewTitle(e.target.value)}
              />
            </div>
            <div>
              <Label htmlFor="new-qz-mode">Quiz Mode</Label>
              <select
                id="new-qz-mode"
                value={newMode}
                onChange={(e) => setNewMode(e.target.value as QuizMode)}
                className="w-full h-9 rounded-lg border border-slate-300 bg-white px-2.5 text-sm"
              >
                <option value="practice">Practice</option>
                <option value="scheduled">Scheduled Exam</option>
                <option value="live">Live Multiplayer</option>
              </select>
            </div>
            <div>
              <Label htmlFor="new-qz-access">Access Mode</Label>
              <select
                id="new-qz-access"
                value={newAccessMode}
                onChange={(e) => setNewAccessMode(e.target.value as QuizAccessMode)}
                className="w-full h-9 rounded-lg border border-slate-300 bg-white px-2.5 text-sm"
              >
                <option value="open_guest">Open / Guest Code</option>
                <option value="passcode">Passcode Protected</option>
                <option value="roster_verified">Verified Roster</option>
              </select>
            </div>
            {newAccessMode === 'passcode' ? (
              <div>
                <Label htmlFor="new-qz-pass">Passcode</Label>
                <Input
                  id="new-qz-pass"
                  required
                  type="password"
                  value={newPasscode}
                  onChange={(e) => setNewPasscode(e.target.value)}
                />
              </div>
            ) : null}
            <DialogFooter>
              <Button variant="outline" onClick={() => setCreateOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" isLoading={busy}>
                Create Draft
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}

export default QuizzesPage;
