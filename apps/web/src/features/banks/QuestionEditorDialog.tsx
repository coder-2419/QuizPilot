import * as React from 'react';
import { Plus, Trash2 } from 'lucide-react';
import type {
  AnswerKey,
  DifficultyLevel,
  PartialCreditMode,
  Question,
  QuestionGroup,
  QuestionOption,
  QuestionType,
  ShortAnswerRules,
} from '@quizpilot/shared';
import { MathText } from '../../components/MathText.js';
import {
  Alert,
  Badge,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  Label,
  Textarea,
} from '../../components/ui/index.js';
import type { UpsertQuestionInput } from './api.js';

export interface QuestionEditorDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  question: Question | null;
  groups: QuestionGroup[];
  defaultSubject?: string | null;
  onSave: (input: UpsertQuestionInput) => Promise<void>;
}

const DEFAULT_OPTIONS: QuestionOption[] = [
  { id: 'a', textMd: '' },
  { id: 'b', textMd: '' },
  { id: 'c', textMd: '' },
  { id: 'd', textMd: '' },
];

export function QuestionEditorDialog({
  open,
  onOpenChange,
  question,
  groups,
  defaultSubject,
  onSave,
}: QuestionEditorDialogProps): React.ReactElement {
  const ver = question?.currentVersion;

  const [type, setType] = React.useState<QuestionType>('single_mcq');
  const [stemMd, setStemMd] = React.useState('');
  const [options, setOptions] = React.useState<QuestionOption[]>(DEFAULT_OPTIONS);
  const [correctOptionId, setCorrectOptionId] = React.useState('a');
  const [correctOptionIds, setCorrectOptionIds] = React.useState<string[]>(['a']);
  const [partialCreditMode, setPartialCreditMode] = React.useState<PartialCreditMode>(
    'proportional_no_penalty'
  );
  const [correctBoolean, setCorrectBoolean] = React.useState(true);
  const [shortAnswersText, setShortAnswersText] = React.useState('');
  const [caseSensitive, setCaseSensitive] = React.useState(false);
  const [trimWhitespace, setTrimWhitespace] = React.useState(true);
  const [normalizeWhitespace, setNormalizeWhitespace] = React.useState(true);
  const [shortNumericTolerance, setShortNumericTolerance] = React.useState('');
  const [shortUnit, setShortUnit] = React.useState('');
  const [numericTarget, setNumericTarget] = React.useState('0');
  const [numericTolerance, setNumericTolerance] = React.useState('0');
  const [numericUnit, setNumericUnit] = React.useState('');
  const [explanationMd, setExplanationMd] = React.useState('');
  const [difficulty, setDifficulty] = React.useState<DifficultyLevel>('medium');
  const [subject, setSubject] = React.useState('');
  const [topic, setTopic] = React.useState('');
  const [tagsText, setTagsText] = React.useState('');
  const [marks, setMarks] = React.useState('1');
  const [negativeMarks, setNegativeMarks] = React.useState('0');
  const [groupId, setGroupId] = React.useState('');
  const [showPreview, setShowPreview] = React.useState(true);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!open) return;
    setError(null);
    if (ver) {
      setType(ver.type);
      setStemMd(ver.stemMd);
      setOptions(
        ver.options.length > 0
          ? ver.options
          : DEFAULT_OPTIONS.map((o) => ({ ...o }))
      );
      setExplanationMd(ver.explanationMd ?? '');
      setDifficulty(ver.difficulty);
      setSubject(ver.subject ?? '');
      setTopic(ver.topic ?? '');
      setTagsText(ver.tags.join(', '));
      setMarks(String(ver.marks));
      setNegativeMarks(String(ver.negativeMarks));
      setGroupId(question?.groupId ?? '');

      if (ver.answerKey?.type === 'single_mcq') {
        setCorrectOptionId(ver.answerKey.correctOptionId);
      } else if (ver.answerKey?.type === 'multi_mcq') {
        setCorrectOptionIds(ver.answerKey.correctOptionIds);
        setPartialCreditMode(
          ver.answerKey.partialCreditMode ?? 'proportional_no_penalty'
        );
      } else if (ver.answerKey?.type === 'true_false') {
        setCorrectBoolean(ver.answerKey.correctBoolean);
      } else if (ver.answerKey?.type === 'short_answer') {
        setShortAnswersText(
          (ver.shortAnswerRules?.acceptedAnswers ?? ver.answerKey.acceptedAnswers).join('\n')
        );
      } else if (ver.answerKey?.type === 'numeric') {
        setNumericTarget(String(ver.answerKey.targetValue));
        setNumericTolerance(String(ver.answerKey.tolerance));
        setNumericUnit(ver.answerKey.unit ?? '');
      }

      if (ver.shortAnswerRules) {
        setCaseSensitive(ver.shortAnswerRules.caseSensitive);
        setTrimWhitespace(ver.shortAnswerRules.trimWhitespace);
        setNormalizeWhitespace(ver.shortAnswerRules.normalizeWhitespace);
        setShortNumericTolerance(
          ver.shortAnswerRules.numericTolerance != null
            ? String(ver.shortAnswerRules.numericTolerance)
            : ''
        );
        setShortUnit(ver.shortAnswerRules.unit ?? '');
      }
    } else {
      setType('single_mcq');
      setStemMd('');
      setOptions(DEFAULT_OPTIONS.map((o) => ({ ...o })));
      setCorrectOptionId('a');
      setCorrectOptionIds(['a']);
      setPartialCreditMode('proportional_no_penalty');
      setCorrectBoolean(true);
      setShortAnswersText('');
      setCaseSensitive(false);
      setTrimWhitespace(true);
      setNormalizeWhitespace(true);
      setShortNumericTolerance('');
      setShortUnit('');
      setNumericTarget('0');
      setNumericTolerance('0');
      setNumericUnit('');
      setExplanationMd('');
      setDifficulty('medium');
      setSubject(defaultSubject ?? '');
      setTopic('');
      setTagsText('');
      setMarks('1');
      setNegativeMarks('0');
      setGroupId('');
    }
  }, [open, question, ver, defaultSubject]);

  function addOption() {
    const nextChar = String.fromCharCode(97 + options.length);
    setOptions((prev) => [...prev, { id: nextChar, textMd: '' }]);
  }

  function removeOption(id: string) {
    if (options.length <= 2) return;
    setOptions((prev) => prev.filter((o) => o.id !== id));
    if (correctOptionId === id) {
      const remaining = options.find((o) => o.id !== id);
      if (remaining) setCorrectOptionId(remaining.id);
    }
    setCorrectOptionIds((prev) => prev.filter((x) => x !== id));
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);

    if (!stemMd.trim()) {
      setError('Question stem is required.');
      return;
    }

    const parsedMarks = Number(marks);
    const parsedNeg = Number(negativeMarks);
    if (!Number.isFinite(parsedMarks) || parsedMarks < 0) {
      setError('Marks must be a non-negative number.');
      return;
    }
    if (!Number.isFinite(parsedNeg) || parsedNeg < 0) {
      setError('Negative marks must be a non-negative number.');
      return;
    }

    let finalOptions: QuestionOption[] = [];
    let answerKey: AnswerKey | null = null;
    let shortAnswerRules: ShortAnswerRules | null = null;

    if (type === 'single_mcq' || type === 'multi_mcq') {
      finalOptions = options
        .map((o) => ({ ...o, textMd: o.textMd.trim() }))
        .filter((o) => o.textMd.length > 0);
      if (finalOptions.length < 2) {
        setError('MCQ questions require at least 2 non-empty options.');
        return;
      }
      const validIds = new Set(finalOptions.map((o) => o.id));
      if (type === 'single_mcq') {
        const chosen = validIds.has(correctOptionId)
          ? correctOptionId
          : finalOptions[0]!.id;
        answerKey = { type: 'single_mcq', correctOptionId: chosen };
      } else {
        const chosen = correctOptionIds.filter((id) => validIds.has(id));
        if (chosen.length === 0) {
          setError('Select at least one correct option for Multi-Select MCQ.');
          return;
        }
        answerKey = {
          type: 'multi_mcq',
          correctOptionIds: chosen,
          partialCreditMode,
        };
      }
    } else if (type === 'true_false') {
      answerKey = { type: 'true_false', correctBoolean };
    } else if (type === 'short_answer') {
      const accepted = shortAnswersText
        .split(/\r?\n/)
        .map((s) => s.trim())
        .filter(Boolean);
      if (accepted.length === 0) {
        setError('Provide at least one accepted short answer (one per line).');
        return;
      }
      answerKey = { type: 'short_answer', acceptedAnswers: accepted };
      const tolVal = shortNumericTolerance.trim()
        ? Number(shortNumericTolerance.trim())
        : null;
      shortAnswerRules = {
        acceptedAnswers: accepted,
        caseSensitive,
        trimWhitespace,
        normalizeWhitespace,
        numericTolerance:
          tolVal !== null && Number.isFinite(tolVal) && tolVal >= 0 ? tolVal : null,
        unit: shortUnit.trim() || null,
      };
    } else if (type === 'numeric') {
      const targetVal = Number(numericTarget);
      const tolVal = Number(numericTolerance || '0');
      if (!Number.isFinite(targetVal)) {
        setError('Target numeric value must be a valid number.');
        return;
      }
      if (!Number.isFinite(tolVal) || tolVal < 0) {
        setError('Tolerance must be 0 or greater.');
        return;
      }
      answerKey = {
        type: 'numeric',
        targetValue: targetVal,
        tolerance: tolVal,
        unit: numericUnit.trim() || null,
      };
    }

    const tags = tagsText
      .split(',')
      .map((t) => t.trim())
      .filter(Boolean);

    setBusy(true);
    try {
      await onSave({
        groupId: groupId || null,
        type,
        stemMd: stemMd.trim(),
        options: finalOptions,
        answerKey,
        shortAnswerRules,
        explanationMd: explanationMd.trim() || null,
        difficulty,
        subject: subject.trim() || null,
        topic: topic.trim() || null,
        tags,
        marks: parsedMarks,
        negativeMarks: parsedNeg,
      });
      onOpenChange(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save question.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        onClose={() => onOpenChange(false)}
        className="max-w-4xl w-[95vw] max-h-[90vh] overflow-y-auto"
      >
        <DialogHeader>
          <DialogTitle>
            {question
              ? `Edit Question (Creates v${(ver?.versionNum ?? 1) + 1})`
              : 'Add Question'}
          </DialogTitle>
          <DialogDescription>
            Supports Markdown + LaTeX math (<code className="text-xs">$...$</code> /{' '}
            <code className="text-xs">$$...$$</code>). Edits preserve immutable version
            history.
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
            <div>
              <Label htmlFor="q-type">Question Type</Label>
              <select
                id="q-type"
                value={type}
                onChange={(e) => setType(e.target.value as QuestionType)}
                className="w-full h-9 rounded-lg border border-slate-300 bg-white px-2.5 text-sm text-slate-900"
              >
                <option value="single_mcq">Single Choice (MCQ)</option>
                <option value="multi_mcq">Multi-Select MCQ</option>
                <option value="true_false">True / False</option>
                <option value="short_answer">Short Answer</option>
                <option value="numeric">Numeric</option>
              </select>
            </div>
            <div>
              <Label htmlFor="q-difficulty">Difficulty</Label>
              <select
                id="q-difficulty"
                value={difficulty}
                onChange={(e) => setDifficulty(e.target.value as DifficultyLevel)}
                className="w-full h-9 rounded-lg border border-slate-300 bg-white px-2.5 text-sm text-slate-900"
              >
                <option value="easy">Easy</option>
                <option value="medium">Medium</option>
                <option value="hard">Hard</option>
              </select>
            </div>
            <div>
              <Label htmlFor="q-marks">Marks</Label>
              <Input
                id="q-marks"
                type="number"
                step="0.25"
                min="0"
                value={marks}
                onChange={(e) => setMarks(e.target.value)}
              />
            </div>
            <div>
              <Label htmlFor="q-neg-marks">Negative Marks</Label>
              <Input
                id="q-neg-marks"
                type="number"
                step="0.25"
                min="0"
                value={negativeMarks}
                onChange={(e) => setNegativeMarks(e.target.value)}
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <Label htmlFor="q-subject">Subject</Label>
              <Input
                id="q-subject"
                placeholder="e.g. Physics"
                value={subject}
                onChange={(e) => setSubject(e.target.value)}
              />
            </div>
            <div>
              <Label htmlFor="q-topic">Topic</Label>
              <Input
                id="q-topic"
                placeholder="e.g. Kinematics"
                value={topic}
                onChange={(e) => setTopic(e.target.value)}
              />
            </div>
            <div>
              <Label htmlFor="q-group">Shared Stimulus Group</Label>
              <select
                id="q-group"
                value={groupId}
                onChange={(e) => setGroupId(e.target.value)}
                className="w-full h-9 rounded-lg border border-slate-300 bg-white px-2.5 text-sm text-slate-900"
              >
                <option value="">None (standalone)</option>
                {groups.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.title || `Group ${g.id.slice(-6)}`}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <div className="flex items-center justify-between mb-1.5">
              <Label htmlFor="q-stem" className="mb-0">
                Question Stem (Markdown + KaTeX)
              </Label>
              <button
                type="button"
                onClick={() => setShowPreview((p) => !p)}
                className="text-xs font-medium text-indigo-700 hover:text-indigo-900 cursor-pointer"
              >
                {showPreview ? 'Hide Live Preview' : 'Show Live Preview'}
              </button>
            </div>
            <div className={showPreview ? 'grid grid-cols-1 md:grid-cols-2 gap-3' : ''}>
              <Textarea
                id="q-stem"
                rows={4}
                placeholder="Enter question text, e.g. Evaluate $\int_0^\pi \sin(x)\,dx$."
                value={stemMd}
                onChange={(e) => setStemMd(e.target.value)}
              />
              {showPreview ? (
                <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-sm min-h-24 overflow-auto">
                  <div className="text-[11px] font-medium text-slate-500 mb-1">
                    Preview
                  </div>
                  {stemMd.trim() ? (
                    <MathText content={stemMd} />
                  ) : (
                    <span className="text-slate-400">Rendered stem appears here</span>
                  )}
                </div>
              ) : null}
            </div>
          </div>

          {type === 'single_mcq' || type === 'multi_mcq' ? (
            <div className="space-y-2.5">
              <div className="flex items-center justify-between">
                <Label className="mb-0">
                  Options ({type === 'single_mcq' ? 'Select 1 correct' : 'Select all correct'})
                </Label>
                {type === 'multi_mcq' ? (
                  <div className="flex items-center gap-2">
                    <span className="text-xs text-slate-600">Partial Credit:</span>
                    <select
                      value={partialCreditMode}
                      onChange={(e) =>
                        setPartialCreditMode(e.target.value as PartialCreditMode)
                      }
                      className="h-7 rounded border border-slate-300 bg-white px-2 text-xs"
                    >
                      <option value="none">None (all-or-nothing)</option>
                      <option value="proportional_no_penalty">
                        Proportional (no negative)
                      </option>
                      <option value="proportional_with_penalty">
                        Proportional (with penalty)
                      </option>
                    </select>
                  </div>
                ) : null}
              </div>

              <div className="space-y-2">
                {options.map((opt) => {
                  const isChecked =
                    type === 'single_mcq'
                      ? correctOptionId === opt.id
                      : correctOptionIds.includes(opt.id);
                  return (
                    <div key={opt.id} className="flex items-center gap-2">
                      <input
                        type={type === 'single_mcq' ? 'radio' : 'checkbox'}
                        name="correct-option"
                        aria-label={`Mark option ${opt.id.toUpperCase()} correct`}
                        checked={isChecked}
                        onChange={(e) => {
                          if (type === 'single_mcq') {
                            setCorrectOptionId(opt.id);
                          } else if (e.target.checked) {
                            setCorrectOptionIds((prev) =>
                              prev.includes(opt.id) ? prev : [...prev, opt.id]
                            );
                          } else {
                            setCorrectOptionIds((prev) =>
                              prev.filter((id) => id !== opt.id)
                            );
                          }
                        }}
                        className="h-4 w-4 accent-indigo-600 cursor-pointer"
                      />
                      <Badge variant="outline" className="w-7 justify-center uppercase">
                        {opt.id}
                      </Badge>
                      <Input
                        placeholder={`Option ${opt.id.toUpperCase()} text`}
                        value={opt.textMd}
                        onChange={(e) => {
                          const val = e.target.value;
                          setOptions((prev) =>
                            prev.map((o) =>
                              o.id === opt.id ? { ...o, textMd: val } : o
                            )
                          );
                        }}
                      />
                      {options.length > 2 ? (
                        <Button
                          variant="ghost"
                          size="icon"
                          onClick={() => removeOption(opt.id)}
                          aria-label={`Remove option ${opt.id}`}
                        >
                          <Trash2 className="h-4 w-4 text-slate-500" />
                        </Button>
                      ) : null}
                    </div>
                  );
                })}
              </div>

              {options.length < 8 ? (
                <Button variant="outline" size="sm" onClick={addOption}>
                  <Plus className="h-3.5 w-3.5" />
                  Add Option
                </Button>
              ) : null}
            </div>
          ) : null}

          {type === 'true_false' ? (
            <div>
              <Label>Correct Boolean Answer</Label>
              <div className="flex gap-3">
                {[true, false].map((val) => (
                  <label
                    key={String(val)}
                    className="flex items-center gap-2 rounded-lg border border-slate-200 px-3 py-2 text-sm cursor-pointer"
                  >
                    <input
                      type="radio"
                      name="tf-answer"
                      checked={correctBoolean === val}
                      onChange={() => setCorrectBoolean(val)}
                      className="accent-indigo-600"
                    />
                    <span>{val ? 'True' : 'False'}</span>
                  </label>
                ))}
              </div>
            </div>
          ) : null}

          {type === 'short_answer' ? (
            <div className="space-y-3 rounded-lg border border-slate-200 bg-slate-50/60 p-3">
              <div>
                <Label htmlFor="q-sa-answers">Accepted Answers (one alias per line)</Label>
                <Textarea
                  id="q-sa-answers"
                  rows={3}
                  placeholder={'Newton\'s Second Law\nF = ma'}
                  value={shortAnswersText}
                  onChange={(e) => setShortAnswersText(e.target.value)}
                />
              </div>
              <div className="flex flex-wrap gap-4 text-xs text-slate-700">
                <label className="flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={caseSensitive}
                    onChange={(e) => setCaseSensitive(e.target.checked)}
                    className="accent-indigo-600"
                  />
                  Case sensitive
                </label>
                <label className="flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={trimWhitespace}
                    onChange={(e) => setTrimWhitespace(e.target.checked)}
                    className="accent-indigo-600"
                  />
                  Trim whitespace
                </label>
                <label className="flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={normalizeWhitespace}
                    onChange={(e) => setNormalizeWhitespace(e.target.checked)}
                    className="accent-indigo-600"
                  />
                  Collapse internal spaces
                </label>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <Label htmlFor="q-sa-tol">Numeric Tolerance (optional)</Label>
                  <Input
                    id="q-sa-tol"
                    type="number"
                    step="0.001"
                    min="0"
                    placeholder="e.g. 0.05"
                    value={shortNumericTolerance}
                    onChange={(e) => setShortNumericTolerance(e.target.value)}
                  />
                </div>
                <div>
                  <Label htmlFor="q-sa-unit">Unit (optional)</Label>
                  <Input
                    id="q-sa-unit"
                    placeholder="e.g. m/s^2"
                    value={shortUnit}
                    onChange={(e) => setShortUnit(e.target.value)}
                  />
                </div>
              </div>
            </div>
          ) : null}

          {type === 'numeric' ? (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 rounded-lg border border-slate-200 bg-slate-50/60 p-3">
              <div>
                <Label htmlFor="q-num-target">Target Value</Label>
                <Input
                  id="q-num-target"
                  type="number"
                  step="any"
                  value={numericTarget}
                  onChange={(e) => setNumericTarget(e.target.value)}
                />
              </div>
              <div>
                <Label htmlFor="q-num-tol">Tolerance (±)</Label>
                <Input
                  id="q-num-tol"
                  type="number"
                  step="any"
                  min="0"
                  value={numericTolerance}
                  onChange={(e) => setNumericTolerance(e.target.value)}
                />
              </div>
              <div>
                <Label htmlFor="q-num-unit">Unit (optional)</Label>
                <Input
                  id="q-num-unit"
                  placeholder="e.g. kg, J"
                  value={numericUnit}
                  onChange={(e) => setNumericUnit(e.target.value)}
                />
              </div>
            </div>
          ) : null}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <Label htmlFor="q-tags">Tags (comma-separated)</Label>
              <Input
                id="q-tags"
                placeholder="calculus, integrals, midterm"
                value={tagsText}
                onChange={(e) => setTagsText(e.target.value)}
              />
            </div>
            <div>
              <Label htmlFor="q-explanation">Explanation (Markdown + KaTeX)</Label>
              <Textarea
                id="q-explanation"
                rows={2}
                placeholder="Shown after results are released..."
                value={explanationMd}
                onChange={(e) => setExplanationMd(e.target.value)}
              />
            </div>
          </div>

          {error ? (
            <Alert variant="error" title="Could not save question">
              {error}
            </Alert>
          ) : null}

          <DialogFooter>
            <Button variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" isLoading={busy}>
              {question ? 'Save New Version' : 'Create Question'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
