import type {
  AnswerKey,
  PartialCreditMode,
  QuestionType,
  ShortAnswerRules,
  SubmittedAnswerValue,
} from './types.js';

export interface GradeQuestionInput {
  questionVersionId?: string;
  type: QuestionType;
  answerKey: AnswerKey | null;
  shortAnswerRules?: ShortAnswerRules | null;
  marks: number;
  negativeMarks: number;
}

export interface GradeQuestionOptions {
  partialCreditEnabled?: boolean;
  defaultPartialCreditMode?: PartialCreditMode;
}

export interface GradeQuestionResult {
  isCorrect: boolean;
  isUnanswered: boolean;
  awardedMarks: number;
  needsManualReview: boolean;
}

export interface AttemptAnswerInput {
  questionVersionId: string;
  answer: SubmittedAnswerValue | null;
  manualOverride?: number | null;
}

export interface AttemptQuestionGradeItem extends GradeQuestionResult {
  questionVersionId: string;
  effectiveMarks: number;
  manualOverride: number | null;
}

export interface GradeAttemptInput {
  questions: Array<GradeQuestionInput & { questionVersionId: string }>;
  answers: AttemptAnswerInput[];
  negativeMarkingFloorZero?: boolean;
  partialCreditEnabled?: boolean;
  defaultPartialCreditMode?: PartialCreditMode;
}

export interface GradeAttemptResult {
  score: number;
  rawScore: number;
  maxScore: number;
  correctCount: number;
  incorrectCount: number;
  unansweredCount: number;
  results: AttemptQuestionGradeItem[];
}

const SCORE_SCALE = 10_000;
const FLOAT_EPSILON = 1e-9;

export function roundScore(value: number): number {
  if (!Number.isFinite(value)) return 0;
  const rounded = Math.round(value * SCORE_SCALE) / SCORE_SCALE;
  return Object.is(rounded, -0) ? 0 : rounded;
}

/**
 * Normalizes a short-answer string according to configurable rules
 * (NFKC unicode normalization, smart quotes/dashes, trimming, whitespace collapsing,
 * case folding, and optional punctuation stripping).
 */
export function normalizeShortAnswer(
  raw: string,
  rules?: Partial<ShortAnswerRules> | null,
  stripPunctuation = false
): string {
  let text = raw
    .normalize('NFKC')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2010\u2011\u2012\u2013\u2014]/g, '-');

  if (rules?.trimWhitespace !== false) {
    text = text.trim();
  }

  if (stripPunctuation) {
    // Strip apostrophes without splitting contractions/possessives, and replace sentence punctuation with spaces
    // while preserving math operators (+, *, /, =, <, >)
    text = text
      .replace(/['"]/g, '')
      .replace(/[.,;:!?()[\]{}]/g, ' ')
      .replace(/-/g, ' ');
  }

  if (rules?.normalizeWhitespace !== false) {
    text = text.replace(/\s+/g, ' ').trim();
  }

  if (rules?.caseSensitive !== true) {
    text = text.toLowerCase();
  }

  return text;
}

function parseNumericWithOptionalUnit(
  raw: string,
  expectedUnit?: string | null
): number | null {
  const cleaned = raw.normalize('NFKC').trim();
  if (!cleaned) return null;

  const match = /^([+-]?(?:\d+(?:\.\d+)?|\.\d+)(?:[eE][+-]?\d+)?)(?:\s*(.*))?$/.exec(
    cleaned
  );
  if (!match) return null;

  const num = Number(match[1]);
  if (!Number.isFinite(num)) return null;

  const trailingUnit = (match[2] ?? '').trim();
  if (trailingUnit) {
    if (!expectedUnit) {
      return null;
    }
    if (trailingUnit.toLowerCase() !== expectedUnit.trim().toLowerCase()) {
      return null;
    }
  }

  return num;
}

function isShortAnswerMatch(
  submittedText: string,
  acceptedAnswers: string[],
  rules?: ShortAnswerRules | null
): boolean {
  if (acceptedAnswers.length === 0) return false;

  const subExact = normalizeShortAnswer(submittedText, rules, false);
  const subPunct = normalizeShortAnswer(submittedText, rules, true);

  for (const candidate of acceptedAnswers) {
    const candExact = normalizeShortAnswer(candidate, rules, false);
    if (subExact === candExact) {
      return true;
    }

    const candPunct = normalizeShortAnswer(candidate, rules, true);
    if (subPunct.length > 0 && subPunct === candPunct) {
      return true;
    }
  }

  const tolerance = rules?.numericTolerance;
  if (typeof tolerance === 'number' && Number.isFinite(tolerance) && tolerance >= 0) {
    const subNum = parseNumericWithOptionalUnit(submittedText, rules?.unit);
    if (subNum !== null) {
      for (const candidate of acceptedAnswers) {
        const candNum = parseNumericWithOptionalUnit(candidate, rules?.unit);
        if (
          candNum !== null &&
          Math.abs(subNum - candNum) <= tolerance + FLOAT_EPSILON
        ) {
          return true;
        }
      }
    }
  }

  return false;
}

function gradeMultiMcq(
  correctOptionIds: string[],
  submittedOptionIds: string[],
  marks: number,
  negativeMarks: number,
  mode: PartialCreditMode
): GradeQuestionResult {
  const uniqueSubmitted = new Set(submittedOptionIds.filter((id) => id.length > 0));
  if (uniqueSubmitted.size === 0) {
    return {
      isCorrect: false,
      isUnanswered: true,
      awardedMarks: 0,
      needsManualReview: false,
    };
  }

  const uniqueCorrect = new Set(correctOptionIds.filter((id) => id.length > 0));
  if (uniqueCorrect.size === 0) {
    return {
      isCorrect: false,
      isUnanswered: false,
      awardedMarks: 0,
      needsManualReview: true,
    };
  }

  let correctSelected = 0;
  let wrongSelected = 0;
  for (const id of uniqueSubmitted) {
    if (uniqueCorrect.has(id)) {
      correctSelected++;
    } else {
      wrongSelected++;
    }
  }

  const totalCorrect = uniqueCorrect.size;
  const isExact = correctSelected === totalCorrect && wrongSelected === 0;

  if (isExact) {
    return {
      isCorrect: true,
      isUnanswered: false,
      awardedMarks: roundScore(marks),
      needsManualReview: false,
    };
  }

  if (mode === 'none') {
    return {
      isCorrect: false,
      isUnanswered: false,
      awardedMarks: roundScore(-Math.abs(negativeMarks)),
      needsManualReview: false,
    };
  }

  if (mode === 'proportional_no_penalty') {
    if (wrongSelected > 0) {
      return {
        isCorrect: false,
        isUnanswered: false,
        awardedMarks: 0,
        needsManualReview: false,
      };
    }
    return {
      isCorrect: false,
      isUnanswered: false,
      awardedMarks: roundScore(marks * (correctSelected / totalCorrect)),
      needsManualReview: false,
    };
  }

  // proportional_with_penalty
  if (wrongSelected === 0) {
    return {
      isCorrect: false,
      isUnanswered: false,
      awardedMarks: roundScore(marks * (correctSelected / totalCorrect)),
      needsManualReview: false,
    };
  }

  const neg = Math.abs(negativeMarks);
  if (neg > 0) {
    if (correctSelected === 0) {
      return {
        isCorrect: false,
        isUnanswered: false,
        awardedMarks: roundScore(-neg),
        needsManualReview: false,
      };
    }
    const net = marks * (correctSelected / totalCorrect) - wrongSelected * neg;
    return {
      isCorrect: false,
      isUnanswered: false,
      awardedMarks: roundScore(Math.max(-neg, net)),
      needsManualReview: false,
    };
  }

  const proportionalNet = marks * ((correctSelected - wrongSelected) / totalCorrect);
  return {
    isCorrect: false,
    isUnanswered: false,
    awardedMarks: roundScore(proportionalNet),
    needsManualReview: false,
  };
}

/**
 * Deterministically grades a single submitted answer against its question version key.
 */
export function gradeQuestion(
  question: GradeQuestionInput,
  submitted: SubmittedAnswerValue | null | undefined,
  options: GradeQuestionOptions = {}
): GradeQuestionResult {
  const marks = Number.isFinite(question.marks) ? Math.max(0, question.marks) : 0;
  const negativeMarks = Number.isFinite(question.negativeMarks)
    ? Math.max(0, question.negativeMarks)
    : 0;

  if (!submitted) {
    return {
      isCorrect: false,
      isUnanswered: true,
      awardedMarks: 0,
      needsManualReview: false,
    };
  }

  if (submitted.type !== question.type) {
    return {
      isCorrect: false,
      isUnanswered: false,
      awardedMarks: roundScore(-negativeMarks),
      needsManualReview: false,
    };
  }

  const key = question.answerKey;

  if (question.type === 'short_answer') {
    if (submitted.type !== 'short_answer') {
      return {
        isCorrect: false,
        isUnanswered: true,
        awardedMarks: 0,
        needsManualReview: false,
      };
    }

    if (submitted.text.trim().length === 0) {
      return {
        isCorrect: false,
        isUnanswered: true,
        awardedMarks: 0,
        needsManualReview: false,
      };
    }

    const acceptedSet = new Set<string>();
    if (key?.type === 'short_answer') {
      for (const a of key.acceptedAnswers) acceptedSet.add(a);
    }
    if (question.shortAnswerRules?.acceptedAnswers) {
      for (const a of question.shortAnswerRules.acceptedAnswers) acceptedSet.add(a);
    }

    if (acceptedSet.size === 0) {
      return {
        isCorrect: false,
        isUnanswered: false,
        awardedMarks: 0,
        needsManualReview: true,
      };
    }

    const matched = isShortAnswerMatch(
      submitted.text,
      Array.from(acceptedSet),
      question.shortAnswerRules
    );

    return {
      isCorrect: matched,
      isUnanswered: false,
      awardedMarks: matched ? roundScore(marks) : roundScore(-negativeMarks),
      needsManualReview: false,
    };
  }

  if (!key || key.type !== question.type) {
    return {
      isCorrect: false,
      isUnanswered: false,
      awardedMarks: 0,
      needsManualReview: true,
    };
  }

  switch (key.type) {
    case 'single_mcq': {
      if (submitted.type !== 'single_mcq' || submitted.optionId.trim().length === 0) {
        return {
          isCorrect: false,
          isUnanswered: true,
          awardedMarks: 0,
          needsManualReview: false,
        };
      }
      const isCorrect = submitted.optionId === key.correctOptionId;
      return {
        isCorrect,
        isUnanswered: false,
        awardedMarks: isCorrect ? roundScore(marks) : roundScore(-negativeMarks),
        needsManualReview: false,
      };
    }

    case 'multi_mcq': {
      if (submitted.type !== 'multi_mcq') {
        return {
          isCorrect: false,
          isUnanswered: true,
          awardedMarks: 0,
          needsManualReview: false,
        };
      }
      const effectiveMode: PartialCreditMode =
        options.partialCreditEnabled === false
          ? 'none'
          : (key.partialCreditMode ?? options.defaultPartialCreditMode ?? 'none');
      return gradeMultiMcq(
        key.correctOptionIds,
        submitted.optionIds,
        marks,
        negativeMarks,
        effectiveMode
      );
    }

    case 'true_false': {
      if (submitted.type !== 'true_false') {
        return {
          isCorrect: false,
          isUnanswered: true,
          awardedMarks: 0,
          needsManualReview: false,
        };
      }
      const isCorrect = submitted.value === key.correctBoolean;
      return {
        isCorrect,
        isUnanswered: false,
        awardedMarks: isCorrect ? roundScore(marks) : roundScore(-negativeMarks),
        needsManualReview: false,
      };
    }

    case 'numeric': {
      if (submitted.type !== 'numeric' || !Number.isFinite(submitted.value)) {
        return {
          isCorrect: false,
          isUnanswered: true,
          awardedMarks: 0,
          needsManualReview: false,
        };
      }

      if (key.unit && submitted.unit && submitted.unit.trim().length > 0) {
        if (submitted.unit.trim().toLowerCase() !== key.unit.trim().toLowerCase()) {
          return {
            isCorrect: false,
            isUnanswered: false,
            awardedMarks: roundScore(-negativeMarks),
            needsManualReview: false,
          };
        }
      }

      const tolerance = Number.isFinite(key.tolerance) ? Math.max(0, key.tolerance) : 0;
      const isCorrect =
        Math.abs(submitted.value - key.targetValue) <= tolerance + FLOAT_EPSILON;

      return {
        isCorrect,
        isUnanswered: false,
        awardedMarks: isCorrect ? roundScore(marks) : roundScore(-negativeMarks),
        needsManualReview: false,
      };
    }
  }
}

/**
 * Deterministically grades a full attempt across its assigned questions,
 * honoring manual overrides and optional negative-marking floor at zero.
 */
export function gradeAttempt(input: GradeAttemptInput): GradeAttemptResult {
  const answerMap = new Map<string, AttemptAnswerInput>();
  for (const ans of input.answers) {
    answerMap.set(ans.questionVersionId, ans);
  }

  let rawScore = 0;
  let maxScore = 0;
  let correctCount = 0;
  let incorrectCount = 0;
  let unansweredCount = 0;
  const results: AttemptQuestionGradeItem[] = [];

  for (const q of input.questions) {
    const qMarks = Number.isFinite(q.marks) ? Math.max(0, q.marks) : 0;
    maxScore += qMarks;

    const entry = answerMap.get(q.questionVersionId);
    const graded = gradeQuestion(q, entry?.answer ?? null, {
      partialCreditEnabled: input.partialCreditEnabled,
      defaultPartialCreditMode: input.defaultPartialCreditMode,
    });

    const manualOverride =
      typeof entry?.manualOverride === 'number' && Number.isFinite(entry.manualOverride)
        ? roundScore(entry.manualOverride)
        : null;

    const effectiveMarks = manualOverride !== null ? manualOverride : graded.awardedMarks;
    const isCorrect =
      manualOverride !== null
        ? qMarks > 0
          ? manualOverride >= qMarks - FLOAT_EPSILON || manualOverride > 0
          : manualOverride >= 0
        : graded.isCorrect;

    const isUnanswered = manualOverride !== null ? false : graded.isUnanswered;

    if (isUnanswered) {
      unansweredCount++;
    } else if (isCorrect) {
      correctCount++;
    } else {
      incorrectCount++;
    }

    rawScore += effectiveMarks;

    results.push({
      questionVersionId: q.questionVersionId,
      isCorrect,
      isUnanswered,
      awardedMarks: graded.awardedMarks,
      effectiveMarks,
      manualOverride,
      needsManualReview: manualOverride !== null ? false : graded.needsManualReview,
    });
  }

  const roundedRaw = roundScore(rawScore);
  const roundedMax = roundScore(maxScore);
  const finalScore =
    input.negativeMarkingFloorZero !== false
      ? roundScore(Math.max(0, roundedRaw))
      : roundedRaw;

  return {
    score: finalScore,
    rawScore: roundedRaw,
    maxScore: roundedMax,
    correctCount,
    incorrectCount,
    unansweredCount,
    results,
  };
}
