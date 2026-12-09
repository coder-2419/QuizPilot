import type { QuestionOption, QuestionType } from './types.js';

export interface DuplicateQuestionInput {
  id: string;
  type: QuestionType;
  stemMd: string;
  options?: QuestionOption[];
  contentHash?: string | null;
}

export interface DuplicateMatch {
  questionIdA: string;
  questionIdB: string;
  reason: 'exact_hash' | 'ngram_similarity';
  similarity: number;
}

export interface DuplicateScanOptions {
  similarityThreshold?: number;
  ngramSize?: number;
}

export interface DuplicateScanReport {
  totalScanned: number;
  exactCount: number;
  nearCount: number;
  matches: DuplicateMatch[];
}

interface SubtleCryptoGlobal {
  crypto?: {
    subtle?: {
      digest(algorithm: string, data: Uint8Array): Promise<ArrayBuffer>;
    };
  };
}

const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4,
  0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe,
  0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f,
  0x4a7484aa, 0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7,
  0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc,
  0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b,
  0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070, 0x19a4c116,
  0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7,
  0xc67178f2,
]);

const SHA256_INIT = [
  0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab,
  0x5be0cd19,
];

function rotr(x: number, n: number): number {
  return (x >>> n) | (x << (32 - n));
}

function sha256SyncBytes(bytes: Uint8Array): string {
  const bitLen = bytes.length * 8;
  const paddedLen = Math.ceil((bytes.length + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLen);
  padded.set(bytes);
  padded[bytes.length] = 0x80;

  const view = new DataView(padded.buffer);
  const highBits = Math.floor(bitLen / 0x100000000);
  const lowBits = bitLen >>> 0;
  view.setUint32(paddedLen - 8, highBits, false);
  view.setUint32(paddedLen - 4, lowBits, false);

  const h = [...SHA256_INIT];
  const w = new Uint32Array(64);

  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i++) {
      w[i] = view.getUint32(offset + i * 4, false);
    }
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(w[i - 15]!, 7) ^ rotr(w[i - 15]!, 18) ^ (w[i - 15]! >>> 3);
      const s1 = rotr(w[i - 2]!, 17) ^ rotr(w[i - 2]!, 19) ^ (w[i - 2]! >>> 10);
      w[i] = (w[i - 16]! + s0 + w[i - 7]! + s1) >>> 0;
    }

    let [a, b, c, d, e, f, g, hh] = h as [
      number,
      number,
      number,
      number,
      number,
      number,
      number,
      number,
    ];

    for (let i = 0; i < 64; i++) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (hh + S1 + ch + SHA256_K[i]! + w[i]!) >>> 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;

      hh = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }

    h[0] = (h[0]! + a) >>> 0;
    h[1] = (h[1]! + b) >>> 0;
    h[2] = (h[2]! + c) >>> 0;
    h[3] = (h[3]! + d) >>> 0;
    h[4] = (h[4]! + e) >>> 0;
    h[5] = (h[5]! + f) >>> 0;
    h[6] = (h[6]! + g) >>> 0;
    h[7] = (h[7]! + hh) >>> 0;
  }

  return h.map((v) => v.toString(16).padStart(8, '0')).join('');
}

/**
 * Normalizes question stems and option texts for deterministic hashing and
 * n-gram comparison.
 */
export function normalizeQuestionText(text: string): string {
  return text
    .normalize('NFKC')
    .toLowerCase()
    .replace(/\$\$|\$|\\\(|\\\)|\\\[|\\\]/g, ' ')
    .replace(/\\/g, '')
    .replace(/[*_`~#>]/g, ' ')
    .replace(/[.,;:!?'"()[\]{}]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function buildCanonicalContentString(input: {
  type: QuestionType;
  stemMd: string;
  options?: readonly QuestionOption[];
}): string {
  const normStem = normalizeQuestionText(input.stemMd);
  const normOptions = (input.options ?? [])
    .map((o) => normalizeQuestionText(o.textMd))
    .filter((t) => t.length > 0)
    .sort();
  return `${input.type}|${normStem}|${normOptions.join('|')}`;
}

function utf8Encode(str: string): Uint8Array {
  const bytes: number[] = [];
  for (let i = 0; i < str.length; i++) {
    let code = str.charCodeAt(i);
    if (code < 0x80) {
      bytes.push(code);
    } else if (code < 0x800) {
      bytes.push(0xc0 | (code >> 6), 0x80 | (code & 0x3f));
    } else if (code >= 0xd800 && code <= 0xdbff && i + 1 < str.length) {
      const next = str.charCodeAt(++i);
      code = 0x10000 + ((code - 0xd800) << 10) + (next - 0xdc00);
      bytes.push(
        0xf0 | (code >> 18),
        0x80 | ((code >> 12) & 0x3f),
        0x80 | ((code >> 6) & 0x3f),
        0x80 | (code & 0x3f)
      );
    } else {
      bytes.push(
        0xe0 | (code >> 12),
        0x80 | ((code >> 6) & 0x3f),
        0x80 | (code & 0x3f)
      );
    }
  }
  return new Uint8Array(bytes);
}

export function computeQuestionContentHashSync(input: {
  type: QuestionType;
  stemMd: string;
  options?: readonly QuestionOption[];
}): string {
  const canonical = buildCanonicalContentString(input);
  const bytes = utf8Encode(canonical);
  return sha256SyncBytes(bytes);
}

export async function computeQuestionContentHash(input: {
  type: QuestionType;
  stemMd: string;
  options?: readonly QuestionOption[];
}): Promise<string> {
  const canonical = buildCanonicalContentString(input);
  const bytes = utf8Encode(canonical);
  const subtle = (globalThis as unknown as SubtleCryptoGlobal).crypto?.subtle;
  if (subtle) {
    const digest = await subtle.digest('SHA-256', bytes);
    const out = new Uint8Array(digest);
    let hex = '';
    for (let i = 0; i < out.length; i++) {
      hex += out[i]!.toString(16).padStart(2, '0');
    }
    return hex;
  }
  return sha256SyncBytes(bytes);
}

/**
 * Extracts character n-grams from normalized text (plus word tokens for very short strings).
 */
export function buildCharacterNgrams(text: string, n = 3): Set<string> {
  const normalized = normalizeQuestionText(text);
  const grams = new Set<string>();
  if (normalized.length === 0) return grams;

  if (normalized.length <= n) {
    grams.add(normalized);
    return grams;
  }

  for (let i = 0; i <= normalized.length - n; i++) {
    grams.add(normalized.slice(i, i + n));
  }
  return grams;
}

export function jaccardSimilarity(a: ReadonlySet<string>, b: ReadonlySet<string>): number {
  if (a.size === 0 && b.size === 0) return 0;
  if (a.size === 0 || b.size === 0) return 0;

  let intersection = 0;
  const [smaller, larger] = a.size <= b.size ? [a, b] : [b, a];
  for (const item of smaller) {
    if (larger.has(item)) {
      intersection++;
    }
  }

  const union = a.size + b.size - intersection;
  return union === 0 ? 0 : intersection / union;
}

export function computeStemSimilarity(
  stemA: string,
  stemB: string,
  ngramSize = 3
): number {
  const gramsA = buildCharacterNgrams(stemA, ngramSize);
  const gramsB = buildCharacterNgrams(stemB, ngramSize);
  return jaccardSimilarity(gramsA, gramsB);
}

/**
 * Non-AI duplicate detector using normalized SHA-256 content hashes for exact
 * matches and character n-gram Jaccard similarity with an inverted index for
 * near-duplicate detection across 300+ question banks.
 */
export function scanQuestionDuplicates(
  items: readonly DuplicateQuestionInput[],
  options: DuplicateScanOptions = {}
): DuplicateScanReport {
  const threshold = options.similarityThreshold ?? 0.72;
  const ngramSize = options.ngramSize ?? 3;

  const prepared = items.map((item) => {
    const hash =
      item.contentHash && item.contentHash.length > 0
        ? item.contentHash
        : computeQuestionContentHashSync(item);
    const optionText = (item.options ?? []).map((o) => o.textMd).join(' ');
    const grams = buildCharacterNgrams(`${item.stemMd} ${optionText}`, ngramSize);
    return { item, hash, grams };
  });

  const matches: DuplicateMatch[] = [];
  const exactPairKeys = new Set<string>();

  // 1. O(N) exact SHA-256 bucket matching
  const hashBuckets = new Map<string, number[]>();
  for (let i = 0; i < prepared.length; i++) {
    const hash = prepared[i]!.hash;
    const bucket = hashBuckets.get(hash);
    if (bucket) {
      bucket.push(i);
    } else {
      hashBuckets.set(hash, [i]);
    }
  }

  let exactCount = 0;
  for (const indices of hashBuckets.values()) {
    if (indices.length < 2) continue;
    for (let a = 0; a < indices.length; a++) {
      for (let b = a + 1; b < indices.length; b++) {
        const idxA = indices[a]!;
        const idxB = indices[b]!;
        const pairKey = `${idxA}:${idxB}`;
        exactPairKeys.add(pairKey);
        exactCount++;
        matches.push({
          questionIdA: prepared[idxA]!.item.id,
          questionIdB: prepared[idxB]!.item.id,
          reason: 'exact_hash',
          similarity: 1,
        });
      }
    }
  }

  // 2. Inverted n-gram index to prune candidate pairs for near-duplicate Jaccard check
  const ngramIndex = new Map<string, number[]>();
  for (let i = 0; i < prepared.length; i++) {
    for (const gram of prepared[i]!.grams) {
      let list = ngramIndex.get(gram);
      if (!list) {
        list = [];
        ngramIndex.set(gram, list);
      }
      list.push(i);
    }
  }

  const candidatePairs = new Map<string, [number, number]>();
  for (let i = 0; i < prepared.length; i++) {
    const gramsA = prepared[i]!.grams;
    if (gramsA.size === 0) continue;

    const overlapCounts = new Map<number, number>();
    for (const gram of gramsA) {
      const postings = ngramIndex.get(gram);
      if (!postings) {
        continue;
      }
      for (const j of postings) {
        if (j <= i) continue;
        overlapCounts.set(j, (overlapCounts.get(j) ?? 0) + 1);
      }
    }

    for (const [j, overlap] of overlapCounts) {
      const gramsB = prepared[j]!.grams;
      // Exact lower bound: |A ∩ B| / (|A| + |B| - |A ∩ B|) >= T  <=>  |A ∩ B| >= (T / (1 + T)) * (|A| + |B|)
      const minRequiredOverlap = (threshold / (1 + threshold)) * (gramsA.size + gramsB.size);
      if (overlap + 1e-9 < minRequiredOverlap) continue;
      const pairKey = `${i}:${j}`;
      if (!exactPairKeys.has(pairKey)) {
        candidatePairs.set(pairKey, [i, j]);
      }
    }
  }

  let nearCount = 0;
  for (const [i, j] of candidatePairs.values()) {
    const gramsA = prepared[i]!.grams;
    const gramsB = prepared[j]!.grams;
    const minSize = Math.min(gramsA.size, gramsB.size);
    const maxSize = Math.max(gramsA.size, gramsB.size);
    if (maxSize === 0 || minSize / maxSize < threshold) continue;

    const sim = jaccardSimilarity(gramsA, gramsB);
    if (sim >= threshold) {
      nearCount++;
      matches.push({
        questionIdA: prepared[i]!.item.id,
        questionIdB: prepared[j]!.item.id,
        reason: 'ngram_similarity',
        similarity: Math.round(sim * 10_000) / 10_000,
      });
    }
  }

  matches.sort((a, b) => b.similarity - a.similarity);

  return {
    totalScanned: items.length,
    exactCount,
    nearCount,
    matches,
  };
}
