import type { QuestionOption, QuestionType, QuizPoolConfig } from './types.js';

export interface PoolQuestionCandidate {
  questionVersionId: string;
  orderIndex: number;
  poolGroup: string | null;
  marksOverride?: number | null;
  negativeMarksOverride?: number | null;
}

export interface SampledPoolQuestion extends PoolQuestionCandidate {
  effectiveMarksOverride: number | null;
  effectiveNegativeMarksOverride: number | null;
}

export interface SampleQuizQuestionsOptions {
  pools?: QuizPoolConfig[];
  shuffleQuestions?: boolean;
  seed: string;
}

export interface OptionOrderCandidate {
  questionVersionId: string;
  type: QuestionType;
  options: QuestionOption[];
}

export interface BuildOptionOrdersOptions {
  shuffleOptions: boolean;
  seed: string;
}

/**
 * FNV-1a 32-bit string hash for seeding deterministic PRNGs.
 */
export function hashSeed(seed: string): number {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/**
 * Mulberry32 deterministic PRNG yielding numbers in [0, 1).
 */
export function createSeededRng(seed: string): () => number {
  let state = hashSeed(seed) || 1;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Deterministic Fisher-Yates shuffle returning a new array.
 */
export function deterministicShuffle<T>(items: readonly T[], seed: string): T[] {
  const arr = [...items];
  const rng = createSeededRng(seed);
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = arr[i]!;
    arr[i] = arr[j]!;
    arr[j] = tmp;
  }
  return arr;
}

/**
 * Performs stratified sampling across configured quiz pool groups plus fixed
 * (unpooled) questions, then applies deterministic question ordering.
 */
export function sampleQuizQuestions<T extends PoolQuestionCandidate>(
  candidates: readonly T[],
  options: SampleQuizQuestionsOptions
): Array<T & { effectiveMarksOverride: number | null; effectiveNegativeMarksOverride: number | null }> {
  const pools = options.pools ?? [];
  const sortedCandidates = [...candidates].sort((a, b) => a.orderIndex - b.orderIndex);

  if (pools.length === 0) {
    const base = sortedCandidates.map((item) => ({
      ...item,
      effectiveMarksOverride: item.marksOverride ?? null,
      effectiveNegativeMarksOverride: item.negativeMarksOverride ?? null,
    }));
    return options.shuffleQuestions
      ? deterministicShuffle(base, `${options.seed}:questions`)
      : base;
  }

  const pickedIds = new Set<string>();
  const selected: Array<
    T & {
      effectiveMarksOverride: number | null;
      effectiveNegativeMarksOverride: number | null;
    }
  > = [];

  // Fixed questions (no poolGroup) are always included.
  for (const item of sortedCandidates) {
    if (!item.poolGroup || item.poolGroup.trim().length === 0) {
      if (!pickedIds.has(item.questionVersionId)) {
        pickedIds.add(item.questionVersionId);
        selected.push({
          ...item,
          effectiveMarksOverride: item.marksOverride ?? null,
          effectiveNegativeMarksOverride: item.negativeMarksOverride ?? null,
        });
      }
    }
  }

  // Sample without replacement from each stratified pool.
  for (let poolIdx = 0; poolIdx < pools.length; poolIdx++) {
    const pool = pools[poolIdx]!;
    const poolCandidates = sortedCandidates.filter(
      (item) =>
        item.poolGroup === pool.poolGroup && !pickedIds.has(item.questionVersionId)
    );
    const shuffledPool = deterministicShuffle(
      poolCandidates,
      `${options.seed}:pool:${pool.poolGroup}:${poolIdx}`
    );
    const takeCount = Math.min(Math.max(0, pool.count), shuffledPool.length);

    for (let i = 0; i < takeCount; i++) {
      const picked = shuffledPool[i]!;
      pickedIds.add(picked.questionVersionId);
      selected.push({
        ...picked,
        effectiveMarksOverride: picked.marksOverride ?? pool.marksOverride ?? null,
        effectiveNegativeMarksOverride:
          picked.negativeMarksOverride ?? pool.negativeMarksOverride ?? null,
      });
    }
  }

  if (options.shuffleQuestions) {
    return deterministicShuffle(selected, `${options.seed}:questions`);
  }

  return selected.sort((a, b) => a.orderIndex - b.orderIndex);
}

/**
 * Builds deterministic option order permutations per questionVersionId.
 * Only shuffles `single_mcq` and `multi_mcq` when `shuffleOptions` is enabled.
 */
export function buildOptionOrders(
  questions: readonly OptionOrderCandidate[],
  options: BuildOptionOrdersOptions
): Record<string, string[]> {
  const orders: Record<string, string[]> = {};

  for (const q of questions) {
    if (q.options.length === 0) continue;
    const ids = q.options.map((opt) => opt.id);
    const canShuffle =
      options.shuffleOptions &&
      (q.type === 'single_mcq' || q.type === 'multi_mcq') &&
      ids.length > 1;

    orders[q.questionVersionId] = canShuffle
      ? deterministicShuffle(ids, `${options.seed}:opt:${q.questionVersionId}`)
      : ids;
  }

  return orders;
}

/**
 * Reorders a question's options array using a persisted option order list.
 */
export function applyOptionOrder(
  options: readonly QuestionOption[],
  orderedIds?: readonly string[] | null
): QuestionOption[] {
  if (!orderedIds || orderedIds.length === 0) {
    return [...options];
  }

  const byId = new Map<string, QuestionOption>();
  for (const opt of options) {
    byId.set(opt.id, opt);
  }

  const ordered: QuestionOption[] = [];
  const seen = new Set<string>();
  for (const id of orderedIds) {
    const match = byId.get(id);
    if (match && !seen.has(id)) {
      ordered.push(match);
      seen.add(id);
    }
  }

  for (const opt of options) {
    if (!seen.has(opt.id)) {
      ordered.push(opt);
    }
  }

  return ordered;
}
