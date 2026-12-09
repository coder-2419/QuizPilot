import * as React from 'react';
import { CheckCircle2, RefreshCw } from 'lucide-react';
import type { AnswerKey, QuizQuestionSnapshot } from '@quizpilot/shared';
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
  Input,
  Label,
} from '../../components/ui/index.js';
import { quizzesApi, type QuizAttemptWithAnswers } from './api.js';

export interface RegradeAndAttemptsPanelProps {
  quizId: string;
  snapshots: QuizQuestionSnapshot[];
  onRefresh: () => Promise<void>;
}

export function RegradeAndAttemptsPanel({
  quizId,
  snapshots,
  onRefresh,
}: RegradeAndAttemptsPanelProps): React.ReactElement {
  const [attempts, setAttempts] = React.useState<QuizAttemptWithAnswers[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [busy, setBusy] = React.useState(false);
  const [message, setMessage] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);

  // Errata patch state for one selected snapshot
  const [selectedQvid, setSelectedQvid] = React.useState(
    snapshots[0]?.questionVersionId ?? ''
  );
  const [patchMarks, setPatchMarks] = React.useState('');
  const [patchNegMarks, setPatchNegMarks] = React.useState('');
  const [patchCorrectSingle, setPatchCorrectSingle] = React.useState('');
  const [patchShortAliases, setPatchShortAliases] = React.useState('');
  const [patchExplanation, setPatchExplanation] = React.useState('');

  // Manual override drafts keyed by `${attemptId}:${qvid}`
  const [overrideInputs, setOverrideInputs] = React.useState<Record<string, string>>({});

  const loadAttempts = React.useCallback(async () => {
    setLoading(true);
    try {
      const res = await quizzesApi.listAttempts(quizId);
      setAttempts(res.attempts);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load attempts.');
    } finally {
      setLoading(false);
    }
  }, [quizId]);

  React.useEffect(() => {
    void loadAttempts();
  }, [loadAttempts]);

  React.useEffect(() => {
    const snap = snapshots.find((s) => s.questionVersionId === selectedQvid);
    if (!snap) return;
    setPatchMarks(String(snap.marksOverride ?? snap.snapshot.marks));
    setPatchNegMarks(
      String(snap.negativeMarksOverride ?? snap.snapshot.negativeMarks)
    );
    setPatchExplanation(snap.snapshot.explanationMd ?? '');
    if (snap.snapshot.answerKey?.type === 'single_mcq') {
      setPatchCorrectSingle(snap.snapshot.answerKey.correctOptionId);
    } else {
      setPatchCorrectSingle('');
    }
    if (snap.snapshot.answerKey?.type === 'short_answer') {
      setPatchShortAliases(snap.snapshot.answerKey.acceptedAnswers.join('\n'));
    } else {
      setPatchShortAliases('');
    }
  }, [selectedQvid, snapshots]);

  const snapMap = new Map(snapshots.map((s) => [s.questionVersionId, s]));

  async function handleRunRegrade(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedQvid) return;
    const target = snapMap.get(selectedQvid);
    if (!target) return;

    setBusy(true);
    setError(null);
    setMessage(null);

    try {
      let nextAnswerKey: AnswerKey | null | undefined = undefined;
      if (
        target.snapshot.type === 'single_mcq' &&
        patchCorrectSingle.trim().length > 0
      ) {
        nextAnswerKey = {
          type: 'single_mcq',
          correctOptionId: patchCorrectSingle.trim(),
        };
      } else if (
        target.snapshot.type === 'short_answer' &&
        patchShortAliases.trim().length > 0
      ) {
        nextAnswerKey = {
          type: 'short_answer',
          acceptedAnswers: patchShortAliases
            .split(/\r?\n/)
            .map((s) => s.trim())
            .filter(Boolean),
        };
      }

      const res = await quizzesApi.regradeQuiz(quizId, [
        {
          questionVersionId: selectedQvid,
          marks: patchMarks ? Number(patchMarks) : undefined,
          negativeMarks: patchNegMarks ? Number(patchNegMarks) : undefined,
          answerKey: nextAnswerKey,
          explanationMd: patchExplanation.trim() || null,
        },
      ]);

      setMessage(
        `Errata regrade complete: updated ${res.updatedQuestions} snapshot(s) and regraded ${res.regradedAttempts} attempt(s).`
      );
      await Promise.all([loadAttempts(), onRefresh()]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Regrade failed.');
    } finally {
      setBusy(false);
    }
  }

  async function handleSaveOverride(attemptId: string, qvid: string) {
    const raw = overrideInputs[`${attemptId}:${qvid}`];
    if (raw === undefined) return;
    const trimmed = raw.trim();
    const numeric = trimmed === '' ? null : Number(trimmed);
    if (numeric !== null && !Number.isFinite(numeric)) {
      setError('Manual override must be a valid number.');
      return;
    }

    setError(null);
    setMessage(null);
    try {
      await quizzesApi.overrideAttemptAnswer(attemptId, qvid, numeric);
      setMessage('Manual score override applied and attempt totals updated.');
      await loadAttempts();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Override failed.');
    }
  }

  const activeSnap = snapMap.get(selectedQvid);

  return (
    <div className="space-y-4">
      {error ? (
        <Alert variant="error" title="Error">
          {error}
        </Alert>
      ) : null}
      {message ? (
        <Alert variant="success" title="Updated">
          {message}
        </Alert>
      ) : null}

      {/* Errata Regrade Card */}
      <Card>
        <CardHeader>
          <CardTitle>Post-Exam Errata Regrade</CardTitle>
          <CardDescription>
            Correct a snapshotted answer key, marks, or explanation and deterministically
            recompute all submitted attempts (preserving manual overrides).
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleRunRegrade} className="space-y-3">
            <div>
              <Label htmlFor="regrade-qvid">Select Snapshotted Question</Label>
              <select
                id="regrade-qvid"
                value={selectedQvid}
                onChange={(e) => setSelectedQvid(e.target.value)}
                className="w-full h-9 rounded-lg border border-slate-300 bg-white px-2.5 text-sm"
              >
                {snapshots.map((s, idx) => (
                  <option key={s.questionVersionId} value={s.questionVersionId}>
                    Q{idx + 1}: {s.snapshot.stemMd.slice(0, 80)}
                  </option>
                ))}
              </select>
            </div>

            {activeSnap ? (
              <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3 space-y-3">
                <MathText content={activeSnap.snapshot.stemMd} className="text-sm" />
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <Label htmlFor="regrade-marks">Marks</Label>
                    <Input
                      id="regrade-marks"
                      type="number"
                      step="0.25"
                      min="0"
                      value={patchMarks}
                      onChange={(e) => setPatchMarks(e.target.value)}
                    />
                  </div>
                  <div>
                    <Label htmlFor="regrade-neg">Negative Marks</Label>
                    <Input
                      id="regrade-neg"
                      type="number"
                      step="0.25"
                      min="0"
                      value={patchNegMarks}
                      onChange={(e) => setPatchNegMarks(e.target.value)}
                    />
                  </div>
                  {activeSnap.snapshot.type === 'single_mcq' ? (
                    <div>
                      <Label htmlFor="regrade-single">Correct Option ID</Label>
                      <select
                        id="regrade-single"
                        value={patchCorrectSingle}
                        onChange={(e) => setPatchCorrectSingle(e.target.value)}
                        className="w-full h-9 rounded-lg border border-slate-300 bg-white px-2.5 text-sm"
                      >
                        {activeSnap.snapshot.options.map((opt) => (
                          <option key={opt.id} value={opt.id}>
                            {opt.id.toUpperCase()}: {opt.textMd.slice(0, 40)}
                          </option>
                        ))}
                      </select>
                    </div>
                  ) : null}
                </div>

                {activeSnap.snapshot.type === 'short_answer' ? (
                  <div>
                    <Label htmlFor="regrade-sa">
                      Accepted Short Answers (one per line)
                    </Label>
                    <textarea
                      id="regrade-sa"
                      rows={2}
                      value={patchShortAliases}
                      onChange={(e) => setPatchShortAliases(e.target.value)}
                      className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                    />
                  </div>
                ) : null}

                <div>
                  <Label htmlFor="regrade-exp">Explanation (optional)</Label>
                  <Input
                    id="regrade-exp"
                    value={patchExplanation}
                    onChange={(e) => setPatchExplanation(e.target.value)}
                  />
                </div>
              </div>
            ) : null}

            <Button type="submit" isLoading={busy}>
              <RefreshCw className="h-4 w-4" />
              Apply Erratum &amp; Regrade Attempts
            </Button>
          </form>
        </CardContent>
      </Card>

      {/* Attempts & Manual Override List */}
      <Card>
        <CardHeader>
          <CardTitle>Submitted Attempts &amp; Manual Short-Answer Overrides</CardTitle>
          <CardDescription>
            Review participant responses and override individual question marks when manual
            grading is needed.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          {loading ? (
            <p className="text-sm text-slate-500">Loading attempts...</p>
          ) : attempts.length === 0 ? (
            <p className="text-sm text-slate-500">
              No attempts recorded for this quiz yet.
            </p>
          ) : (
            attempts.map((att) => (
              <div
                key={att.id}
                className="rounded-lg border border-slate-200 p-3.5 space-y-2.5"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="text-sm font-semibold text-slate-900">
                      {att.displayName}
                    </p>
                    <p className="text-xs text-slate-500">
                      Started {new Date(att.startedAt).toLocaleString()}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <Badge variant="outline" className="capitalize">
                      {att.status.replace('_', ' ')}
                    </Badge>
                    <Badge variant="indigo" className="tabular-nums">
                      Score: {att.score ?? '-'} / {att.maxScore ?? '-'}
                    </Badge>
                  </div>
                </div>

                {att.answers && att.answers.length > 0 ? (
                  <div className="space-y-2 border-t border-slate-100 pt-2">
                    {att.answers.map((ans) => {
                      const snap = snapMap.get(ans.questionVersionId);
                      const key = `${att.id}:${ans.questionVersionId}`;
                      const inputVal =
                        overrideInputs[key] ??
                        (ans.manualOverride !== null ? String(ans.manualOverride) : '');

                      return (
                        <div
                          key={ans.id}
                          className="flex flex-wrap items-center justify-between gap-2 rounded bg-slate-50 px-2.5 py-2 text-xs"
                        >
                          <div className="min-w-0 flex-1 space-y-0.5">
                            <p className="font-medium text-slate-800 truncate">
                              {snap?.snapshot.stemMd ?? ans.questionVersionId}
                            </p>
                            <p className="text-slate-600">
                              Response:{' '}
                              <span className="font-mono">
                                {ans.answer ? JSON.stringify(ans.answer) : 'Unanswered'}
                              </span>{' '}
                              · Auto marks:{' '}
                              <strong className="tabular-nums">
                                {ans.awardedMarks ?? 0}
                              </strong>
                            </p>
                          </div>
                          <div className="flex items-center gap-1.5 shrink-0">
                            <Input
                              type="number"
                              step="0.25"
                              placeholder="Override"
                              value={inputVal}
                              onChange={(e) =>
                                setOverrideInputs((prev) => ({
                                  ...prev,
                                  [key]: e.target.value,
                                }))
                              }
                              className="h-7 w-24 text-xs"
                            />
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() =>
                                void handleSaveOverride(att.id, ans.questionVersionId)
                              }
                            >
                              <CheckCircle2 className="h-3.5 w-3.5" />
                              Set
                            </Button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                ) : null}
              </div>
            ))
          )}
        </CardContent>
      </Card>
    </div>
  );
}
