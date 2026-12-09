import type {
  AnswerKey,
  DifficultyLevel,
  ExtractedQuestionDraft,
  QuestionOption,
  QuestionType,
  ShortAnswerRules,
} from './types.js';

export type ImportWarningCode =
  | 'missing_answer_key'
  | 'low_confidence'
  | 'multi_column_uncertain'
  | 'unparsed_math';

export const MAX_IMPORT_FILE_BYTES = 50 * 1024 * 1024; // 50 MB

export const SUPPORTED_IMPORT_MIME_TYPES = [
  'application/pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'image/png',
  'image/jpeg',
  'image/webp',
] as const;

export type SupportedImportMimeType = (typeof SUPPORTED_IMPORT_MIME_TYPES)[number];

export interface MagicByteValidationResult {
  ok: boolean;
  detectedMime: string | null;
  errorCode?:
    | 'EMPTY_FILE'
    | 'FILE_TOO_LARGE'
    | 'LEGACY_DOC_UNSUPPORTED'
    | 'UNSUPPORTED_FILE_TYPE'
    | 'MIME_MISMATCH';
  errorMessage?: string;
}

export const LEGACY_DOC_GUIDANCE =
  'Legacy binary .doc files (Word 97-2003 OLE2) are not supported. Please open the file in Microsoft Word, LibreOffice Writer, or Google Docs and save/export it as .docx or .pdf, then re-upload.';

function startsWithBytes(bytes: Uint8Array, prefix: number[], offset = 0): boolean {
  if (bytes.length < offset + prefix.length) return false;
  for (let i = 0; i < prefix.length; i++) {
    if (bytes[offset + i] !== prefix[i]) return false;
  }
  return true;
}

function getFileExtension(filename?: string | null): string {
  if (!filename) return '';
  const idx = filename.lastIndexOf('.');
  return idx >= 0 ? filename.slice(idx).toLowerCase() : '';
}

/**
 * Inspect leading file magic bytes (signatures) to detect true MIME type.
 * Returns `'application/msword'` for legacy OLE2 `.doc` files so callers can emit
 * explicit conversion guidance.
 */
export function detectMimeFromMagicBytes(
  bytes: Uint8Array,
  filenameHint?: string | null
): string | null {
  if (bytes.length === 0) return null;

  // PDF: %PDF-
  if (startsWithBytes(bytes, [0x25, 0x50, 0x44, 0x46, 0x2d])) {
    return 'application/pdf';
  }

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (startsWithBytes(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) {
    return 'image/png';
  }

  // JPEG: FF D8 FF
  if (startsWithBytes(bytes, [0xff, 0xd8, 0xff])) {
    return 'image/jpeg';
  }

  // WEBP: RIFF....WEBP
  if (
    startsWithBytes(bytes, [0x52, 0x49, 0x46, 0x46], 0) &&
    startsWithBytes(bytes, [0x57, 0x45, 0x42, 0x50], 8)
  ) {
    return 'image/webp';
  }

  // Legacy OLE2 Compound File Binary (.doc, .xls, .ppt): D0 CF 11 E0 A1 B1 1A E1
  if (startsWithBytes(bytes, [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1])) {
    return 'application/msword';
  }

  // ZIP container (.docx / OOXML): PK\x03\x04 (local header), PK\x05\x06 (empty), PK\x07\x08 (spanned)
  if (
    startsWithBytes(bytes, [0x50, 0x4b, 0x03, 0x04]) ||
    startsWithBytes(bytes, [0x50, 0x4b, 0x05, 0x06]) ||
    startsWithBytes(bytes, [0x50, 0x4b, 0x07, 0x08])
  ) {
    const ext = getFileExtension(filenameHint);
    if (!ext || ext === '.docx') {
      return 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
    }
    return 'application/zip';
  }

  return null;
}

export function isSupportedImportMime(mime: string): mime is SupportedImportMimeType {
  return (SUPPORTED_IMPORT_MIME_TYPES as readonly string[]).includes(mime);
}

/**
 * Validate raw file magic bytes against supported import formats and optional
 * declared MIME type / filename extension. Rejects legacy `.doc` clearly.
 */
export function validateMagicBytes(
  bytes: Uint8Array,
  declaredMimeType?: string | null,
  filename?: string | null
): MagicByteValidationResult {
  if (bytes.byteLength === 0) {
    return {
      ok: false,
      detectedMime: null,
      errorCode: 'EMPTY_FILE',
      errorMessage: 'File is empty (0 bytes).',
    };
  }

  if (bytes.byteLength > MAX_IMPORT_FILE_BYTES) {
    return {
      ok: false,
      detectedMime: null,
      errorCode: 'FILE_TOO_LARGE',
      errorMessage: `File exceeds the ${Math.round(MAX_IMPORT_FILE_BYTES / (1024 * 1024))} MB limit.`,
    };
  }

  const ext = getFileExtension(filename);
  const normalizedDeclared = declaredMimeType?.split(';')[0]?.trim().toLowerCase() || null;

  if (ext === '.doc' || normalizedDeclared === 'application/msword') {
    const detected = detectMimeFromMagicBytes(bytes, filename);
    return {
      ok: false,
      detectedMime: detected ?? 'application/msword',
      errorCode: 'LEGACY_DOC_UNSUPPORTED',
      errorMessage: LEGACY_DOC_GUIDANCE,
    };
  }

  const detectedMime = detectMimeFromMagicBytes(bytes, filename);
  if (!detectedMime) {
    return {
      ok: false,
      detectedMime: null,
      errorCode: 'UNSUPPORTED_FILE_TYPE',
      errorMessage:
        'Unrecognized file signature. Supported formats: PDF (.pdf), Word (.docx), PNG (.png), JPEG (.jpg), and WEBP (.webp).',
    };
  }

  if (detectedMime === 'application/msword') {
    return {
      ok: false,
      detectedMime,
      errorCode: 'LEGACY_DOC_UNSUPPORTED',
      errorMessage: LEGACY_DOC_GUIDANCE,
    };
  }

  if (!isSupportedImportMime(detectedMime)) {
    return {
      ok: false,
      detectedMime,
      errorCode: 'UNSUPPORTED_FILE_TYPE',
      errorMessage: `Unsupported file type "${detectedMime}". Supported formats: PDF, DOCX, PNG, JPEG, WEBP.`,
    };
  }

  if (
    normalizedDeclared &&
    normalizedDeclared !== 'application/octet-stream' &&
    normalizedDeclared !== detectedMime
  ) {
    const jpegAlias =
      detectedMime === 'image/jpeg' && normalizedDeclared === 'image/jpg';
    const zipDocxAlias =
      detectedMime ===
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document' &&
      (normalizedDeclared === 'application/zip' ||
        normalizedDeclared === 'application/x-zip-compressed') &&
      ext === '.docx';

    if (!jpegAlias && !zipDocxAlias) {
      return {
        ok: false,
        detectedMime,
        errorCode: 'MIME_MISMATCH',
        errorMessage: `File content (${detectedMime}) does not match declared type (${normalizedDeclared}).`,
      };
    }
  }

  return { ok: true, detectedMime };
}

/**
 * Validate file metadata (and optional header bytes when provided) during batch creation.
 */
export function validateImportFileDescriptor(file: {
  filename: string;
  mimeType: string;
  sizeBytes: number;
  headerBytes?: Uint8Array | null;
}): MagicByteValidationResult {
  const ext = getFileExtension(file.filename);
  const declared = file.mimeType.split(';')[0]?.trim().toLowerCase() ?? '';

  if (file.sizeBytes <= 0) {
    return {
      ok: false,
      detectedMime: null,
      errorCode: 'EMPTY_FILE',
      errorMessage: 'File size must be greater than 0 bytes.',
    };
  }

  if (file.sizeBytes > MAX_IMPORT_FILE_BYTES) {
    return {
      ok: false,
      detectedMime: null,
      errorCode: 'FILE_TOO_LARGE',
      errorMessage: `File exceeds the ${Math.round(MAX_IMPORT_FILE_BYTES / (1024 * 1024))} MB limit.`,
    };
  }

  if (ext === '.doc' || declared === 'application/msword') {
    return {
      ok: false,
      detectedMime: 'application/msword',
      errorCode: 'LEGACY_DOC_UNSUPPORTED',
      errorMessage: LEGACY_DOC_GUIDANCE,
    };
  }

  if (file.headerBytes && file.headerBytes.byteLength > 0) {
    return validateMagicBytes(file.headerBytes, declared, file.filename);
  }

  const normalizedMime = declared === 'image/jpg' ? 'image/jpeg' : declared;
  const inferredFromExt: Record<string, SupportedImportMimeType> = {
    '.pdf': 'application/pdf',
    '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.webp': 'image/webp',
  };

  const resolved = isSupportedImportMime(normalizedMime)
    ? normalizedMime
    : ext
      ? inferredFromExt[ext] ?? null
      : null;

  if (!resolved) {
    return {
      ok: false,
      detectedMime: declared || null,
      errorCode: 'UNSUPPORTED_FILE_TYPE',
      errorMessage: `Unsupported file "${file.filename}". Supported formats: PDF, DOCX, PNG, JPEG, WEBP.`,
    };
  }

  if (
    ext &&
    inferredFromExt[ext] &&
    isSupportedImportMime(normalizedMime) &&
    inferredFromExt[ext] !== normalizedMime
  ) {
    return {
      ok: false,
      detectedMime: normalizedMime,
      errorCode: 'MIME_MISMATCH',
      errorMessage: `Filename extension "${ext}" does not match MIME type "${normalizedMime}".`,
    };
  }

  return { ok: true, detectedMime: resolved };
}

// ============================================================================
// Content Hashing (Normalized SHA-256)
// ============================================================================

interface RuntimeCryptoGlobal {
  crypto?: {
    subtle?: {
      digest(algorithm: string, data: Uint8Array): Promise<ArrayBuffer>;
    };
  };
  TextEncoder?: new () => { encode(input: string): Uint8Array };
}

function encodeUtf8(value: string): Uint8Array {
  const EncoderCtor = (globalThis as unknown as RuntimeCryptoGlobal).TextEncoder;
  if (EncoderCtor) {
    return new EncoderCtor().encode(value);
  }
  const bytes: number[] = [];
  for (let i = 0; i < value.length; i++) {
    let code = value.charCodeAt(i);
    if (code < 0x80) {
      bytes.push(code);
    } else if (code < 0x800) {
      bytes.push(0xc0 | (code >> 6), 0x80 | (code & 0x3f));
    } else if (code >= 0xd800 && code <= 0xdbff && i + 1 < value.length) {
      const next = value.charCodeAt(++i);
      code = 0x10000 + (((code & 0x3ff) << 10) | (next & 0x3ff));
      bytes.push(
        0xf0 | (code >> 18),
        0x80 | ((code >> 12) & 0x3f),
        0x80 | ((code >> 6) & 0x3f),
        0x80 | (code & 0x3f)
      );
    } else {
      bytes.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f));
    }
  }
  return new Uint8Array(bytes);
}

const SHA256_K = [
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
];

function rotr32(v: number, n: number): number {
  return (v >>> n) | (v << (32 - n));
}

function sha256HexFallback(bytes: Uint8Array): string {
  const bitLen = bytes.length * 8;
  const paddedLen = Math.ceil((bytes.length + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLen);
  padded.set(bytes);
  padded[bytes.length] = 0x80;
  const view = new DataView(padded.buffer);
  view.setUint32(paddedLen - 8, Math.floor(bitLen / 0x100000000), false);
  view.setUint32(paddedLen - 4, bitLen >>> 0, false);

  const h = [
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
    0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
  ];
  const w = new Uint32Array(64);

  for (let off = 0; off < paddedLen; off += 64) {
    for (let i = 0; i < 16; i++) w[i] = view.getUint32(off + i * 4, false);
    for (let i = 16; i < 64; i++) {
      const s0 = rotr32(w[i - 15]!, 7) ^ rotr32(w[i - 15]!, 18) ^ (w[i - 15]! >>> 3);
      const s1 = rotr32(w[i - 2]!, 17) ^ rotr32(w[i - 2]!, 19) ^ (w[i - 2]! >>> 10);
      w[i] = (w[i - 16]! + s0 + w[i - 7]! + s1) >>> 0;
    }
    let [a, b, c, d, e, f, g, hh] = h as [number, number, number, number, number, number, number, number];
    for (let i = 0; i < 64; i++) {
      const S1 = rotr32(e, 6) ^ rotr32(e, 11) ^ rotr32(e, 25);
      const ch = (e & f) ^ (~e & g);
      const t1 = (hh + S1 + ch + SHA256_K[i]! + w[i]!) >>> 0;
      const S0 = rotr32(a, 2) ^ rotr32(a, 13) ^ rotr32(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const t2 = (S0 + maj) >>> 0;
      hh = g;
      g = f;
      f = e;
      e = (d + t1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (t1 + t2) >>> 0;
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

export function normalizeTextForHash(text: string): string {
  return text
    .normalize('NFKC')
    .toLowerCase()
    .replace(/\r\n?/g, '\n')
    .replace(/\s+/g, ' ')
    .replace(/[`*_~]/g, '')
    .trim();
}

export async function computeContentHash(
  input:
    | string
    | {
        type?: QuestionType | string;
        stemMd: string;
        options?: ReadonlyArray<string | { textMd: string }>;
      },
  optionsArg?: ReadonlyArray<string | { textMd: string }>
): Promise<string> {
  const stemMd = typeof input === 'string' ? input : input.stemMd;
  const type = typeof input === 'string' ? '' : (input.type ?? '');
  const rawOptions =
    typeof input === 'string' ? (optionsArg ?? []) : (input.options ?? []);

  const normalizedOptions = rawOptions
    .map((opt) => normalizeTextForHash(typeof opt === 'string' ? opt : opt.textMd))
    .filter((t) => t.length > 0);

  const canonical = [
    normalizeTextForHash(type),
    normalizeTextForHash(stemMd),
    ...normalizedOptions,
  ].join('\u001f');

  const bytes = encodeUtf8(canonical);
  const subtle = (globalThis as unknown as RuntimeCryptoGlobal).crypto?.subtle;
  if (subtle) {
    const digest = await subtle.digest('SHA-256', bytes);
    const out = new Uint8Array(digest);
    let hex = '';
    for (let i = 0; i < out.length; i++) {
      hex += out[i]!.toString(16).padStart(2, '0');
    }
    return hex;
  }
  return sha256HexFallback(bytes);
}

// ============================================================================
// PDF Layout & Multi-Column Reading-Order Reconstruction
// ============================================================================

export interface PdfLayoutItem {
  str: string;
  x: number;
  y: number;
  width: number;
  height: number;
  hasEOL?: boolean;
}

export interface PdfPageInput {
  page: number;
  items: PdfLayoutItem[];
  pageWidth?: number;
  pageHeight?: number;
}

export interface ReconstructedPdfLine {
  text: string;
  y: number;
  minX: number;
  maxX: number;
  column: 'full' | 'left' | 'right';
}

export interface PdfLayoutReconstructionResult {
  text: string;
  lines: ReconstructedPdfLine[];
  columnCount: 1 | 2;
  multiColumnUncertain: boolean;
}

interface VisualRow {
  y: number;
  minX: number;
  maxX: number;
  items: PdfLayoutItem[];
}

export function pdfJsItemsToLayoutItems(
  items: ReadonlyArray<{
    str?: string;
    transform?: ReadonlyArray<number>;
    width?: number;
    height?: number;
    hasEOL?: boolean;
  }>
): PdfLayoutItem[] {
  const out: PdfLayoutItem[] = [];
  for (const item of items) {
    if (typeof item.str !== 'string' || item.str.length === 0) continue;
    const tr = item.transform ?? [1, 0, 0, 1, 0, 0];
    const x = Number(tr[4] ?? 0);
    const y = Number(tr[5] ?? 0);
    const rawHeight = Number(item.height ?? 0);
    const scaleY = Math.hypot(Number(tr[2] ?? 0), Number(tr[3] ?? 11));
    const height = rawHeight > 0 ? rawHeight : scaleY > 0 ? scaleY : 11;
    const width = Math.max(0, Number(item.width ?? item.str.length * (height * 0.5)));
    out.push({
      str: item.str,
      x,
      y,
      width,
      height,
      hasEOL: item.hasEOL,
    });
  }
  return out;
}

function computeMedian(values: number[], fallback: number): number {
  if (values.length === 0) return fallback;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? sorted[mid]!
    : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

function joinRowItems(items: PdfLayoutItem[], medianHeight: number): string {
  if (items.length === 0) return '';
  const sorted = [...items].sort((a, b) => a.x - b.x);
  let out = sorted[0]!.str;
  let prevEnd = sorted[0]!.x + sorted[0]!.width;

  const spaceThreshold = Math.max(1.5, medianHeight * 0.16);
  const wideGapThreshold = Math.max(12, medianHeight * 1.35);

  for (let i = 1; i < sorted.length; i++) {
    const cur = sorted[i]!;
    const gap = cur.x - prevEnd;
    const needsSpace =
      !out.endsWith(' ') && !cur.str.startsWith(' ') && gap > spaceThreshold;

    if (gap > wideGapThreshold) {
      out = `${out.trimEnd()}   ${cur.str.trimStart()}`;
    } else if (needsSpace) {
      out = `${out} ${cur.str}`;
    } else {
      out = `${out}${cur.str}`;
    }
    prevEnd = Math.max(prevEnd, cur.x + cur.width);
  }

  return out.replace(/\s+$/g, '').trimStart();
}

function groupIntoVisualRows(
  items: PdfLayoutItem[],
  yTolerance: number,
  topDown: boolean
): VisualRow[] {
  const sorted = [...items].sort((a, b) => {
    const dy = topDown ? a.y - b.y : b.y - a.y;
    if (Math.abs(dy) > yTolerance) return dy;
    return a.x - b.x;
  });

  const rows: VisualRow[] = [];
  for (const item of sorted) {
    const last = rows[rows.length - 1];
    if (last && Math.abs(item.y - last.y) <= yTolerance) {
      last.items.push(item);
      last.minX = Math.min(last.minX, item.x);
      last.maxX = Math.max(last.maxX, item.x + item.width);
      // Running average keeps row baseline steady without drifting across tall lines
      last.y = (last.y * (last.items.length - 1) + item.y) / last.items.length;
    } else {
      rows.push({
        y: item.y,
        minX: item.x,
        maxX: item.x + item.width,
        items: [item],
      });
    }
  }
  return rows;
}

interface GutterDetectionResult {
  gutterX: number | null;
  minGapWidth: number;
  crossingRatio: number;
  dualRowCount: number;
  multiColumnUncertain: boolean;
}

function detectTwoColumnGutter(
  rows: VisualRow[],
  minContentX: number,
  maxContentX: number
): GutterDetectionResult {
  const spanWidth = maxContentX - minContentX;
  if (rows.length < 3 || spanWidth < 120) {
    return {
      gutterX: null,
      minGapWidth: 0,
      crossingRatio: 1,
      dualRowCount: 0,
      multiColumnUncertain: false,
    };
  }

  const searchMin = minContentX + spanWidth * 0.3;
  const searchMax = minContentX + spanWidth * 0.7;
  const step = Math.max(4, spanWidth / 80);

  let bestScore = -Infinity;
  let bestGutterX: number | null = null;
  let bestDualRows = 0;
  let bestCrossingRatio = 1;
  let bestInteriorCrossingRatio = 1;
  let bestMinGap = 0;

  for (let gx = searchMin; gx <= searchMax; gx += step) {
    let dualRows = 0;
    let leftOnlyRows = 0;
    let rightOnlyRows = 0;
    let crossingRows = 0;
    let gapSum = 0;
    let gapMin = Infinity;
    let gapSamples = 0;
    let firstDualIdx = -1;
    let lastDualIdx = -1;
    const rowStatuses: Array<'dual' | 'left' | 'right' | 'cross' | 'wide_banner'> = [];

    for (let rIdx = 0; rIdx < rows.length; rIdx++) {
      const row = rows[rIdx]!;
      let hasLeft = false;
      let hasRight = false;
      let crosses = false;
      let leftMax = -Infinity;
      let rightMin = Infinity;

      let crossingItem: PdfLayoutItem | null = null;
      for (const item of row.items) {
        const start = item.x;
        const end = item.x + item.width;
        if (start < gx - 4 && end > gx + 4) {
          crosses = true;
          crossingItem = item;
          break;
        }
        if (end <= gx + 4) {
          hasLeft = true;
          leftMax = Math.max(leftMax, end);
        } else {
          hasRight = true;
          rightMin = Math.min(rightMin, start);
        }
      }

      if (crosses && crossingItem) {
        const hasSeparateRightItem = row.items.some(
          (other) => other !== crossingItem && other.x > crossingItem!.x + crossingItem!.width + 4
        );
        const spansAcrossCenter =
          crossingItem.x < gx - 24 && crossingItem.x + crossingItem.width > gx + 24;
        const isWideBanner =
          !hasSeparateRightItem &&
          crossingItem.width > spanWidth * 0.52 &&
          spansAcrossCenter;
        if (isWideBanner) {
          rowStatuses.push('wide_banner');
        } else {
          crossingRows++;
          rowStatuses.push('cross');
        }
      } else if (hasLeft && hasRight) {
        const gap = rightMin - leftMax;
        if (gap >= 6) {
          dualRows++;
          gapSum += gap;
          gapMin = Math.min(gapMin, gap);
          gapSamples++;
          if (firstDualIdx === -1) firstDualIdx = rIdx;
          lastDualIdx = rIdx;
          rowStatuses.push('dual');
        } else {
          crossingRows++;
          rowStatuses.push('cross');
        }
      } else if (hasLeft) {
        leftOnlyRows++;
        rowStatuses.push('left');
      } else if (hasRight) {
        rightOnlyRows++;
        rowStatuses.push('right');
      }
    }

    const bodyRowsCount = Math.max(
      1,
      rowStatuses.filter((s) => s !== 'wide_banner').length
    );
    const crossingRatio = crossingRows / bodyRowsCount;

    let interiorCross = 0;
    let interiorTotal = 0;
    if (firstDualIdx >= 0 && lastDualIdx >= firstDualIdx) {
      for (let rIdx = firstDualIdx; rIdx <= lastDualIdx; rIdx++) {
        const st = rowStatuses[rIdx];
        if (st && st !== 'wide_banner') {
          interiorTotal++;
          if (st === 'cross') interiorCross++;
        }
      }
    }
    const interiorCrossingRatio =
      interiorTotal > 0 ? interiorCross / interiorTotal : crossingRatio;
    const avgGap = gapSamples > 0 ? gapSum / gapSamples : 0;
    const minGap = gapSamples > 0 ? gapMin : 0;

    // Require genuine two-column presence on both sides and low crossing in body rows
    if (dualRows >= 2 || (leftOnlyRows >= 2 && rightOnlyRows >= 2)) {
      const balance =
        1 -
        Math.abs((leftOnlyRows + dualRows) - (rightOnlyRows + dualRows)) /
          bodyRowsCount;
      const score =
        dualRows * 12 +
        Math.min(leftOnlyRows, rightOnlyRows) * 4 +
        Math.min(avgGap, 40) * 0.1 +
        Math.min(minGap, 30) * 0.15 +
        balance * 3 -
        crossingRows * 25;

      if (score > bestScore) {
        bestScore = score;
        bestGutterX = gx;
        bestDualRows = dualRows;
        bestCrossingRatio = crossingRatio;
        bestInteriorCrossingRatio = interiorCrossingRatio;
        bestMinGap = minGap;
      }
    }
  }

  if (bestGutterX === null) {
    return {
      gutterX: null,
      minGapWidth: 0,
      crossingRatio: 1,
      dualRowCount: 0,
      multiColumnUncertain: false,
    };
  }

  // Filter out single-column pages that merely have inline options (A .. B .. C .. D)
  // while the stems above/below span across the center.
  const totalNonBannerCrossing = rows.filter(
    (r) =>
      r.items.some((i) => i.x < bestGutterX! - 4 && i.x + i.width > bestGutterX! + 4)
  ).length;
  const rawCrossingRatio = totalNonBannerCrossing / Math.max(1, rows.length);

  if (
    bestCrossingRatio > 0.35 ||
    (bestDualRows < 2 && rawCrossingRatio > 0.3)
  ) {
    return {
      gutterX: null,
      minGapWidth: bestMinGap,
      crossingRatio: rawCrossingRatio,
      dualRowCount: bestDualRows,
      multiColumnUncertain: bestDualRows >= 3 && rawCrossingRatio <= 0.48,
    };
  }

  const multiColumnUncertain =
    Math.max(bestCrossingRatio, bestInteriorCrossingRatio) > 0.1 ||
    (bestMinGap > 0 && bestMinGap < 14);

  return {
    gutterX: bestGutterX,
    minGapWidth: bestMinGap,
    crossingRatio: bestInteriorCrossingRatio,
    dualRowCount: bestDualRows,
    multiColumnUncertain,
  };
}

/**
 * Reconstruct natural human reading order from PDF.js positioned text items.
 * Handles single-column flow (keeping inline options together) and two-column
 * layouts (full-width headers/banners + left column top-to-bottom + right column top-to-bottom).
 */
export function reconstructPdfReadingOrder(
  rawItems: PdfLayoutItem[],
  options?: {
    pageWidth?: number;
    coordinateOrigin?: 'pdf_bottom_up' | 'top_down';
  }
): PdfLayoutReconstructionResult {
  const nonEmpty = rawItems.filter((item) => item.str.trim().length > 0);
  if (nonEmpty.length === 0) {
    return {
      text: '',
      lines: [],
      columnCount: 1,
      multiColumnUncertain: false,
    };
  }

  const topDown = options?.coordinateOrigin === 'top_down';
  const medianHeight = computeMedian(
    nonEmpty.map((i) => i.height).filter((h) => h > 0),
    11
  );
  const yTolerance = Math.max(3, medianHeight * 0.45);
  const rows = groupIntoVisualRows(nonEmpty, yTolerance, topDown);

  const minContentX = Math.min(...nonEmpty.map((i) => i.x));
  const maxItemX = Math.max(...nonEmpty.map((i) => i.x + i.width));
  const spanWidth = Math.max(1, maxItemX - minContentX);

  const gutter = detectTwoColumnGutter(rows, minContentX, maxItemX);
  if (gutter.gutterX === null) {
    const lines: ReconstructedPdfLine[] = rows.map((row) => ({
      text: joinRowItems(row.items, medianHeight),
      y: row.y,
      minX: row.minX,
      maxX: row.maxX,
      column: 'full',
    }));
    return {
      text: lines.map((l) => l.text).join('\n'),
      lines,
      columnCount: 1,
      multiColumnUncertain: gutter.multiColumnUncertain,
    };
  }

  const gx = gutter.gutterX;
  const outputLines: ReconstructedPdfLine[] = [];

  // Segment rows into alternating full-width spanning lines and 2-column bands
  let leftBand: PdfLayoutItem[][] = [];
  let rightBand: PdfLayoutItem[][] = [];

  const flushTwoColumnBand = () => {
    for (const rowItems of leftBand) {
      const sorted = [...rowItems].sort((a, b) => a.x - b.x);
      outputLines.push({
        text: joinRowItems(sorted, medianHeight),
        y: sorted[0]!.y,
        minX: Math.min(...sorted.map((i) => i.x)),
        maxX: Math.max(...sorted.map((i) => i.x + i.width)),
        column: 'left',
      });
    }
    for (const rowItems of rightBand) {
      const sorted = [...rowItems].sort((a, b) => a.x - b.x);
      outputLines.push({
        text: joinRowItems(sorted, medianHeight),
        y: sorted[0]!.y,
        minX: Math.min(...sorted.map((i) => i.x)),
        maxX: Math.max(...sorted.map((i) => i.x + i.width)),
        column: 'right',
      });
    }
    leftBand = [];
    rightBand = [];
  };

  for (const row of rows) {
    const crossingItem = row.items.find(
      (item) => item.x < gx - 4 && item.x + item.width > gx + 4
    );
    const hasSeparateRightItem =
      crossingItem !== undefined &&
      row.items.some(
        (other) => other !== crossingItem && other.x > crossingItem.x + crossingItem.width + 4
      );
    const spansAcrossCenter =
      crossingItem !== undefined &&
      crossingItem.x < gx - 24 &&
      crossingItem.x + crossingItem.width > gx + 24;
    const spansWide =
      crossingItem !== undefined &&
      !hasSeparateRightItem &&
      spansAcrossCenter &&
      crossingItem.width > spanWidth * 0.52;

    if (spansWide) {
      flushTwoColumnBand();
      outputLines.push({
        text: joinRowItems(row.items, medianHeight),
        y: row.y,
        minX: row.minX,
        maxX: row.maxX,
        column: 'full',
      });
      continue;
    }

    const leftItems: PdfLayoutItem[] = [];
    const rightItems: PdfLayoutItem[] = [];

    for (const item of row.items) {
      const center = item.x + item.width / 2;
      if (center <= gx) {
        leftItems.push(item);
      } else {
        rightItems.push(item);
      }
    }

    if (leftItems.length > 0) leftBand.push(leftItems);
    if (rightItems.length > 0) rightBand.push(rightItems);
  }

  flushTwoColumnBand();

  return {
    text: outputLines.map((l) => l.text).join('\n'),
    lines: outputLines,
    columnCount: 2,
    multiColumnUncertain: gutter.multiColumnUncertain,
  };
}

// ============================================================================
// Lightweight XML Parser & Word OMML (<m:oMath>) -> LaTeX Converter
// ============================================================================

interface XmlNode {
  type: 'element' | 'text';
  name: string;
  attrs: Record<string, string>;
  children: XmlNode[];
  text: string;
}

function decodeXmlEntities(raw: string): string {
  return raw.replace(
    /&(lt|gt|amp|quot|apos|#\d+|#x[0-9a-fA-F]+);/g,
    (_m, entity: string) => {
      switch (entity) {
        case 'lt':
          return '<';
        case 'gt':
          return '>';
        case 'amp':
          return '&';
        case 'quot':
          return '"';
        case 'apos':
          return "'";
        default: {
          if (entity.startsWith('#x')) {
            const cp = parseInt(entity.slice(2), 16);
            return Number.isFinite(cp) ? String.fromCodePoint(cp) : '';
          }
          if (entity.startsWith('#')) {
            const cp = parseInt(entity.slice(1), 10);
            return Number.isFinite(cp) ? String.fromCodePoint(cp) : '';
          }
          return '';
        }
      }
    }
  );
}

function parseAttributes(attrText: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const attrRegex = /([^\s=/>]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  let match: RegExpExecArray | null;
  while ((match = attrRegex.exec(attrText)) !== null) {
    const key = match[1]!;
    const val = decodeXmlEntities(match[2] ?? match[3] ?? '');
    attrs[key] = val;
  }
  return attrs;
}

function parseXmlFragment(xml: string): XmlNode {
  const root: XmlNode = {
    type: 'element',
    name: '__root__',
    attrs: {},
    children: [],
    text: '',
  };
  const stack: XmlNode[] = [root];

  const tokenRegex = /<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<!\[CDATA\[([\s\S]*?)\]\]>|<\/([^\s>]+)\s*>|<([^\s/>]+)([^>]*?)(\/?)>/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = tokenRegex.exec(xml)) !== null) {
    if (match.index > lastIndex) {
      const textChunk = decodeXmlEntities(xml.slice(lastIndex, match.index));
      if (textChunk.length > 0) {
        stack[stack.length - 1]!.children.push({
          type: 'text',
          name: '#text',
          attrs: {},
          children: [],
          text: textChunk,
        });
      }
    }
    lastIndex = tokenRegex.lastIndex;

    if (match[1] !== undefined) {
      // CDATA
      stack[stack.length - 1]!.children.push({
        type: 'text',
        name: '#text',
        attrs: {},
        children: [],
        text: match[1],
      });
      continue;
    }

    if (match[2] !== undefined) {
      // Closing tag </name>
      const closeName = match[2];
      for (let i = stack.length - 1; i >= 1; i--) {
        if (stack[i]!.name === closeName) {
          stack.length = i;
          break;
        }
      }
      continue;
    }

    if (match[3] !== undefined) {
      // Opening or self-closing tag <name attrs />
      const tagName = match[3];
      const attrStr = match[4] ?? '';
      const selfClosing = match[5] === '/';
      const node: XmlNode = {
        type: 'element',
        name: tagName,
        attrs: parseAttributes(attrStr),
        children: [],
        text: '',
      };
      stack[stack.length - 1]!.children.push(node);
      if (!selfClosing) {
        stack.push(node);
      }
    }
  }

  if (lastIndex < xml.length) {
    const tail = decodeXmlEntities(xml.slice(lastIndex));
    if (tail.length > 0) {
      stack[stack.length - 1]!.children.push({
        type: 'text',
        name: '#text',
        attrs: {},
        children: [],
        text: tail,
      });
    }
  }

  return root;
}

function findDirectChild(node: XmlNode, name: string): XmlNode | undefined {
  return node.children.find((c) => c.type === 'element' && c.name === name);
}

function findDirectChildren(node: XmlNode, name: string): XmlNode[] {
  return node.children.filter((c) => c.type === 'element' && c.name === name);
}

function getAttr(node: XmlNode | undefined, name: string): string | undefined {
  if (!node) return undefined;
  return node.attrs[name] ?? node.attrs[name.replace(/^.*:/, '')];
}

const UNICODE_MATH_MAP: Record<string, string> = {
  '×': '\\times ',
  '÷': '\\div ',
  '±': '\\pm ',
  '∓': '\\mp ',
  '≤': '\\le ',
  '≥': '\\ge ',
  '≠': '\\ne ',
  '≈': '\\approx ',
  '≡': '\\equiv ',
  '∞': '\\infty ',
  'π': '\\pi ',
  'θ': '\\theta ',
  'α': '\\alpha ',
  'β': '\\beta ',
  'γ': '\\gamma ',
  'δ': '\\delta ',
  'Δ': '\\Delta ',
  'λ': '\\lambda ',
  'μ': '\\mu ',
  'σ': '\\sigma ',
  'Σ': '\\Sigma ',
  'Ω': '\\Omega ',
  'ω': '\\omega ',
  'φ': '\\phi ',
  '→': '\\to ',
  '⇒': '\\Rightarrow ',
  '⇔': '\\Leftrightarrow ',
  '∈': '\\in ',
  '∉': '\\notin ',
  '⊂': '\\subset ',
  '⊆': '\\subseteq ',
  '∪': '\\cup ',
  '∩': '\\cap ',
  '∂': '\\partial ',
  '∇': '\\nabla ',
  '·': '\\cdot ',
  '−': '-',
};

function mapMathUnicode(text: string): string {
  let out = '';
  for (const ch of text) {
    out += UNICODE_MATH_MAP[ch] ?? ch;
  }
  return out;
}

const OMML_IGNORED_PROPERTY_TAGS = new Set([
  'm:oMathParaPr',
  'm:rPr',
  'm:ctrlPr',
  'm:fPr',
  'm:sSupPr',
  'm:sSubPr',
  'm:sSubSupPr',
  'm:sPrePr',
  'm:radPr',
  'm:naryPr',
  'm:dPr',
  'm:funcPr',
  'm:limLowPr',
  'm:limUppPr',
  'm:accPr',
  'm:barPr',
  'm:boxPr',
  'm:borderBoxPr',
  'm:groupChrPr',
  'm:mPr',
  'm:eqArrPr',
  'm:phantPr',
  'w:rPr',
  'w:pPr',
]);

function renderOmmlNode(node: XmlNode, unparsedTags: Set<string>): string {
  if (node.type === 'text') {
    return mapMathUnicode(node.text);
  }

  const name = node.name;
  if (OMML_IGNORED_PROPERTY_TAGS.has(name)) {
    return '';
  }

  const renderChildren = (target: XmlNode = node): string =>
    target.children.map((c) => renderOmmlNode(c, unparsedTags)).join('');

  switch (name) {
    case '__root__':
    case 'm:oMathPara':
    case 'm:oMath':
    case 'm:r':
    case 'm:e':
    case 'm:num':
    case 'm:den':
    case 'm:sup':
    case 'm:sub':
    case 'm:deg':
    case 'm:lim':
    case 'm:fName':
    case 'm:box':
    case 'm:borderBox':
    case 'm:phant':
    case 'm:groupChr':
    case 'm:sPre':
      return renderChildren();

    case 'm:t':
    case 'w:t':
      return mapMathUnicode(
        node.children.map((c) => (c.type === 'text' ? c.text : renderOmmlNode(c, unparsedTags))).join('')
      );

    case 'm:f': {
      const fPr = findDirectChild(node, 'm:fPr');
      const fType = getAttr(findDirectChild(fPr ?? node, 'm:type'), 'm:val');
      const num = renderOmmlNode(findDirectChild(node, 'm:num') ?? { ...node, children: [] }, unparsedTags).trim();
      const den = renderOmmlNode(findDirectChild(node, 'm:den') ?? { ...node, children: [] }, unparsedTags).trim();
      if (fType === 'noBar') {
        return `\\binom{${num}}{${den}}`;
      }
      return `\\frac{${num}}{${den}}`;
    }

    case 'm:sSup': {
      const base = renderOmmlNode(findDirectChild(node, 'm:e') ?? { ...node, children: [] }, unparsedTags).trim();
      const sup = renderOmmlNode(findDirectChild(node, 'm:sup') ?? { ...node, children: [] }, unparsedTags).trim();
      const wrappedBase = base.length > 1 && !base.startsWith('{') ? `{${base}}` : base;
      return `${wrappedBase}^{${sup}}`;
    }

    case 'm:sSub': {
      const base = renderOmmlNode(findDirectChild(node, 'm:e') ?? { ...node, children: [] }, unparsedTags).trim();
      const sub = renderOmmlNode(findDirectChild(node, 'm:sub') ?? { ...node, children: [] }, unparsedTags).trim();
      const wrappedBase = base.length > 1 && !base.startsWith('{') ? `{${base}}` : base;
      return `${wrappedBase}_{${sub}}`;
    }

    case 'm:sSubSup': {
      const base = renderOmmlNode(findDirectChild(node, 'm:e') ?? { ...node, children: [] }, unparsedTags).trim();
      const sub = renderOmmlNode(findDirectChild(node, 'm:sub') ?? { ...node, children: [] }, unparsedTags).trim();
      const sup = renderOmmlNode(findDirectChild(node, 'm:sup') ?? { ...node, children: [] }, unparsedTags).trim();
      const wrappedBase = base.length > 1 && !base.startsWith('{') ? `{${base}}` : base;
      return `${wrappedBase}_{${sub}}^{${sup}}`;
    }

    case 'm:rad': {
      const degNode = findDirectChild(node, 'm:deg');
      const deg = degNode ? renderOmmlNode(degNode, unparsedTags).trim() : '';
      const body = renderOmmlNode(findDirectChild(node, 'm:e') ?? { ...node, children: [] }, unparsedTags).trim();
      return deg ? `\\sqrt[${deg}]{${body}}` : `\\sqrt{${body}}`;
    }

    case 'm:nary': {
      const pr = findDirectChild(node, 'm:naryPr');
      const chr = getAttr(findDirectChild(pr ?? node, 'm:chr'), 'm:val') ?? '∫';
      const opMap: Record<string, string> = {
        '∫': '\\int',
        '∬': '\\iint',
        '∭': '\\iiint',
        '∮': '\\oint',
        '∑': '\\sum',
        '∏': '\\prod',
        '⋃': '\\bigcup',
        '⋂': '\\bigcap',
      };
      const op = opMap[chr] ?? chr;
      const subNode = findDirectChild(node, 'm:sub');
      const supNode = findDirectChild(node, 'm:sup');
      const sub = subNode ? renderOmmlNode(subNode, unparsedTags).trim() : '';
      const sup = supNode ? renderOmmlNode(supNode, unparsedTags).trim() : '';
      const body = renderOmmlNode(findDirectChild(node, 'm:e') ?? { ...node, children: [] }, unparsedTags).trim();
      return `${op}${sub ? `_{${sub}}` : ''}${sup ? `^{${sup}}` : ''} ${body}`.trim();
    }

    case 'm:d': {
      const pr = findDirectChild(node, 'm:dPr');
      const beg = pr ? getAttr(findDirectChild(pr, 'm:begChr'), 'm:val') : undefined;
      const end = pr ? getAttr(findDirectChild(pr, 'm:endChr'), 'm:val') : undefined;
      const sep = (pr ? getAttr(findDirectChild(pr, 'm:sepChr'), 'm:val') : undefined) ?? ', ';
      const leftDelim = beg === undefined ? '(' : beg === '' ? '.' : beg;
      const rightDelim = end === undefined ? ')' : end === '' ? '.' : end;
      const parts = findDirectChildren(node, 'm:e').map((e) =>
        renderOmmlNode(e, unparsedTags).trim()
      );
      const inner = parts.join(sep);
      const fmtDelim = (d: string) => (d === '{' || d === '}' ? `\\${d}` : d);
      return `\\left${fmtDelim(leftDelim)}${inner}\\right${fmtDelim(rightDelim)}`;
    }

    case 'm:func': {
      const fName = renderOmmlNode(findDirectChild(node, 'm:fName') ?? { ...node, children: [] }, unparsedTags).trim();
      const body = renderOmmlNode(findDirectChild(node, 'm:e') ?? { ...node, children: [] }, unparsedTags).trim();
      const stdFuncs = new Set(['sin', 'cos', 'tan', 'cot', 'sec', 'csc', 'log', 'ln', 'exp', 'lim', 'max', 'min', 'det', 'gcd']);
      const fnLatex = stdFuncs.has(fName) ? `\\${fName}` : `\\operatorname{${fName}}`;
      return `${fnLatex} ${body}`;
    }

    case 'm:limLow': {
      const body = renderOmmlNode(findDirectChild(node, 'm:e') ?? { ...node, children: [] }, unparsedTags).trim();
      const lim = renderOmmlNode(findDirectChild(node, 'm:lim') ?? { ...node, children: [] }, unparsedTags).trim();
      if (body === 'lim') return `\\lim_{${lim}}`;
      return `\\underset{${lim}}{${body}}`;
    }

    case 'm:limUpp': {
      const body = renderOmmlNode(findDirectChild(node, 'm:e') ?? { ...node, children: [] }, unparsedTags).trim();
      const lim = renderOmmlNode(findDirectChild(node, 'm:lim') ?? { ...node, children: [] }, unparsedTags).trim();
      return `\\overset{${lim}}{${body}}`;
    }

    case 'm:acc': {
      const pr = findDirectChild(node, 'm:accPr');
      const chr = getAttr(findDirectChild(pr ?? node, 'm:chr'), 'm:val') ?? '^';
      const body = renderOmmlNode(findDirectChild(node, 'm:e') ?? { ...node, children: [] }, unparsedTags).trim();
      if (chr === '\u20d7' || chr === '→') return `\\vec{${body}}`;
      if (chr === '\u0304' || chr === '¯') return `\\bar{${body}}`;
      if (chr === '\u0303' || chr === '~') return `\\tilde{${body}}`;
      if (chr === '\u0307') return `\\dot{${body}}`;
      return `\\hat{${body}}`;
    }

    case 'm:bar': {
      const body = renderOmmlNode(findDirectChild(node, 'm:e') ?? { ...node, children: [] }, unparsedTags).trim();
      return `\\overline{${body}}`;
    }

    case 'm:m': {
      const rows = findDirectChildren(node, 'm:mr').map((mr) =>
        findDirectChildren(mr, 'm:e')
          .map((cell) => renderOmmlNode(cell, unparsedTags).trim())
          .join(' & ')
      );
      return `\\begin{matrix} ${rows.join(' \\\\ ')} \\end{matrix}`;
    }

    case 'm:eqArr': {
      const lines = findDirectChildren(node, 'm:e').map((e) =>
        renderOmmlNode(e, unparsedTags).trim()
      );
      return lines.join(' \\\\ ');
    }

    default: {
      if (name.startsWith('m:')) {
        unparsedTags.add(name);
      }
      return renderChildren();
    }
  }
}

/**
 * Convert a standalone Word OMML `<m:oMath>` or `<m:oMathPara>` XML snippet
 * into clean LaTeX, reporting any unsupported OMML tags encountered.
 */
export function extractOmmlLatex(ommlXml: string): {
  latex: string;
  unparsedTags: string[];
} {
  const root = parseXmlFragment(ommlXml);
  const unparsedTags = new Set<string>();
  const latex = renderOmmlNode(root, unparsedTags)
    .replace(/\s+/g, ' ')
    .trim();
  return {
    latex,
    unparsedTags: Array.from(unparsedTags),
  };
}

function renderDocxParagraphNode(
  node: XmlNode,
  unparsedTags: Set<string>,
  mathCounter: { count: number }
): string {
  if (node.type === 'text') {
    return '';
  }

  switch (node.name) {
    case 'w:t':
    case 'w:delText':
      return node.children.map((c) => (c.type === 'text' ? c.text : '')).join('');
    case 'w:br':
    case 'w:cr':
      return '\n';
    case 'w:tab':
      return '   ';
    case 'm:oMathPara': {
      const mathTags = new Set<string>();
      const inner = findDirectChildren(node, 'm:oMath')
        .map((m) => renderOmmlNode(m, mathTags).trim())
        .filter(Boolean)
        .join(' \\\\ ');
      const latex = inner || renderOmmlNode(node, mathTags).trim();
      for (const tag of mathTags) unparsedTags.add(tag);
      mathCounter.count++;
      if (!latex) {
        unparsedTags.add('m:oMathPara');
        return '';
      }
      return `$$${latex}$$`;
    }
    case 'm:oMath': {
      const mathTags = new Set<string>();
      const latex = renderOmmlNode(node, mathTags).replace(/\s+/g, ' ').trim();
      for (const tag of mathTags) unparsedTags.add(tag);
      mathCounter.count++;
      if (!latex) {
        unparsedTags.add('m:oMath');
        return '';
      }
      return `$${latex}$`;
    }
    default:
      return node.children
        .map((child) => renderDocxParagraphNode(child, unparsedTags, mathCounter))
        .join('');
  }
}

/**
 * Extract plain text with inline `$...$` / display `$$...$$` LaTeX markers
 * directly from Word's `word/document.xml`, preserving paragraph and table layout.
 */
export function extractDocxXmlText(documentXml: string): {
  text: string;
  mathCount: number;
  warnings: ImportWarningCode[];
  unparsedTags: string[];
} {
  const root = parseXmlFragment(documentXml);
  const unparsedTags = new Set<string>();
  const mathCounter = { count: 0 };
  const lines: string[] = [];

  const walk = (node: XmlNode) => {
    if (node.type !== 'element') return;

    if (node.name === 'w:tr') {
      const cells = findDirectChildren(node, 'w:tc').map((tc) => {
        const cellLines: string[] = [];
        const collectParas = (n: XmlNode) => {
          if (n.type !== 'element') return;
          if (n.name === 'w:p') {
            const pText = renderDocxParagraphNode(n, unparsedTags, mathCounter).trim();
            if (pText) cellLines.push(pText);
          } else {
            n.children.forEach(collectParas);
          }
        };
        collectParas(tc);
        return cellLines.join(' ');
      });
      const rowText = cells.filter(Boolean).join('   ');
      if (rowText) lines.push(rowText);
      return;
    }

    if (node.name === 'w:p') {
      const pText = renderDocxParagraphNode(node, unparsedTags, mathCounter);
      if (pText.trim().length > 0) {
        lines.push(pText.trimEnd());
      } else {
        lines.push('');
      }
      return;
    }

    for (const child of node.children) {
      walk(child);
    }
  };

  walk(root);

  const warnings: ImportWarningCode[] =
    unparsedTags.size > 0 ? ['unparsed_math'] : [];

  return {
    text: lines.join('\n').replace(/\n{3,}/g, '\n\n').trim(),
    mathCount: mathCounter.count,
    warnings,
    unparsedTags: Array.from(unparsedTags),
  };
}

// ============================================================================
// Two-Stage Deterministic Exact Extraction Parser
// ============================================================================

export interface ParsePageInput {
  page: number;
  text: string;
  multiColumnUncertain?: boolean;
  ocrConfidence?: number | null;
  warnings?: ImportWarningCode[];
}

export interface ParseExamDocumentInput {
  sourceFileId: string;
  pages?: ParsePageInput[];
  pdfPages?: PdfPageInput[];
  text?: string;
  docxXml?: string;
  defaultSubject?: string | null;
  defaultTopic?: string | null;
  coordinateOrigin?: 'pdf_bottom_up' | 'top_down';
}

export interface ParsedAnswerKeyEntry {
  questionNumber: number;
  rawAnswer: string;
  explanation: string | null;
}

export interface ParseExamDocumentResult {
  drafts: ExtractedQuestionDraft[];
  answerKeyEntries: Record<number, ParsedAnswerKeyEntry>;
  warnings: ImportWarningCode[];
  stats: {
    totalExtracted: number;
    missingAnswerKeyCount: number;
    multiColumnPages: number;
  };
}

interface RawOptionItem {
  label: string;
  text: string;
}

interface RawQuestionBlock {
  questionNumber: number;
  stemLines: string[];
  options: RawOptionItem[];
  inlineAnswerRaw: string | null;
  explanationLines: string[];
  marks: number | null;
  negativeMarks: number | null;
  sourcePage: number;
  groupTempId: string | null;
  stimulusMd: string | null;
  warnings: Set<ImportWarningCode>;
  ocrConfidence: number | null;
}

const OPTION_ID_ALPHABET = 'abcdefghijklmnopqrstuvwxyz';

function indexToOptionId(index: number): string {
  if (index >= 0 && index < OPTION_ID_ALPHABET.length) {
    return OPTION_ID_ALPHABET[index]!;
  }
  return `opt_${index + 1}`;
}

function labelToOptionIndex(label: string): number | null {
  const clean = label.trim().toLowerCase();
  if (/^[a-z]$/.test(clean)) {
    return clean.charCodeAt(0) - 97;
  }
  if (/^\d+$/.test(clean)) {
    const n = parseInt(clean, 10);
    return n >= 1 ? n - 1 : null;
  }
  const roman: Record<string, number> = {
    i: 0,
    ii: 1,
    iii: 2,
    iv: 3,
    v: 4,
    vi: 5,
    vii: 6,
    viii: 7,
  };
  return roman[clean] ?? null;
}

function splitInlineOptions(line: string, expectedStartIndex: number): RawOptionItem[] | null {
  // Match option labels at line start or after whitespace, followed by whitespace
  const markerRegex = /(?:^|\s+)(?:\(([A-Ha-h]|[1-8])\)|([A-Ha-h])[.)]|([1-8])\))\s+/g;
  const hits: Array<{
    label: string;
    index: number;
    markerStart: number;
    contentStart: number;
  }> = [];

  let match: RegExpExecArray | null;
  while ((match = markerRegex.exec(line)) !== null) {
    const label = (match[1] ?? match[2] ?? match[3] ?? '').trim();
    const idx = labelToOptionIndex(label);
    if (idx === null) continue;
    const markerOffset = match[0].search(/\S/);
    hits.push({
      label,
      index: idx,
      markerStart: match.index + Math.max(0, markerOffset),
      contentStart: match.index + match[0].length,
    });
  }

  if (hits.length === 0) return null;

  // Filter hits to an ascending chain starting near expectedStartIndex (or 0)
  const startsAtBeginning = hits[0]!.markerStart === 0;
  if (!startsAtBeginning && hits.length < 2) {
    return null;
  }

  const chain: typeof hits = [];
  let cursor = startsAtBeginning ? expectedStartIndex : 0;
  for (const hit of hits) {
    if (chain.length === 0) {
      if (hit.index === cursor || hit.index === 0) {
        chain.push(hit);
        cursor = hit.index + 1;
      }
    } else if (hit.index === cursor) {
      chain.push(hit);
      cursor++;
    }
  }

  if (chain.length === 0) return null;
  if (!startsAtBeginning && chain.length < 2) return null;

  const out: RawOptionItem[] = [];
  for (let i = 0; i < chain.length; i++) {
    const cur = chain[i]!;
    const next = chain[i + 1];
    const sliceEnd = next ? next.markerStart : line.length;
    const text = line.slice(cur.contentStart, sliceEnd).trim();
    if (text.length > 0) {
      out.push({ label: cur.label, text });
    }
  }
  return out.length > 0 ? out : null;
}

function extractInlineMarks(text: string): {
  cleaned: string;
  marks: number | null;
  negativeMarks: number | null;
} {
  let cleaned = text;
  let marks: number | null = null;
  let negativeMarks: number | null = null;

  // [+4, -1] or (+4 / -1) or [4 marks, -1 negative]
  const dualMatch = cleaned.match(
    /\s*[\[(]\s*\+?(\d+(?:\.\d+)?)\s*(?:marks?|pts?|points?)?\s*[,/;]\s*-\s*(\d+(?:\.\d+)?)\s*(?:negative|neg|marks?|pts?)?\s*[\])]\s*$/i
  );
  if (dualMatch) {
    marks = parseFloat(dualMatch[1]!);
    negativeMarks = parseFloat(dualMatch[2]!);
    cleaned = cleaned.slice(0, dualMatch.index).trimEnd();
    return { cleaned, marks, negativeMarks };
  }

  // [2 marks], (3 pts), [5 points], (1 mark)
  const singleMatch = cleaned.match(
    /\s*[\[(]\s*(\d+(?:\.\d+)?)\s*(?:marks?|pts?|points?)\s*[\])]\s*$/i
  );
  if (singleMatch) {
    marks = parseFloat(singleMatch[1]!);
    cleaned = cleaned.slice(0, singleMatch.index).trimEnd();
  }

  return { cleaned, marks, negativeMarks };
}

function parseQuestionStart(
  line: string
): { qNum: number; rest: string; style: 'dot' | 'paren' | 'q' | 'wrapped' } | null {
  // Q1. / Q.1 / Q1) / Question 1:
  const qPrefix = line.match(
    /^\s*(?:Question|Q\.?)\s*(\d{1,4})\s*[.):\-]\s*(.*)$/i
  );
  if (qPrefix) {
    return {
      qNum: parseInt(qPrefix[1]!, 10),
      rest: (qPrefix[2] ?? '').trim(),
      style: 'q',
    };
  }

  // (1) ...
  const wrapped = line.match(/^\s*\((\d{1,4})\)\s+(.+)$/);
  if (wrapped) {
    return {
      qNum: parseInt(wrapped[1]!, 10),
      rest: wrapped[2]!.trim(),
      style: 'wrapped',
    };
  }

  // 1. ... or 1) ...
  const num = line.match(/^\s*(\d{1,4})([.)])\s+(.+)$/);
  if (num) {
    return {
      qNum: parseInt(num[1]!, 10),
      rest: num[3]!.trim(),
      style: num[2] === '.' ? 'dot' : 'paren',
    };
  }

  return null;
}

function isAnswerKeySectionHeading(line: string): { isHeading: boolean; inlineTail: string } {
  const trimmed = line.trim();
  const m = trimmed.match(
    /^(?:#+\s*)?(?:answers?\s*(?:&|and)\s*solutions?|answer\s*key|correct\s*answers?|marking\s*scheme|key)\s*(?::\s*(.*))?$/i
  );
  if (!m) return { isHeading: false, inlineTail: '' };
  return { isHeading: true, inlineTail: (m[1] ?? '').trim() };
}

function parseAnswerKeyGridLines(lines: string[]): Record<number, ParsedAnswerKeyEntry> {
  const entries: Record<number, ParsedAnswerKeyEntry> = {};

  // First check for horizontal tabular answer grids:
  // Row A: "1   2   3   4"
  // Row B: "B   D   A   C"
  const usedRowIndices = new Set<number>();
  for (let i = 0; i < lines.length - 1; i++) {
    const headerTokens = lines[i]!.trim().split(/\s{2,}|\t|\|/).map((t) => t.trim()).filter(Boolean);
    const valueTokens = lines[i + 1]!.trim().split(/\s{2,}|\t|\|/).map((t) => t.trim()).filter(Boolean);
    const fallbackHeader =
      headerTokens.length <= 1 ? lines[i]!.trim().split(/\s+/).filter(Boolean) : headerTokens;
    const fallbackValues =
      valueTokens.length <= 1 ? lines[i + 1]!.trim().split(/\s+/).filter(Boolean) : valueTokens;

    if (
      fallbackHeader.length >= 2 &&
      fallbackHeader.length === fallbackValues.length &&
      fallbackHeader.every((t) => /^Q?\d{1,4}$/i.test(t)) &&
      fallbackValues.every((t) => !/^Q?\d{1,4}[.)]/.test(t))
    ) {
      for (let k = 0; k < fallbackHeader.length; k++) {
        const qNum = parseInt(fallbackHeader[k]!.replace(/^Q/i, ''), 10);
        entries[qNum] = {
          questionNumber: qNum,
          rawAnswer: fallbackValues[k]!,
          explanation: null,
        };
      }
      usedRowIndices.add(i);
      usedRowIndices.add(i + 1);
      i++;
    }
  }

  const remainingText = lines
    .filter((_l, idx) => !usedRowIndices.has(idx))
    .join('\n');

  if (!remainingText.trim()) {
    return entries;
  }

  // Match entries like:
  // "1. B", "2) D", "(3) A, C", "Q4: 42", "5 - True"
  const itemRegex =
    /(?:^|[\s|;])(?:Q\.?\s*(\d{1,4})\s*[.):\-]?|\((\d{1,4})\)|(\d{1,4})\s*[.):\-])\s*/gi;
  const markers: Array<{ qNum: number; start: number; contentStart: number }> = [];
  let match: RegExpExecArray | null;
  while ((match = itemRegex.exec(remainingText)) !== null) {
    const numStr = match[1] ?? match[2] ?? match[3];
    if (!numStr) continue;
    const qNum = parseInt(numStr, 10);
    // Avoid splitting inside numeric answers like "3.14" or "1 - 2"
    if (match[3] && remainingText[match.index + match[0].length - 1] === undefined) continue;
    const prevIdx = markers[markers.length - 1]?.qNum ?? 0;
    if (qNum <= 0 || (markers.length > 0 && qNum < prevIdx && qNum > 500)) continue;
    markers.push({
      qNum,
      start: match.index,
      contentStart: match.index + match[0].length,
    });
  }

  for (let i = 0; i < markers.length; i++) {
    const cur = markers[i]!;
    const next = markers[i + 1];
    const sliceEnd = next ? next.start : remainingText.length;
    let rawSlice = remainingText.slice(cur.contentStart, sliceEnd).replace(/^[|\s;]+|[|\s;]+$/g, '');
    if (!rawSlice) continue;

    let explanation: string | null = null;
    const expMatch = rawSlice.match(/\s*(?:[-–—]|\()\s*(?:Explanation|Sol(?:ution)?|Rationale)\s*:\s*([^)]+)\)?$/i);
    if (expMatch) {
      explanation = expMatch[1]!.trim();
      rawSlice = rawSlice.slice(0, expMatch.index).trim();
    }

    entries[cur.qNum] = {
      questionNumber: cur.qNum,
      rawAnswer: rawSlice,
      explanation,
    };
  }

  return entries;
}

function hasUnbalancedMathDelimiters(text: string): boolean {
  // Ignore escaped \$
  const unescaped = text.replace(/\\\$/g, '');
  const displayMatches = unescaped.match(/\$\$/g)?.length ?? 0;
  if (displayMatches % 2 !== 0) return true;
  const withoutDisplay = unescaped.replace(/\$\$[\s\S]*?\$\$/g, '');
  const inlineMatches = withoutDisplay.match(/\$/g)?.length ?? 0;
  return inlineMatches % 2 !== 0;
}

function parseAnswerKeyFromRaw(
  raw: string,
  options: QuestionOption[],
  optionLabelToId: Map<string, string>
): {
  typeHint: QuestionType | null;
  answerKey: AnswerKey | null;
  shortAnswerRules: ShortAnswerRules | null;
  invalidReason: boolean;
} {
  const clean = raw.trim();
  if (!clean) {
    return { typeHint: null, answerKey: null, shortAnswerRules: null, invalidReason: false };
  }

  // True/False detection
  const tfLower = clean.toLowerCase();
  if (
    (tfLower === 'true' || tfLower === 'false' || tfLower === 't' || tfLower === 'f') &&
    (options.length === 0 ||
      (options.length === 2 &&
        options.some((o) => o.textMd.trim().toLowerCase() === 'true') &&
        options.some((o) => o.textMd.trim().toLowerCase() === 'false')))
  ) {
    const correctBoolean = tfLower === 'true' || tfLower === 't';
    return {
      typeHint: 'true_false',
      answerKey: { type: 'true_false', correctBoolean },
      shortAnswerRules: null,
      invalidReason: false,
    };
  }

  // Option-based MCQ answers
  if (options.length > 0) {
    const parts = clean
      .split(/[,&/]|\band\b/i)
      .map((p) => p.trim().replace(/^[(\[]+|[)\].]+$/g, '').toLowerCase())
      .filter(Boolean);

    if (parts.length === 1 && parts[0]!.length > 1 && /^[a-h]{2,}$/.test(parts[0]!)) {
      // Compact multi-select e.g. "AC"
      const chars = parts[0]!.split('');
      const ids = chars
        .map((c) => optionLabelToId.get(c))
        .filter((id): id is string => Boolean(id));
      if (ids.length === chars.length && ids.length >= 2) {
        return {
          typeHint: 'multi_mcq',
          answerKey: { type: 'multi_mcq', correctOptionIds: Array.from(new Set(ids)) },
          shortAnswerRules: null,
          invalidReason: false,
        };
      }
    }

    const mappedIds: string[] = [];
    let allMapped = parts.length > 0;
    for (const part of parts) {
      const id = optionLabelToId.get(part);
      if (!id) {
        allMapped = false;
        break;
      }
      mappedIds.push(id);
    }

    if (allMapped) {
      const uniqueIds = Array.from(new Set(mappedIds));
      if (uniqueIds.length === 1) {
        return {
          typeHint: 'single_mcq',
          answerKey: { type: 'single_mcq', correctOptionId: uniqueIds[0]! },
          shortAnswerRules: null,
          invalidReason: false,
        };
      }
      return {
        typeHint: 'multi_mcq',
        answerKey: { type: 'multi_mcq', correctOptionIds: uniqueIds },
        shortAnswerRules: null,
        invalidReason: false,
      };
    }

    // Answer key did not match any extracted option (e.g. "E" for 4 options) -> do NOT fabricate
    return { typeHint: 'single_mcq', answerKey: null, shortAnswerRules: null, invalidReason: true };
  }

  // Open-ended numeric vs short_answer
  // Support "42", "-3.14", "3.14 ± 0.01", "9.8 m/s^2"
  const numTolMatch = clean.match(
    /^([+-]?\d+(?:\.\d+)?)\s*(?:±|\+\/-)\s*(\d+(?:\.\d+)?)(?:\s+([a-zA-Z0-9/^°%.-]+))?$/
  );
  if (numTolMatch) {
    const targetValue = parseFloat(numTolMatch[1]!);
    const tolerance = parseFloat(numTolMatch[2]!);
    const unit = numTolMatch[3]?.trim() || null;
    if (Number.isFinite(targetValue) && Number.isFinite(tolerance)) {
      return {
        typeHint: 'numeric',
        answerKey: { type: 'numeric', targetValue, tolerance, unit },
        shortAnswerRules: null,
        invalidReason: false,
      };
    }
  }

  const plainNumMatch = clean.match(/^([+-]?\d+(?:\.\d+)?)(?:\s+([a-zA-Z0-9/^°%.-]{1,16}))?$/);
  if (plainNumMatch) {
    const targetValue = parseFloat(plainNumMatch[1]!);
    const unit = plainNumMatch[2]?.trim() || null;
    if (Number.isFinite(targetValue)) {
      return {
        typeHint: 'numeric',
        answerKey: { type: 'numeric', targetValue, tolerance: 0, unit },
        shortAnswerRules: null,
        invalidReason: false,
      };
    }
  }

  const aliases = clean
    .split(/\s*(?:\||;|\/|\bor\b)\s*/i)
    .map((a) => a.trim())
    .filter((a) => a.length > 0);
  const acceptedAnswers = aliases.length > 0 ? aliases : [clean];
  return {
    typeHint: 'short_answer',
    answerKey: { type: 'short_answer', acceptedAnswers },
    shortAnswerRules: {
      acceptedAnswers,
      caseSensitive: false,
      trimWhitespace: true,
      normalizeWhitespace: true,
    },
    invalidReason: false,
  };
}

function inferDifficulty(stemMd: string): DifficultyLevel {
  if (stemMd.length > 320 || /\\int|\\sum|\\begin\{matrix\}/.test(stemMd)) {
    return 'hard';
  }
  return 'medium';
}

/**
 * Deterministic two-stage Exact Extraction parser:
 * - Stage 1: Reconstruct layout (if PDF items provided) or parse DOCX OMML XML / plain pages,
 *   separate end-of-paper answer-key grids, segment question boundaries, shared passages,
 *   options (including inline options), marks, and explanations verbatim.
 * - Stage 2: Match separate answer-key grid entries, infer question types, validate answer keys,
 *   compute calibrated confidence & Exact Extraction warnings (`missing_answer_key`, `low_confidence`,
 *   `multi_column_uncertain`, `unparsed_math`). Never invents missing answers or rewrites stems.
 */
export function parseExamDocument(
  input: ParseExamDocumentInput
): ParseExamDocumentResult {
  const pages: ParsePageInput[] = [];
  const docWarnings = new Set<ImportWarningCode>();
  let multiColumnPages = 0;

  if (input.pdfPages && input.pdfPages.length > 0) {
    for (const p of input.pdfPages) {
      const layout = reconstructPdfReadingOrder(p.items, {
        pageWidth: p.pageWidth,
        coordinateOrigin: input.coordinateOrigin ?? 'pdf_bottom_up',
      });
      const pageWarnings: ImportWarningCode[] = [];
      if (layout.multiColumnUncertain) {
        pageWarnings.push('multi_column_uncertain');
        docWarnings.add('multi_column_uncertain');
      }
      if (layout.columnCount === 2) {
        multiColumnPages++;
      }
      pages.push({
        page: p.page,
        text: layout.text,
        multiColumnUncertain: layout.multiColumnUncertain,
        warnings: pageWarnings,
      });
    }
  } else if (input.pages && input.pages.length > 0) {
    for (const p of input.pages) {
      if (p.multiColumnUncertain) {
        docWarnings.add('multi_column_uncertain');
      }
      for (const w of p.warnings ?? []) {
        docWarnings.add(w);
      }
      pages.push(p);
    }
  } else if (input.docxXml !== undefined) {
    const docx = extractDocxXmlText(input.docxXml);
    for (const w of docx.warnings) docWarnings.add(w);
    pages.push({
      page: 1,
      text: docx.text,
      warnings: docx.warnings,
    });
  } else if (input.text !== undefined) {
    pages.push({ page: 1, text: input.text });
  }

  // Flatten lines with page provenance
  interface TaggedLine {
    text: string;
    page: number;
    multiColumnUncertain: boolean;
    ocrConfidence: number | null;
    pageWarnings: ImportWarningCode[];
  }

  const allLines: TaggedLine[] = [];
  for (const p of pages) {
    const rawLines = p.text.replace(/\r\n?/g, '\n').split('\n');
    for (const line of rawLines) {
      allLines.push({
        text: line,
        page: p.page,
        multiColumnUncertain: Boolean(p.multiColumnUncertain),
        ocrConfidence: p.ocrConfidence ?? null,
        pageWarnings: p.warnings ?? [],
      });
    }
  }

  // Stage 1A: Separate end-of-paper Answer Key section(s)
  let answerKeyStartIdx = -1;
  let answerKeyInlineTail = '';
  for (let i = 0; i < allLines.length; i++) {
    const heading = isAnswerKeySectionHeading(allLines[i]!.text);
    if (heading.isHeading) {
      answerKeyStartIdx = i;
      answerKeyInlineTail = heading.inlineTail;
      break;
    }
  }

  const bodyLines =
    answerKeyStartIdx >= 0 ? allLines.slice(0, answerKeyStartIdx) : allLines;
  const answerKeyLines =
    answerKeyStartIdx >= 0
      ? [
          ...(answerKeyInlineTail ? [answerKeyInlineTail] : []),
          ...allLines.slice(answerKeyStartIdx + 1).map((l) => l.text),
        ]
      : [];

  const answerKeyEntries = parseAnswerKeyGridLines(answerKeyLines);

  // Stage 1B: Segment questions, passages/groups, options, marks, explanations
  const blocks: RawQuestionBlock[] = [];
  let currentBlock: RawQuestionBlock | null = null;
  let activeGroup: {
    tempId: string;
    stimulusLines: string[];
    rangeEnd: number | null;
    collecting: boolean;
  } | null = null;
  let groupCounter = 0;
  let inExplanation = false;

  const finalizeCurrentBlock = () => {
    if (currentBlock) {
      blocks.push(currentBlock);
      currentBlock = null;
    }
    inExplanation = false;
  };

  for (let i = 0; i < bodyLines.length; i++) {
    const entry = bodyLines[i]!;
    const trimmed = entry.text.trim();

    if (!trimmed) {
      if (activeGroup?.collecting && activeGroup.stimulusLines.length > 0) {
        activeGroup.collecting = false;
      }
      continue;
    }

    // Passage / Shared Stimulus detection
    const passageMatch = trimmed.match(
      /^(?:Directions\s*(?:\(Q\.?\s*(\d+)\s*[-–to]+\s*Q?\.?\s*(\d+)\))?|Passage\s*\d*|Comprehension\s*\d*|Read\s+the\s+following\s+passage[^:]*)\s*:\s*(.*)$/i
    );
    if (passageMatch && !parseQuestionStart(trimmed)) {
      finalizeCurrentBlock();
      groupCounter++;
      const rangeEnd = passageMatch[2] ? parseInt(passageMatch[2], 10) : null;
      const tail = (passageMatch[3] ?? '').trim();
      activeGroup = {
        tempId: `grp_${groupCounter}`,
        stimulusLines: tail ? [tail] : [],
        rangeEnd,
        collecting: true,
      };
      continue;
    }

    const qStart = parseQuestionStart(trimmed);

    // Check if `1)` / `(1)` is actually a numbered option inside an open question
    const isNumberedOptionInOpenQ =
      qStart !== null &&
      currentBlock !== null &&
      (qStart.style === 'paren' || qStart.style === 'wrapped') &&
      currentBlock.options.length === qStart.qNum - 1 &&
      (currentBlock.options.length > 0 || qStart.qNum === 1) &&
      qStart.qNum <= 8 &&
      qStart.qNum !== currentBlock.questionNumber + 1;

    if (qStart && !isNumberedOptionInOpenQ) {
      finalizeCurrentBlock();
      if (activeGroup) {
        activeGroup.collecting = false;
        if (activeGroup.rangeEnd !== null && qStart.qNum > activeGroup.rangeEnd) {
          activeGroup = null;
        }
      }

      const marksInfo = extractInlineMarks(qStart.rest);
      const warnings = new Set<ImportWarningCode>(entry.pageWarnings);
      if (entry.multiColumnUncertain) warnings.add('multi_column_uncertain');

      currentBlock = {
        questionNumber: qStart.qNum,
        stemLines: marksInfo.cleaned ? [marksInfo.cleaned] : [],
        options: [],
        inlineAnswerRaw: null,
        explanationLines: [],
        marks: marksInfo.marks,
        negativeMarks: marksInfo.negativeMarks,
        sourcePage: entry.page,
        groupTempId: activeGroup && activeGroup.stimulusLines.length > 0 ? activeGroup.tempId : null,
        stimulusMd:
          activeGroup && activeGroup.stimulusLines.length > 0
            ? activeGroup.stimulusLines.join('\n')
            : null,
        warnings,
        ocrConfidence: entry.ocrConfidence,
      };
      continue;
    }

    if (activeGroup?.collecting) {
      activeGroup.stimulusLines.push(trimmed);
      continue;
    }

    if (!currentBlock) {
      continue;
    }

    // Track page-level warnings on continuation lines
    for (const pw of entry.pageWarnings) currentBlock.warnings.add(pw);
    if (entry.multiColumnUncertain) currentBlock.warnings.add('multi_column_uncertain');
    if (entry.ocrConfidence !== null) {
      currentBlock.ocrConfidence =
        currentBlock.ocrConfidence === null
          ? entry.ocrConfidence
          : Math.min(currentBlock.ocrConfidence, entry.ocrConfidence);
    }

    // Explicit marks line inside question
    const marksLine = trimmed.match(
      /^(?:Marks|Points)\s*:\s*\+?(\d+(?:\.\d+)?)(?:\s*[,/]\s*-\s*(\d+(?:\.\d+)?))?$/i
    );
    if (marksLine) {
      currentBlock.marks = parseFloat(marksLine[1]!);
      if (marksLine[2]) currentBlock.negativeMarks = parseFloat(marksLine[2]!);
      continue;
    }

    // Inline answer line
    const ansMatch = trimmed.match(
      /^(?:Correct\s+Answer|Answer|Ans\.?)\s*[:\-]\s*(.+)$/i
    );
    if (ansMatch) {
      currentBlock.inlineAnswerRaw = ansMatch[1]!.trim();
      inExplanation = false;
      continue;
    }

    // Explanation / Solution line
    const expMatch = trimmed.match(
      /^(?:Explanation|Solution|Sol\.?|Rationale|Hint)\s*[:\-]\s*(.*)$/i
    );
    if (expMatch) {
      inExplanation = true;
      if (expMatch[1]!.trim()) {
        currentBlock.explanationLines.push(expMatch[1]!.trim());
      }
      continue;
    }

    if (inExplanation) {
      currentBlock.explanationLines.push(trimmed);
      continue;
    }

    // Options extraction (including inline options on the same line)
    const inlineOpts = splitInlineOptions(trimmed, currentBlock.options.length);
    if (inlineOpts && inlineOpts.length > 0) {
      // If an inline option line started partway after stem text on the same line
      const firstHitIdx = trimmed.search(
        /(?:^|\s+)(?:\(([A-Ha-h]|[1-8])\)|([A-Ha-h])[.)]|([1-8])\))\s+/
      );
      if (firstHitIdx > 0 && currentBlock.options.length === 0) {
        const stemTail = trimmed.slice(0, firstHitIdx).trim();
        if (stemTail) {
          const marksInfo = extractInlineMarks(stemTail);
          if (marksInfo.marks !== null) currentBlock.marks = marksInfo.marks;
          if (marksInfo.negativeMarks !== null)
            currentBlock.negativeMarks = marksInfo.negativeMarks;
          if (marksInfo.cleaned) currentBlock.stemLines.push(marksInfo.cleaned);
        }
      }
      currentBlock.options.push(...inlineOpts);
      continue;
    }

    // Multi-line continuation of last option vs stem
    if (currentBlock.options.length > 0) {
      const lastOpt = currentBlock.options[currentBlock.options.length - 1]!;
      lastOpt.text = `${lastOpt.text}\n${trimmed}`;
    } else {
      const marksInfo = extractInlineMarks(trimmed);
      if (marksInfo.marks !== null && currentBlock.marks === null) {
        currentBlock.marks = marksInfo.marks;
      }
      if (marksInfo.negativeMarks !== null && currentBlock.negativeMarks === null) {
        currentBlock.negativeMarks = marksInfo.negativeMarks;
      }
      if (marksInfo.cleaned) {
        currentBlock.stemLines.push(marksInfo.cleaned);
      }
    }
  }

  finalizeCurrentBlock();

  // Stage 2: Build ExtractedQuestionDraft[] with exact answer-key matching, confidence & warnings
  const drafts: ExtractedQuestionDraft[] = [];
  let missingAnswerKeyCount = 0;

  for (let idx = 0; idx < blocks.length; idx++) {
    const block = blocks[idx]!;
    const rawStem = block.stemLines.join('\n').trim();
    if (!rawStem) continue;

    const optionLabelToId = new Map<string, string>();
    const options: QuestionOption[] = block.options.map((opt, optIdx) => {
      const id = indexToOptionId(optIdx);
      optionLabelToId.set(opt.label.toLowerCase(), id);
      optionLabelToId.set(id, id);
      optionLabelToId.set(String(optIdx + 1), id);
      return {
        id,
        textMd: opt.text.trim(),
      };
    });

    const gridEntry = answerKeyEntries[block.questionNumber];
    const rawAnswer = block.inlineAnswerRaw ?? gridEntry?.rawAnswer ?? null;
    const parsedAnswer = rawAnswer
      ? parseAnswerKeyFromRaw(rawAnswer, options, optionLabelToId)
      : {
          typeHint: null,
          answerKey: null,
          shortAnswerRules: null,
          invalidReason: false,
        };

    let type: QuestionType;
    if (parsedAnswer.typeHint) {
      type = parsedAnswer.typeHint;
    } else if (options.length === 2) {
      const texts = options.map((o) => o.textMd.trim().toLowerCase());
      if (texts.includes('true') && texts.includes('false')) {
        type = 'true_false';
      } else {
        type = 'single_mcq';
      }
    } else if (options.length > 0) {
      type = /\b(select all|choose all|multiple|which of the following are)\b/i.test(rawStem)
        ? 'multi_mcq'
        : 'single_mcq';
    } else {
      type = 'short_answer';
    }

    const explanationParts = [...block.explanationLines];
    if (gridEntry?.explanation) {
      explanationParts.push(gridEntry.explanation);
    }
    const explanationMd =
      explanationParts.length > 0 ? explanationParts.join('\n').trim() : null;

    const warnings = new Set<ImportWarningCode>(block.warnings);

    if (!parsedAnswer.answerKey) {
      warnings.add('missing_answer_key');
      missingAnswerKeyCount++;
    }

    if (
      hasUnbalancedMathDelimiters(rawStem) ||
      options.some((o) => hasUnbalancedMathDelimiters(o.textMd))
    ) {
      warnings.add('unparsed_math');
    }

    // Calibrate confidence deterministically
    let confidence = 0.96;
    if (block.ocrConfidence !== null) {
      // Tesseract reports 0..100 or 0..1
      const normalizedOcr =
        block.ocrConfidence > 1 ? block.ocrConfidence / 100 : block.ocrConfidence;
      confidence = Math.min(confidence, Math.max(0.2, normalizedOcr));
    }
    if (!parsedAnswer.answerKey) confidence -= 0.12;
    if (parsedAnswer.invalidReason) confidence -= 0.25;
    if (warnings.has('multi_column_uncertain')) confidence -= 0.15;
    if (warnings.has('unparsed_math')) confidence -= 0.18;
    if (options.length === 1) confidence -= 0.25;
    if (rawStem.length < 8) confidence -= 0.2;

    confidence = Math.max(0.1, Math.min(0.99, Math.round(confidence * 100) / 100));
    if (confidence < 0.7) {
      warnings.add('low_confidence');
    }

    const warningList = Array.from(warnings);
    for (const w of warningList) docWarnings.add(w);

    drafts.push({
      tempId: `${input.sourceFileId}_q${block.questionNumber}_${idx + 1}`,
      sourceFileId: input.sourceFileId,
      sourcePage: block.sourcePage,
      groupTempId: block.groupTempId,
      stimulusMd: block.stimulusMd,
      cropBbox: null,
      cropAssetKey: null,
      type,
      stemMd: rawStem,
      options: type === 'true_false' ? [] : options,
      answerKey: parsedAnswer.answerKey,
      shortAnswerRules: parsedAnswer.shortAnswerRules,
      explanationMd,
      difficulty: inferDifficulty(rawStem),
      subject: input.defaultSubject ?? null,
      topic: input.defaultTopic ?? null,
      marks: block.marks ?? 1,
      negativeMarks: block.negativeMarks ?? 0,
      extractionMode: 'exact',
      confidence,
      warnings: warningList,
    });
  }

  return {
    drafts,
    answerKeyEntries,
    warnings: Array.from(docWarnings),
    stats: {
      totalExtracted: drafts.length,
      missingAnswerKeyCount,
      multiColumnPages,
    },
  };
}
