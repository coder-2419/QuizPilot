import * as React from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Edit3,
  FolderPlus,
  Save,
  XCircle,
} from 'lucide-react';
import type {
  DifficultyLevel,
  ExtractedQuestionDraft,
  QuestionBank,
  ReviewStatus,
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
  Input,
  Label,
  Textarea,
} from '../../components/ui/index.js';
import { MathText } from '../../components/MathText.js';
import { aiStudioApi } from './api.js';

export interface ReviewableDraft {
  draft: ExtractedQuestionDraft;
  status: ReviewStatus;
  savedQuestionId?: string;
}

export interface GeneratedDraftsReviewProps {
  items: ReviewableDraft[];
  banks: QuestionBank[];
  onBanksUpdated: (banks: QuestionBank[]) => void;
  onUpdateItems: (next: ReviewableDraft[]) => void;
}

export function GeneratedDraftsReview({
  items,
  banks,
  onBanksUpdated,
  onUpdateItems,
}: GeneratedDraftsReviewProps): React.ReactElement | null {
  const [editingTempId, setEditingTempId] = React.useState<string | null>(null);
  const [selectedBankId, setSelectedBankId] = React.useState<string>(
    banks[0]?.id ?? ''
  );
  const [creatingBank, setCreatingBank] = React.useState(false);
  const [newBankTitle, setNewBankTitle] = React.useState('');
  const [newBankSubject, setNewBankSubject] = React.useState('');
  const [saving, setSaving] = React.useState(false);
  const [saveMessage, setSaveMessage] = React.useState<{
    variant: 'success' | 'error';
    text: string;
  } | null>(null);

  React.useEffect(() => {
    if (!selectedBankId && banks.length > 0) {
      setSelectedBankId(banks[0]!.id);
    }
  }, [banks, selectedBankId]);

  if (items.length === 0) {
    return null;
  }

  const approvedUnsavedCount = items.filter(
    (item) => item.status === 'approved' && !item.savedQuestionId
  ).length;
  const pendingCount = items.filter((item) => item.status === 'pending').length;

  const setItemStatus = (tempId: string, status: ReviewStatus) => {
    onUpdateItems(
      items.map((item) =>
        item.draft.tempId === tempId ? { ...item, status } : item
      )
    );
  };

  const updateDraftField = (
    tempId: string,
    patch: Partial<ExtractedQuestionDraft>
  ) => {
    onUpdateItems(
      items.map((item) =>
        item.draft.tempId === tempId
          ? { ...item, draft: { ...item.draft, ...patch } }
          : item
      )
    );
  };

  const updateOptionText = (tempId: string, optionId: string, textMd: string) => {
    onUpdateItems(
      items.map((item) => {
        if (item.draft.tempId !== tempId) return item;
        return {
          ...item,
          draft: {
            ...item.draft,
            options: item.draft.options.map((opt) =>
              opt.id === optionId ? { ...opt, textMd } : opt
            ),
          },
        };
      })
    );
  };

  const handleApproveAllPending = () => {
    onUpdateItems(
      items.map((item) =>
        item.status === 'pending' ? { ...item, status: 'approved' } : item
      )
    );
  };

  const handleCreateQuickBank = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newBankTitle.trim()) return;
    setSaveMessage(null);
    try {
      const res = await aiStudioApi.createBank({
        title: newBankTitle.trim(),
        subject: newBankSubject.trim() || undefined,
      });
      const updated = [res.bank, ...banks];
      onBanksUpdated(updated);
      setSelectedBankId(res.bank.id);
      setNewBankTitle('');
      setNewBankSubject('');
      setCreatingBank(false);
    } catch (err) {
      setSaveMessage({
        variant: 'error',
        text: err instanceof Error ? err.message : 'Could not create bank.',
      });
    }
  };

  const handleSaveApprovedToBank = async () => {
    if (!selectedBankId) {
      setSaveMessage({
        variant: 'error',
        text: 'Select or create a destination Question Bank first.',
      });
      return;
    }

    const toSave = items.filter(
      (item) => item.status === 'approved' && !item.savedQuestionId
    );
    if (toSave.length === 0) {
      setSaveMessage({
        variant: 'error',
        text: 'Approve at least one unsaved draft before saving to a Question Bank.',
      });
      return;
    }

    setSaving(true);
    setSaveMessage(null);
    let savedCount = 0;
    const savedIds = new Map<string, string>();
    const failures: string[] = [];

    for (const item of toSave) {
      try {
        const res = await aiStudioApi.saveApprovedDraftToBank(
          selectedBankId,
          item.draft
        );
        savedIds.set(item.draft.tempId, res.question.id);
        savedCount++;
      } catch (err) {
        failures.push(
          err instanceof Error ? err.message : 'Failed to save draft'
        );
      }
    }

    onUpdateItems(
      items.map((item) => {
        const qid = savedIds.get(item.draft.tempId);
        return qid ? { ...item, savedQuestionId: qid } : item;
      })
    );
    setSaving(false);

    if (failures.length > 0) {
      setSaveMessage({
        variant: 'error',
        text: `Saved ${savedCount} question(s), ${failures.length} failed: ${failures[0]}`,
      });
    } else {
      setSaveMessage({
        variant: 'success',
        text: `Saved ${savedCount} approved AI-generated question(s) to bank (tagged extractionMode: ai_generated).`,
      });
    }
  };

  return (
    <Card className="border-indigo-200">
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <CardTitle className="flex items-center gap-2">
              <AlertTriangle className="h-4 w-4 text-amber-600" />
              Mandatory Human Review Queue ({items.length} Drafts)
            </CardTitle>
            <CardDescription>
              AI-generated drafts are staged here for accuracy verification. Only
              explicitly approved questions can be saved to a Question Bank.
            </CardDescription>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {pendingCount > 0 ? (
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={handleApproveAllPending}
              >
                <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
                Approve All Pending ({pendingCount})
              </Button>
            ) : null}
          </div>
        </div>
      </CardHeader>

      <CardContent className="space-y-4">
        <div className="rounded-lg border border-slate-200 bg-slate-50 p-3.5 space-y-3">
          <div className="flex flex-wrap items-end gap-3">
            <div className="flex-1 min-w-[220px]">
              <Label htmlFor="ai-target-bank">Destination Question Bank</Label>
              <select
                id="ai-target-bank"
                value={selectedBankId}
                onChange={(e) => setSelectedBankId(e.target.value)}
                className="h-9 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:border-indigo-600"
              >
                {banks.length === 0 ? (
                  <option value="">No question banks yet — create one</option>
                ) : (
                  banks.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.title}
                      {b.subject ? ` (${b.subject})` : ''}
                    </option>
                  ))
                )}
              </select>
            </div>

            <Button
              type="button"
              variant="outline"
              onClick={() => setCreatingBank((v) => !v)}
            >
              <FolderPlus className="h-4 w-4" />
              New Bank
            </Button>

            <Button
              type="button"
              variant="primary"
              isLoading={saving}
              disabled={approvedUnsavedCount === 0 || !selectedBankId}
              onClick={() => void handleSaveApprovedToBank()}
            >
              <Save className="h-4 w-4" />
              Save Approved to Bank ({approvedUnsavedCount})
            </Button>
          </div>

          {creatingBank ? (
            <form
              onSubmit={(e) => void handleCreateQuickBank(e)}
              className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-2 border-t border-slate-200"
            >
              <Input
                value={newBankTitle}
                onChange={(e) => setNewBankTitle(e.target.value)}
                placeholder="New bank title"
                required
              />
              <Input
                value={newBankSubject}
                onChange={(e) => setNewBankSubject(e.target.value)}
                placeholder="Subject (optional)"
              />
              <div className="flex items-center gap-2">
                <Button type="submit" size="sm" variant="secondary">
                  Create Bank
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={() => setCreatingBank(false)}
                >
                  Cancel
                </Button>
              </div>
            </form>
          ) : null}

          {saveMessage ? (
            <Alert variant={saveMessage.variant}>{saveMessage.text}</Alert>
          ) : null}
        </div>

        <div className="space-y-3">
          {items.map((item, idx) => {
            const { draft, status, savedQuestionId } = item;
            const isEditing = editingTempId === draft.tempId;

            return (
              <div
                key={draft.tempId}
                className={`rounded-xl border p-4 space-y-3 transition-colors ${
                  status === 'approved'
                    ? 'border-emerald-200 bg-emerald-50/25'
                    : status === 'rejected'
                      ? 'border-rose-200 bg-rose-50/25 opacity-75'
                      : 'border-slate-200 bg-white'
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Badge variant="navy">#{idx + 1}</Badge>
                    <Badge variant="indigo">{draft.type}</Badge>
                    <Badge variant="outline">{draft.difficulty}</Badge>
                    <Badge variant="warning">ai_generated</Badge>
                    <Badge
                      variant={
                        status === 'approved'
                          ? 'success'
                          : status === 'rejected'
                            ? 'danger'
                            : 'default'
                      }
                    >
                      {savedQuestionId ? 'saved' : status}
                    </Badge>
                    <span className="text-xs text-slate-500">
                      {draft.marks} mark{draft.marks === 1 ? '' : 's'}
                    </span>
                  </div>

                  {!savedQuestionId ? (
                    <div className="flex items-center gap-1.5">
                      <Button
                        type="button"
                        size="sm"
                        variant={status === 'approved' ? 'primary' : 'outline'}
                        onClick={() => setItemStatus(draft.tempId, 'approved')}
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        Approve
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() =>
                          setEditingTempId(isEditing ? null : draft.tempId)
                        }
                      >
                        <Edit3 className="h-3.5 w-3.5" />
                        {isEditing ? 'Done' : 'Edit'}
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant={status === 'rejected' ? 'destructive' : 'ghost'}
                        onClick={() => setItemStatus(draft.tempId, 'rejected')}
                      >
                        <XCircle className="h-3.5 w-3.5" />
                        Reject
                      </Button>
                    </div>
                  ) : null}
                </div>

                {isEditing ? (
                  <div className="space-y-3 pt-1">
                    <div>
                      <Label>Question Stem (Markdown / KaTeX)</Label>
                      <Textarea
                        rows={3}
                        value={draft.stemMd}
                        onChange={(e) =>
                          updateDraftField(draft.tempId, {
                            stemMd: e.target.value,
                          })
                        }
                      />
                    </div>

                    {draft.options.length > 0 ? (
                      <div className="space-y-2">
                        <Label>Options</Label>
                        {draft.options.map((opt) => (
                          <div key={opt.id} className="flex items-center gap-2">
                            <span className="w-8 text-xs font-mono uppercase text-slate-500">
                              {opt.id}
                            </span>
                            <Input
                              value={opt.textMd}
                              onChange={(e) =>
                                updateOptionText(
                                  draft.tempId,
                                  opt.id,
                                  e.target.value
                                )
                              }
                            />
                          </div>
                        ))}
                      </div>
                    ) : null}

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                      <div>
                        <Label>Difficulty</Label>
                        <select
                          value={draft.difficulty}
                          onChange={(e) =>
                            updateDraftField(draft.tempId, {
                              difficulty: e.target.value as DifficultyLevel,
                            })
                          }
                          className="h-9 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm"
                        >
                          <option value="easy">easy</option>
                          <option value="medium">medium</option>
                          <option value="hard">hard</option>
                        </select>
                      </div>
                      <div>
                        <Label>Topic</Label>
                        <Input
                          value={draft.topic ?? ''}
                          onChange={(e) =>
                            updateDraftField(draft.tempId, {
                              topic: e.target.value || null,
                            })
                          }
                        />
                      </div>
                      <div>
                        <Label>Marks</Label>
                        <Input
                          type="number"
                          min={0}
                          step={0.5}
                          value={draft.marks}
                          onChange={(e) =>
                            updateDraftField(draft.tempId, {
                              marks: Math.max(0, Number(e.target.value) || 0),
                            })
                          }
                        />
                      </div>
                    </div>

                    <div>
                      <Label>Explanation (Markdown / KaTeX)</Label>
                      <Textarea
                        rows={2}
                        value={draft.explanationMd ?? ''}
                        onChange={(e) =>
                          updateDraftField(draft.tempId, {
                            explanationMd: e.target.value || null,
                          })
                        }
                      />
                    </div>
                  </div>
                ) : (
                  <div className="space-y-2.5">
                    <MathText content={draft.stemMd} className="text-sm font-medium" />

                    {draft.options.length > 0 ? (
                      <ul className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-sm">
                        {draft.options.map((opt) => {
                          const isCorrect =
                            (draft.answerKey?.type === 'single_mcq' &&
                              draft.answerKey.correctOptionId === opt.id) ||
                            (draft.answerKey?.type === 'multi_mcq' &&
                              draft.answerKey.correctOptionIds.includes(opt.id));
                          return (
                            <li
                              key={opt.id}
                              className={`flex items-start gap-2 rounded-md border px-2.5 py-1.5 ${
                                isCorrect
                                  ? 'border-emerald-300 bg-emerald-50 text-emerald-950'
                                  : 'border-slate-200 bg-slate-50 text-slate-700'
                              }`}
                            >
                              <span className="font-mono text-xs uppercase font-semibold mt-0.5">
                                {opt.id}.
                              </span>
                              <MathText content={opt.textMd} inline />
                            </li>
                          );
                        })}
                      </ul>
                    ) : draft.answerKey ? (
                      <div className="text-xs text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-md px-2.5 py-1.5">
                        <strong>Answer Key:</strong>{' '}
                        {draft.answerKey.type === 'true_false'
                          ? String(draft.answerKey.correctBoolean)
                          : draft.answerKey.type === 'short_answer'
                            ? draft.answerKey.acceptedAnswers.join(' | ')
                            : draft.answerKey.type === 'numeric'
                              ? `${draft.answerKey.targetValue} (±${draft.answerKey.tolerance})${draft.answerKey.unit ? ` ${draft.answerKey.unit}` : ''}`
                              : ''}
                      </div>
                    ) : null}

                    {draft.explanationMd ? (
                      <div className="rounded-md bg-slate-50 border border-slate-200 px-3 py-2 text-xs text-slate-700">
                        <span className="font-semibold text-slate-800 block mb-0.5">
                          Draft Explanation:
                        </span>
                        <MathText content={draft.explanationMd} />
                      </div>
                    ) : null}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </CardContent>
    </Card>
  );
}
