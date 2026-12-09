import { describe, expect, it } from 'vitest';
import { gradeAttempt, gradeQuestion, normalizeShortAnswer } from '../src/grading.js';
import {
  applyOptionOrder,
  buildOptionOrders,
  sampleQuizQuestions,
} from '../src/pools.js';
import {
  computeQuestionContentHash,
  computeQuestionContentHashSync,
  computeStemSimilarity,
  scanQuestionDuplicates,
} from '../src/duplicates.js';
import type { QuestionOption } from '../src/types.js';

describe('@quizpilot/shared/grading', () => {
  it('grades single_mcq and true_false deterministically with negative marking', () => {
    const mcq = {
      type: 'single_mcq' as const,
      answerKey: { type: 'single_mcq' as const, correctOptionId: 'b' },
      marks: 4,
      negativeMarks: 1,
    };

    expect(gradeQuestion(mcq, { type: 'single_mcq', optionId: 'b' })).toEqual({
      isCorrect: true,
      isUnanswered: false,
      awardedMarks: 4,
      needsManualReview: false,
    });
    expect(gradeQuestion(mcq, { type: 'single_mcq', optionId: 'a' })).toEqual({
      isCorrect: false,
      isUnanswered: false,
      awardedMarks: -1,
      needsManualReview: false,
    });
    expect(gradeQuestion(mcq, null)).toEqual({
      isCorrect: false,
      isUnanswered: true,
      awardedMarks: 0,
      needsManualReview: false,
    });

    const tf = {
      type: 'true_false' as const,
      answerKey: { type: 'true_false' as const, correctBoolean: true },
      marks: 2,
      negativeMarks: 0.5,
    };
    expect(gradeQuestion(tf, { type: 'true_false', value: true }).awardedMarks).toBe(2);
    expect(gradeQuestion(tf, { type: 'true_false', value: false }).awardedMarks).toBe(-0.5);
  });

  it('grades multi_mcq across none, proportional_no_penalty, and proportional_with_penalty modes', () => {
    const base = {
      type: 'multi_mcq' as const,
      marks: 4,
      negativeMarks: 1,
    };

    // Mode: none
    const noneQ = {
      ...base,
      answerKey: {
        type: 'multi_mcq' as const,
        correctOptionIds: ['a', 'b'],
        partialCreditMode: 'none' as const,
      },
    };
    expect(gradeQuestion(noneQ, { type: 'multi_mcq', optionIds: ['a', 'b'] }).awardedMarks).toBe(4);
    expect(gradeQuestion(noneQ, { type: 'multi_mcq', optionIds: ['a'] }).awardedMarks).toBe(-1);

    // Mode: proportional_no_penalty
    const noPenaltyQ = {
      ...base,
      answerKey: {
        type: 'multi_mcq' as const,
        correctOptionIds: ['a', 'b'],
        partialCreditMode: 'proportional_no_penalty' as const,
      },
    };
    expect(gradeQuestion(noPenaltyQ, { type: 'multi_mcq', optionIds: ['a'] }).awardedMarks).toBe(2);
    // Selecting a wrong option forfeits partial credit without going negative
    expect(gradeQuestion(noPenaltyQ, { type: 'multi_mcq', optionIds: ['a', 'c'] }).awardedMarks).toBe(0);
    expect(gradeQuestion(noPenaltyQ, { type: 'multi_mcq', optionIds: ['c'] }).awardedMarks).toBe(0);

    // Mode: proportional_with_penalty
    const withPenaltyQ = {
      ...base,
      answerKey: {
        type: 'multi_mcq' as const,
        correctOptionIds: ['a', 'b'],
        partialCreditMode: 'proportional_with_penalty' as const,
      },
    };
    expect(gradeQuestion(withPenaltyQ, { type: 'multi_mcq', optionIds: ['a'] }).awardedMarks).toBe(2);
    expect(gradeQuestion(withPenaltyQ, { type: 'multi_mcq', optionIds: ['a', 'c'] }).awardedMarks).toBe(1);
    expect(gradeQuestion(withPenaltyQ, { type: 'multi_mcq', optionIds: ['c'] }).awardedMarks).toBe(-1);

    // partialCreditEnabled: false overrides partial credit mode to none
    expect(
      gradeQuestion(noPenaltyQ, { type: 'multi_mcq', optionIds: ['a'] }, { partialCreditEnabled: false })
        .awardedMarks
    ).toBe(-1);
  });

  it('grades short_answer with normalization, aliases, punctuation handling, and numeric tolerance', () => {
    const q = {
      type: 'short_answer' as const,
      answerKey: {
        type: 'short_answer' as const,
        acceptedAnswers: ["Newton's Second Law", 'F = ma'],
      },
      shortAnswerRules: {
        acceptedAnswers: ["Newton's Second Law", 'F = ma', '9.81 m/s2'],
        caseSensitive: false,
        trimWhitespace: true,
        normalizeWhitespace: true,
        numericTolerance: 0.05,
        unit: 'm/s2',
      },
      marks: 3,
      negativeMarks: 0,
    };

    expect(
      gradeQuestion(q, { type: 'short_answer', text: '  newtons   second   law! ' }).isCorrect
    ).toBe(true);
    expect(
      gradeQuestion(q, { type: 'short_answer', text: 'f = ma' }).isCorrect
    ).toBe(true);
    expect(
      gradeQuestion(q, { type: 'short_answer', text: '9.8 m/s2' }).isCorrect
    ).toBe(true);
    expect(
      gradeQuestion(q, { type: 'short_answer', text: '9.5 m/s2' }).isCorrect
    ).toBe(false);
    expect(
      gradeQuestion(q, { type: 'short_answer', text: '   ' }).isUnanswered
    ).toBe(true);

    // Case-sensitive check
    const cs = {
      type: 'short_answer' as const,
      answerKey: { type: 'short_answer' as const, acceptedAnswers: ['NaCl'] },
      shortAnswerRules: {
        acceptedAnswers: ['NaCl'],
        caseSensitive: true,
        trimWhitespace: true,
        normalizeWhitespace: true,
      },
      marks: 2,
      negativeMarks: 1,
    };
    expect(gradeQuestion(cs, { type: 'short_answer', text: 'NaCl' }).isCorrect).toBe(true);
    expect(gradeQuestion(cs, { type: 'short_answer', text: 'nacl' }).isCorrect).toBe(false);
    expect(normalizeShortAnswer('  Hello,  World! ', null, true)).toBe('hello world');
  });

  it('grades numeric answers within targetValue +/- tolerance and handles units', () => {
    const numQ = {
      type: 'numeric' as const,
      answerKey: {
        type: 'numeric' as const,
        targetValue: 0.3,
        tolerance: 0.1,
        unit: 'kg',
      },
      marks: 5,
      negativeMarks: 1,
    };

    expect(gradeQuestion(numQ, { type: 'numeric', value: 0.4, unit: 'KG' }).isCorrect).toBe(true);
    expect(gradeQuestion(numQ, { type: 'numeric', value: 0.2 }).isCorrect).toBe(true);
    expect(gradeQuestion(numQ, { type: 'numeric', value: 0.45, unit: 'kg' }).isCorrect).toBe(false);
    expect(gradeQuestion(numQ, { type: 'numeric', value: 0.3, unit: 'g' }).isCorrect).toBe(false);
  });

  it('computes attempt totals, negativeMarkingFloorZero, and preserves manualOverride', () => {
    const questions = [
      {
        questionVersionId: 'qv1',
        type: 'single_mcq' as const,
        answerKey: { type: 'single_mcq' as const, correctOptionId: 'a' },
        marks: 1,
        negativeMarks: 2,
      },
      {
        questionVersionId: 'qv2',
        type: 'short_answer' as const,
        answerKey: { type: 'short_answer' as const, acceptedAnswers: ['entropy'] },
        marks: 4,
        negativeMarks: 0,
      },
      {
        questionVersionId: 'qv3',
        type: 'true_false' as const,
        answerKey: { type: 'true_false' as const, correctBoolean: true },
        marks: 2,
        negativeMarks: 0,
      },
    ];

    const floored = gradeAttempt({
      questions,
      answers: [
        { questionVersionId: 'qv1', answer: { type: 'single_mcq', optionId: 'b' } },
        { questionVersionId: 'qv2', answer: { type: 'short_answer', text: 'disorder' } },
      ],
      negativeMarkingFloorZero: true,
    });
    expect(floored.rawScore).toBe(-2);
    expect(floored.score).toBe(0);
    expect(floored.maxScore).toBe(7);
    expect(floored.incorrectCount).toBe(2);
    expect(floored.unansweredCount).toBe(1);

    const unfloored = gradeAttempt({
      questions,
      answers: [
        { questionVersionId: 'qv1', answer: { type: 'single_mcq', optionId: 'b' } },
        {
          questionVersionId: 'qv2',
          answer: { type: 'short_answer', text: 'disorder' },
          manualOverride: 3.5,
        },
      ],
      negativeMarkingFloorZero: false,
    });
    expect(unfloored.rawScore).toBe(1.5);
    expect(unfloored.score).toBe(1.5);
    expect(unfloored.correctCount).toBe(1);
    expect(unfloored.incorrectCount).toBe(1);
    expect(unfloored.unansweredCount).toBe(1);
  });
});

describe('@quizpilot/shared/pools', () => {
  it('samples stratified pools deterministically without replacement and applies overrides', () => {
    const candidates = [
      { questionVersionId: 'fixed1', orderIndex: 0, poolGroup: null },
      { questionVersionId: 'alg1', orderIndex: 1, poolGroup: 'algebra' },
      { questionVersionId: 'alg2', orderIndex: 2, poolGroup: 'algebra' },
      { questionVersionId: 'alg3', orderIndex: 3, poolGroup: 'algebra' },
      { questionVersionId: 'geo1', orderIndex: 4, poolGroup: 'geometry', marksOverride: 5 },
      { questionVersionId: 'geo2', orderIndex: 5, poolGroup: 'geometry' },
    ];

    const pools = [
      { poolGroup: 'algebra', count: 2, marksOverride: 2, negativeMarksOverride: 0.5 },
      { poolGroup: 'geometry', count: 1, marksOverride: 3 },
    ];

    const runA = sampleQuizQuestions(candidates, {
      pools,
      shuffleQuestions: true,
      seed: 'quiz1:att1',
    });
    const runB = sampleQuizQuestions(candidates, {
      pools,
      shuffleQuestions: true,
      seed: 'quiz1:att1',
    });
    const runOther = sampleQuizQuestions(candidates, {
      pools,
      shuffleQuestions: true,
      seed: 'quiz1:att99',
    });

    expect(runA).toEqual(runB);
    expect(runA.length).toBe(4); // 1 fixed + 2 algebra + 1 geometry
    expect(runA.some((q) => q.questionVersionId === 'fixed1')).toBe(true);
    expect(runA.filter((q) => q.poolGroup === 'algebra').length).toBe(2);
    expect(runA.filter((q) => q.poolGroup === 'geometry').length).toBe(1);

    const geoPicked = runA.find((q) => q.poolGroup === 'geometry')!;
    expect(geoPicked.effectiveMarksOverride).toBe(
      geoPicked.questionVersionId === 'geo1' ? 5 : 3
    );

    const algPicked = runA.find((q) => q.poolGroup === 'algebra')!;
    expect(algPicked.effectiveMarksOverride).toBe(2);
    expect(algPicked.effectiveNegativeMarksOverride).toBe(0.5);

    // Different seeds may choose different permutations
    expect(runOther.length).toBe(4);
  });

  it('builds deterministic option order permutations only for MCQ types', () => {
    const opts: QuestionOption[] = [
      { id: 'a', textMd: 'Alpha' },
      { id: 'b', textMd: 'Beta' },
      { id: 'c', textMd: 'Gamma' },
      { id: 'd', textMd: 'Delta' },
    ];

    const orders1 = buildOptionOrders(
      [
        { questionVersionId: 'q1', type: 'single_mcq', options: opts },
        {
          questionVersionId: 'q2',
          type: 'true_false',
          options: [
            { id: 't', textMd: 'True' },
            { id: 'f', textMd: 'False' },
          ],
        },
      ],
      { shuffleOptions: true, seed: 'seed-123' }
    );
    const orders2 = buildOptionOrders(
      [
        { questionVersionId: 'q1', type: 'single_mcq', options: opts },
        {
          questionVersionId: 'q2',
          type: 'true_false',
          options: [
            { id: 't', textMd: 'True' },
            { id: 'f', textMd: 'False' },
          ],
        },
      ],
      { shuffleOptions: true, seed: 'seed-123' }
    );

    expect(orders1).toEqual(orders2);
    expect(orders1.q2).toEqual(['t', 'f']);
    expect(new Set(orders1.q1)).toEqual(new Set(['a', 'b', 'c', 'd']));

    const reordered = applyOptionOrder(opts, orders1.q1);
    expect(reordered.map((o) => o.id)).toEqual(orders1.q1);
  });
});

describe('@quizpilot/shared/duplicates', () => {
  it('computes identical SHA-256 content hashes regardless of whitespace or option order', async () => {
    const q1 = {
      type: 'single_mcq' as const,
      stemMd: 'What is the derivative of $\\sin(x)$?',
      options: [
        { id: 'a', textMd: 'cos(x)' },
        { id: 'b', textMd: '-cos(x)' },
      ],
    };
    const q2 = {
      type: 'single_mcq' as const,
      stemMd: '  what is the derivative of sin(x) ',
      options: [
        { id: 'b', textMd: '-cos(x)' },
        { id: 'a', textMd: 'COS(X)' },
      ],
    };

    const syncHash1 = computeQuestionContentHashSync(q1);
    const asyncHash1 = await computeQuestionContentHash(q1);
    const syncHash2 = computeQuestionContentHashSync(q2);

    expect(syncHash1).toMatch(/^[0-9a-f]{64}$/);
    expect(syncHash1).toBe(asyncHash1);
    expect(syncHash1).toBe(syncHash2);

    const unicodeQ = {
      type: 'short_answer' as const,
      stemMd: 'Compute $\\alpha + \\beta$ for α=1, β=2 🚀',
    };
    expect(computeQuestionContentHashSync(unicodeQ)).toBe(
      await computeQuestionContentHash(unicodeQ)
    );
  });

  it('detects exact duplicates and near-duplicate n-gram Jaccard pairs across 300+ questions quickly', () => {
    const items = [
      {
        id: 'q1',
        type: 'single_mcq' as const,
        stemMd: 'Calculate the gravitational potential energy of a 5 kg mass at height 10 m.',
        options: [{ id: 'a', textMd: '490 J' }, { id: 'b', textMd: '50 J' }],
      },
      {
        id: 'q2',
        type: 'single_mcq' as const,
        stemMd: 'Calculate the gravitational potential energy of a 5kg mass at height 10m!',
        options: [{ id: 'a', textMd: '490 J' }, { id: 'b', textMd: '50 J' }],
      },
      {
        id: 'q3',
        type: 'single_mcq' as const,
        stemMd: 'Calculate the gravitational potential energy of a 6 kg mass at height 12 m.',
        options: [{ id: 'a', textMd: '490 J' }, { id: 'b', textMd: '50 J' }],
      },
    ];

    for (let i = 4; i <= 320; i++) {
      items.push({
        id: `q${i}`,
        type: 'single_mcq',
        stemMd: `Distinct synthetic benchmark question #${i} covering unique topic ${i * 7919} in thermodynamics.`,
        options: [
          { id: 'a', textMd: `Option alpha ${i}` },
          { id: 'b', textMd: `Option beta ${i}` },
        ],
      });
    }

    const start = Date.now();
    const report = scanQuestionDuplicates(items, { similarityThreshold: 0.72 });
    const elapsedMs = Date.now() - start;

    expect(report.totalScanned).toBe(320);
    expect(report.exactCount).toBe(0);
    expect(report.matches.some((m) => m.questionIdA === 'q1' && m.questionIdB === 'q2')).toBe(
      true
    );
    expect(report.matches.some((m) => m.questionIdA === 'q1' && m.questionIdB === 'q3')).toBe(
      true
    );
    expect(computeStemSimilarity(items[0]!.stemMd, items[2]!.stemMd)).toBeGreaterThan(0.7);
    expect(elapsedMs).toBeLessThan(1500);
  });
});
