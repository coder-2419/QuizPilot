import { Hono, type Context } from 'hono';
import { z } from 'zod';
import {
  approveImportDraftsSchema,
  type ImportBatch,
  type ImportBatchStatus,
  type ImportFile,
  type ImportFileStatus,
  type ImportMergeStrategy,
} from '@quizpilot/shared';
import {
  computeContentHash,
  validateImportFileDescriptor,
  validateMagicBytes,
} from '@quizpilot/shared/parser';
import type { AppEnv } from '../env.js';
import { createStorageAdapter } from '../adapters/storage.js';
import { randomId } from '../lib/crypto.js';
import { parseJsonBody } from '../lib/validation.js';
import { requireRole } from '../middleware/auth.js';

export const importRoutes = new Hono<AppEnv>();

importRoutes.use('*', requireRole('creator', 'admin'));

const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_CROP_BYTES = 10 * 1024 * 1024; // 10 MB

const createBatchIntakeSchema = z.object({
  targetBankId: z.string().min(1).nullable().optional(),
  mergeStrategy: z.enum(['combined', 'separate']).default('combined'),
  files: z
    .array(
      z.object({
        filename: z.string().trim().min(1).max(255),
        mimeType: z.string().trim().min(1).max(120),
        sizeBytes: z.number().int(),
        pageCount: z.number().int().min(1).max(500).nullable().optional(),
        headerBase64: z.string().max(1024).optional(),
      })
    )
    .min(1)
    .max(25),
});

const updateImportFileSchema = z.object({
  status: z.enum(['queued', 'extracting', 'ready_for_review', 'approved', 'failed']),
  pageCount: z.number().int().min(1).max(500).nullable().optional(),
  extractedCount: z.number().int().min(0).max(5000).optional(),
  errorMessage: z.string().max(1000).nullable().optional(),
});

const cropUploadJsonSchema = z.object({
  imageBase64: z.string().min(8).max(16 * 1024 * 1024),
  contentType: z.string().trim().max(120).optional(),
  filename: z.string().trim().max(255).optional(),
});

interface BatchRow {
  id: string;
  owner_id: string;
  target_bank_id: string | null;
  merge_strategy: ImportMergeStrategy;
  status: ImportBatchStatus;
  total_files: number;
  extracted_count: number;
  approved_count: number;
  created_at: string;
  expires_at: string;
}

interface ImportFileRow {
  id: string;
  batch_id: string;
  filename: string;
  mime_type: string;
  size_bytes: number;
  page_count: number | null;
  status: ImportFileStatus;
  extracted_count: number;
  approved_count: number;
  error_message: string | null;
  raw_asset_key: string | null;
  expires_at: string;
  created_at: string;
}

interface BankRow {
  id: string;
  owner_id: string;
  title: string;
  subject: string | null;
}

function mapBatchRow(row: BatchRow): ImportBatch {
  return {
    id: row.id,
    ownerId: row.owner_id,
    targetBankId: row.target_bank_id,
    mergeStrategy: row.merge_strategy,
    status: row.status,
    totalFiles: row.total_files,
    extractedCount: row.extracted_count,
    approvedCount: row.approved_count,
    createdAt: row.created_at,
    expiresAt: row.expires_at,
  };
}

function mapFileRow(row: ImportFileRow): ImportFile {
  return {
    id: row.id,
    batchId: row.batch_id,
    filename: row.filename,
    mimeType: row.mime_type,
    sizeBytes: row.size_bytes,
    pageCount: row.page_count,
    status: row.status,
    extractedCount: row.extracted_count,
    approvedCount: row.approved_count,
    errorMessage: row.error_message,
    rawAssetKey: row.raw_asset_key,
    expiresAt: row.expires_at,
    createdAt: row.created_at,
  };
}

function decodeBase64ToBytes(input: string): Uint8Array | null {
  try {
    const cleaned = input.replace(/^data:[^;]+;base64,/i, '').trim();
    const binary = atob(cleaned);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  } catch {
    return null;
  }
}

function deriveBankTitleFromFilename(filename: string, prefix?: string): string {
  const withoutExt = filename.replace(/\.[^/.]+$/, '').replace(/[_-]+/g, ' ').trim();
  const base = withoutExt || filename;
  if (prefix?.trim()) {
    return `${prefix.trim()} — ${base}`.slice(0, 160);
  }
  return base.slice(0, 160);
}

function extensionForImageMime(mime: string): string {
  switch (mime) {
    case 'image/png':
      return 'png';
    case 'image/webp':
      return 'webp';
    case 'image/jpeg':
      return 'jpg';
    default:
      return 'bin';
  }
}

async function loadOwnedBatch(
  db: D1Database,
  batchId: string,
  userId: string,
  isAdmin: boolean
): Promise<{ batch: BatchRow } | { errorStatus: 403 | 404; code: string; message: string }> {
  const batch = await db
    .prepare(
      `SELECT id, owner_id, target_bank_id, merge_strategy, status,
              total_files, extracted_count, approved_count, created_at, expires_at
       FROM import_batches
       WHERE id = ?1`
    )
    .bind(batchId)
    .first<BatchRow>();

  if (!batch) {
    return { errorStatus: 404, code: 'NOT_FOUND', message: 'Import batch not found.' };
  }
  if (!isAdmin && batch.owner_id !== userId) {
    return {
      errorStatus: 403,
      code: 'FORBIDDEN',
      message: 'You do not have access to this import batch.',
    };
  }
  return { batch };
}

function deriveBatchStatus(files: ImportFileRow[]): ImportBatchStatus {
  if (files.length === 0) return 'failed';
  if (files.every((f) => f.status === 'failed')) return 'failed';
  if (files.some((f) => f.status === 'queued' || f.status === 'extracting')) {
    return 'processing';
  }
  if (files.some((f) => f.status === 'ready_for_review')) {
    return 'ready_for_review';
  }
  if (files.some((f) => f.status === 'approved')) {
    return 'completed';
  }
  return 'ready_for_review';
}

// ---------------------------------------------------------------------------
// GET /api/imports/batches
// ---------------------------------------------------------------------------
importRoutes.get('/batches', async (c) => {
  const actor = c.get('actor')!;
  const includeAll = actor.role === 'admin' && c.req.query('all') === '1';

  const result = includeAll
    ? await c.env.DB.prepare(
        `SELECT id, owner_id, target_bank_id, merge_strategy, status,
                total_files, extracted_count, approved_count, created_at, expires_at
         FROM import_batches
         ORDER BY created_at DESC
         LIMIT 50`
      ).all<BatchRow>()
    : await c.env.DB.prepare(
        `SELECT id, owner_id, target_bank_id, merge_strategy, status,
                total_files, extracted_count, approved_count, created_at, expires_at
         FROM import_batches
         WHERE owner_id = ?1
         ORDER BY created_at DESC
         LIMIT 50`
      )
        .bind(actor.userId!)
        .all<BatchRow>();

  return c.json({ batches: result.results.map(mapBatchRow) });
});

// ---------------------------------------------------------------------------
// GET /api/imports/batches/:batchId
// ---------------------------------------------------------------------------
importRoutes.get('/batches/:batchId', async (c) => {
  const actor = c.get('actor')!;
  const batchId = c.req.param('batchId');
  const loaded = await loadOwnedBatch(
    c.env.DB,
    batchId,
    actor.userId!,
    actor.role === 'admin'
  );
  if ('errorStatus' in loaded) {
    return c.json(
      { error: { code: loaded.code, message: loaded.message } },
      loaded.errorStatus
    );
  }

  const filesRes = await c.env.DB.prepare(
    `SELECT id, batch_id, filename, mime_type, size_bytes, page_count, status,
            extracted_count, approved_count, error_message, raw_asset_key, expires_at, created_at
     FROM import_files
     WHERE batch_id = ?1
     ORDER BY created_at ASC`
  )
    .bind(batchId)
    .all<ImportFileRow>();

  return c.json({
    batch: mapBatchRow(loaded.batch),
    files: filesRes.results.map(mapFileRow),
  });
});

// ---------------------------------------------------------------------------
// POST /api/imports/batches
// ---------------------------------------------------------------------------
importRoutes.post('/batches', async (c) => {
  const actor = c.get('actor')!;
  const parsed = await parseJsonBody(c, createBatchIntakeSchema);
  if (!parsed.ok) return parsed.response;

  const { targetBankId, mergeStrategy, files } = parsed.data;

  if (targetBankId) {
    const bank = await c.env.DB.prepare(
      'SELECT id, owner_id, title, subject FROM question_banks WHERE id = ?1'
    )
      .bind(targetBankId)
      .first<BankRow>();
    if (!bank) {
      return c.json(
        { error: { code: 'NOT_FOUND', message: 'Target question bank not found.' } },
        404
      );
    }
    if (actor.role !== 'admin' && bank.owner_id !== actor.userId) {
      return c.json(
        {
          error: {
            code: 'FORBIDDEN',
            message: 'You do not own the specified target question bank.',
          },
        },
        403
      );
    }
  }

  const now = new Date();
  const createdAt = now.toISOString();
  const expiresAt = new Date(now.getTime() + SEVEN_DAYS_MS).toISOString();
  const batchId = randomId('impb');

  const preparedFiles: Array<{
    row: ImportFileRow;
    valid: boolean;
    errorCode?: string;
  }> = [];

  for (const file of files) {
    const headerBytes = file.headerBase64 ? decodeBase64ToBytes(file.headerBase64) : null;
    const validation = validateImportFileDescriptor({
      filename: file.filename,
      mimeType: file.mimeType,
      sizeBytes: file.sizeBytes,
      headerBytes,
    });

    const fileId = randomId('impf');
    const row: ImportFileRow = {
      id: fileId,
      batch_id: batchId,
      filename: file.filename,
      mime_type: validation.detectedMime ?? file.mimeType,
      size_bytes: Math.max(0, file.sizeBytes),
      page_count: file.pageCount ?? null,
      status: validation.ok ? 'queued' : 'failed',
      extracted_count: 0,
      approved_count: 0,
      error_message: validation.ok ? null : (validation.errorMessage ?? 'Invalid file.'),
      raw_asset_key: null,
      expires_at: expiresAt,
      created_at: createdAt,
    };
    preparedFiles.push({
      row,
      valid: validation.ok,
      errorCode: validation.errorCode,
    });
  }

  const anyValid = preparedFiles.some((f) => f.valid);
  const batchStatus: ImportBatchStatus = anyValid ? 'uploading' : 'failed';

  const batchRow: BatchRow = {
    id: batchId,
    owner_id: actor.userId!,
    target_bank_id: targetBankId ?? null,
    merge_strategy: mergeStrategy,
    status: batchStatus,
    total_files: preparedFiles.length,
    extracted_count: 0,
    approved_count: 0,
    created_at: createdAt,
    expires_at: expiresAt,
  };

  const statements: D1PreparedStatement[] = [
    c.env.DB.prepare(
      `INSERT INTO import_batches (
         id, owner_id, target_bank_id, merge_strategy, status,
         total_files, extracted_count, approved_count, created_at, expires_at
       ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, 0, 0, ?7, ?8)`
    ).bind(
      batchRow.id,
      batchRow.owner_id,
      batchRow.target_bank_id,
      batchRow.merge_strategy,
      batchRow.status,
      batchRow.total_files,
      batchRow.created_at,
      batchRow.expires_at
    ),
    ...preparedFiles.map(({ row }) =>
      c.env.DB.prepare(
        `INSERT INTO import_files (
           id, batch_id, filename, mime_type, size_bytes, page_count, status,
           extracted_count, approved_count, error_message, raw_asset_key, expires_at, created_at
         ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 0, 0, ?8, NULL, ?9, ?10)`
      ).bind(
        row.id,
        row.batch_id,
        row.filename,
        row.mime_type,
        row.size_bytes,
        row.page_count,
        row.status,
        row.error_message,
        row.expires_at,
        row.created_at
      )
    ),
  ];

  await c.env.DB.batch(statements);

  return c.json(
    {
      batch: mapBatchRow(batchRow),
      files: preparedFiles.map((f) => mapFileRow(f.row)),
    },
    201
  );
});

// ---------------------------------------------------------------------------
// PATCH /api/imports/batches/:batchId/files/:fileId
// ---------------------------------------------------------------------------
importRoutes.patch('/batches/:batchId/files/:fileId', async (c) => {
  const actor = c.get('actor')!;
  const batchId = c.req.param('batchId');
  const fileId = c.req.param('fileId');

  const loaded = await loadOwnedBatch(
    c.env.DB,
    batchId,
    actor.userId!,
    actor.role === 'admin'
  );
  if ('errorStatus' in loaded) {
    return c.json(
      { error: { code: loaded.code, message: loaded.message } },
      loaded.errorStatus
    );
  }

  const parsed = await parseJsonBody(c, updateImportFileSchema);
  if (!parsed.ok) return parsed.response;

  const existingFile = await c.env.DB.prepare(
    `SELECT id, batch_id, filename, mime_type, size_bytes, page_count, status,
            extracted_count, approved_count, error_message, raw_asset_key, expires_at, created_at
     FROM import_files
     WHERE id = ?1 AND batch_id = ?2`
  )
    .bind(fileId, batchId)
    .first<ImportFileRow>();

  if (!existingFile) {
    return c.json(
      { error: { code: 'NOT_FOUND', message: 'Import file not found in batch.' } },
      404
    );
  }

  const nextExtractedCount =
    parsed.data.extractedCount ?? existingFile.extracted_count;
  const nextPageCount =
    parsed.data.pageCount !== undefined
      ? parsed.data.pageCount
      : existingFile.page_count;
  const nextErrorMessage =
    parsed.data.errorMessage !== undefined
      ? parsed.data.errorMessage
      : parsed.data.status === 'failed'
        ? existingFile.error_message ?? 'Extraction failed.'
        : null;

  await c.env.DB.prepare(
    `UPDATE import_files
     SET status = ?1,
         page_count = ?2,
         extracted_count = ?3,
         error_message = ?4
     WHERE id = ?5 AND batch_id = ?6`
  )
    .bind(
      parsed.data.status,
      nextPageCount,
      nextExtractedCount,
      nextErrorMessage,
      fileId,
      batchId
    )
    .run();

  const allFilesRes = await c.env.DB.prepare(
    `SELECT id, batch_id, filename, mime_type, size_bytes, page_count, status,
            extracted_count, approved_count, error_message, raw_asset_key, expires_at, created_at
     FROM import_files
     WHERE batch_id = ?1
     ORDER BY created_at ASC`
  )
    .bind(batchId)
    .all<ImportFileRow>();

  const totalExtracted = allFilesRes.results.reduce(
    (sum, f) => sum + (f.extracted_count ?? 0),
    0
  );
  const nextBatchStatus = deriveBatchStatus(allFilesRes.results);

  await c.env.DB.prepare(
    `UPDATE import_batches
     SET extracted_count = ?1, status = ?2
     WHERE id = ?3`
  )
    .bind(totalExtracted, nextBatchStatus, batchId)
    .run();

  const updatedBatch: BatchRow = {
    ...loaded.batch,
    extracted_count: totalExtracted,
    status: nextBatchStatus,
  };
  const updatedFile = allFilesRes.results.find((f) => f.id === fileId)!;

  return c.json({
    batch: mapBatchRow(updatedBatch),
    file: mapFileRow(updatedFile),
  });
});

// ---------------------------------------------------------------------------
// POST /api/imports/batches/:batchId/files/:fileId/crop
// ---------------------------------------------------------------------------
importRoutes.post('/batches/:batchId/files/:fileId/crop', async (c) => {
  const actor = c.get('actor')!;
  const batchId = c.req.param('batchId');
  const fileId = c.req.param('fileId');

  const loaded = await loadOwnedBatch(
    c.env.DB,
    batchId,
    actor.userId!,
    actor.role === 'admin'
  );
  if ('errorStatus' in loaded) {
    return c.json(
      { error: { code: loaded.code, message: loaded.message } },
      loaded.errorStatus
    );
  }

  const fileRow = await c.env.DB.prepare(
    'SELECT id, status, expires_at FROM import_files WHERE id = ?1 AND batch_id = ?2'
  )
    .bind(fileId, batchId)
    .first<{ id: string; status: ImportFileStatus; expires_at: string }>();

  if (!fileRow) {
    return c.json(
      { error: { code: 'NOT_FOUND', message: 'Import file not found in batch.' } },
      404
    );
  }

  let bytes: Uint8Array | null = null;
  let declaredMime: string | null = null;
  let filename: string | null = null;

  const contentType = c.req.header('content-type') ?? '';
  if (contentType.includes('multipart/form-data')) {
    const formData = await c.req.formData();
    const candidate = formData.get('file') ?? formData.get('image');
    if (!candidate || typeof candidate === 'string') {
      return c.json(
        {
          error: {
            code: 'VALIDATION_ERROR',
            message: 'Multipart form must include an image Blob in field "file" or "image".',
          },
        },
        400
      );
    }
    const blob = candidate as File;
    bytes = new Uint8Array(await blob.arrayBuffer());
    declaredMime = blob.type || null;
    filename = blob.name || null;
  } else {
    const parsed = await parseJsonBody(c, cropUploadJsonSchema);
    if (!parsed.ok) return parsed.response;
    bytes = decodeBase64ToBytes(parsed.data.imageBase64);
    if (!bytes) {
      return c.json(
        {
          error: {
            code: 'INVALID_BASE64',
            message: 'imageBase64 could not be decoded.',
          },
        },
        400
      );
    }
    declaredMime = parsed.data.contentType ?? null;
    filename = parsed.data.filename ?? null;
  }

  if (bytes.byteLength > MAX_CROP_BYTES) {
    return c.json(
      {
        error: {
          code: 'FILE_TOO_LARGE',
          message: 'Cropped image exceeds 10 MB maximum size.',
        },
      },
      400
    );
  }

  const validation = validateMagicBytes(bytes, declaredMime, filename);
  if (
    !validation.ok ||
    !validation.detectedMime ||
    !['image/png', 'image/webp', 'image/jpeg'].includes(validation.detectedMime)
  ) {
    return c.json(
      {
        error: {
          code: validation.errorCode ?? 'INVALID_CROP_IMAGE',
          message:
            validation.errorMessage ??
            'Cropped diagram/formula uploads must be valid PNG, WEBP, or JPEG images.',
        },
      },
      400
    );
  }

  const ext = extensionForImageMime(validation.detectedMime);
  const cropId = randomId('crop');
  const assetKey = `imports/${loaded.batch.owner_id}/${batchId}/${fileId}/${cropId}.${ext}`;

  const storage = createStorageAdapter(c.env);
  const meta = await storage.putObject(assetKey, bytes, {
    contentType: validation.detectedMime,
    expiresAt: fileRow.expires_at,
    metadata: {
      ownerId: loaded.batch.owner_id,
      batchId,
      fileId,
    },
  });

  return c.json(
    {
      assetKey: meta.key,
      url: `/api/imports/assets?key=${encodeURIComponent(meta.key)}`,
      contentType: meta.contentType,
      sizeBytes: meta.sizeBytes,
      expiresAt: meta.expiresAt,
    },
    201
  );
});

// ---------------------------------------------------------------------------
// GET /api/imports/assets (via ?key=... or /assets/:key{.+} )
// ---------------------------------------------------------------------------
async function handleGetAsset(
  c: Context<AppEnv>,
  rawKey: string | undefined
): Promise<Response> {
  const actor = c.get('actor')!;
  const key = rawKey ? decodeURIComponent(rawKey).trim() : '';

  if (!key || key.includes('..') || key.startsWith('/')) {
    return c.json(
      { error: { code: 'INVALID_ASSET_KEY', message: 'Valid asset key is required.' } },
      400
    );
  }

  const expectedPrefix = `imports/${actor.userId!}/`;
  if (actor.role !== 'admin' && !key.startsWith(expectedPrefix)) {
    return c.json(
      { error: { code: 'FORBIDDEN', message: 'You do not have access to this asset.' } },
      403
    );
  }

  const storage = createStorageAdapter(c.env);
  const obj = await storage.getObject(key);
  if (!obj) {
    return c.json(
      { error: { code: 'NOT_FOUND', message: 'Asset not found or expired.' } },
      404
    );
  }

  const body = new Uint8Array(obj.data.byteLength);
  body.set(obj.data);

  return new Response(body, {
    status: 200,
    headers: {
      'Content-Type': obj.metadata.contentType,
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'private, max-age=3600',
    },
  });
}

importRoutes.get('/assets', async (c) => {
  return handleGetAsset(c, c.req.query('key'));
});

importRoutes.get('/assets/:key{.+}', async (c) => {
  return handleGetAsset(c, c.req.param('key'));
});

// ---------------------------------------------------------------------------
// POST /api/imports/batches/:batchId/finalize
// ---------------------------------------------------------------------------
importRoutes.post('/batches/:batchId/finalize', async (c) => {
  const actor = c.get('actor')!;
  const batchId = c.req.param('batchId');

  const loaded = await loadOwnedBatch(
    c.env.DB,
    batchId,
    actor.userId!,
    actor.role === 'admin'
  );
  if ('errorStatus' in loaded) {
    return c.json(
      { error: { code: loaded.code, message: loaded.message } },
      loaded.errorStatus
    );
  }

  const parsed = await parseJsonBody(c, approveImportDraftsSchema);
  if (!parsed.ok) return parsed.response;

  const { targetBankId, newBankTitle, mergeStrategy, drafts } = parsed.data;
  const approvedDrafts = drafts.filter(
    (d) => d.approved === true && d.reviewStatus !== 'rejected'
  );
  const skippedUnapprovedCount = drafts.length - approvedDrafts.length;

  if (approvedDrafts.length === 0) {
    return c.json(
      {
        error: {
          code: 'NO_APPROVED_DRAFTS',
          message:
            'Mandatory human review requires at least one approved question draft before committing to a question bank.',
        },
      },
      400
    );
  }

  const batchFilesRes = await c.env.DB.prepare(
    `SELECT id, batch_id, filename, mime_type, size_bytes, page_count, status,
            extracted_count, approved_count, error_message, raw_asset_key, expires_at, created_at
     FROM import_files
     WHERE batch_id = ?1`
  )
    .bind(batchId)
    .all<ImportFileRow>();

  const filesById = new Map<string, ImportFileRow>();
  for (const f of batchFilesRes.results) {
    filesById.set(f.id, f);
  }

  for (const draft of approvedDrafts) {
    if (draft.sourceFileId && !filesById.has(draft.sourceFileId)) {
      return c.json(
        {
          error: {
            code: 'INVALID_SOURCE_FILE',
            message: `Source file "${draft.sourceFileId}" does not belong to batch "${batchId}".`,
          },
        },
        400
      );
    }
  }

  const effectiveTargetBankId =
    mergeStrategy === 'combined'
      ? (targetBankId ?? loaded.batch.target_bank_id ?? null)
      : null;

  let existingCombinedBank: BankRow | null = null;
  if (effectiveTargetBankId) {
    existingCombinedBank = await c.env.DB.prepare(
      'SELECT id, owner_id, title, subject FROM question_banks WHERE id = ?1'
    )
      .bind(effectiveTargetBankId)
      .first<BankRow>();

    if (!existingCombinedBank) {
      return c.json(
        { error: { code: 'NOT_FOUND', message: 'Target question bank not found.' } },
        404
      );
    }
    if (actor.role !== 'admin' && existingCombinedBank.owner_id !== actor.userId) {
      return c.json(
        {
          error: {
            code: 'FORBIDDEN',
            message: 'You do not own the target question bank.',
          },
        },
        403
      );
    }
  }

  const nowIso = new Date().toISOString();
  const statements: D1PreparedStatement[] = [];
  const createdOrUpdatedBanks: Array<{
    id: string;
    title: string;
    sourceFileId: string | null;
    importedCount: number;
    created: boolean;
  }> = [];

  const groupIdByKey = new Map<string, string>();
  const approvedCountByFileId = new Map<string, number>();
  const cropKeysToPersist = new Set<string>();

  const insertDraftsIntoBank = async (
    bankId: string,
    draftList: typeof approvedDrafts
  ) => {
    for (const draft of draftList) {
      let groupId: string | null = draft.groupId ?? null;
      if (!groupId && draft.groupTempId && draft.stimulusMd?.trim()) {
        const groupMapKey = `${bankId}:${draft.groupTempId}`;
        groupId = groupIdByKey.get(groupMapKey) ?? null;
        if (!groupId) {
          groupId = randomId('qgrp');
          groupIdByKey.set(groupMapKey, groupId);
          statements.push(
            c.env.DB.prepare(
              `INSERT INTO question_groups (id, bank_id, title, stimulus_md, media_asset_key, created_at)
               VALUES (?1, ?2, NULL, ?3, NULL, ?4)`
            ).bind(groupId, bankId, draft.stimulusMd.trim(), nowIso)
          );
        }
      }

      const questionId = randomId('qst');
      const versionId = randomId('qver');
      const contentHash = await computeContentHash({
        type: draft.type,
        stemMd: draft.stemMd,
        options: draft.options,
      });

      const sourceFileId = draft.sourceFileId ?? null;
      if (sourceFileId) {
        approvedCountByFileId.set(
          sourceFileId,
          (approvedCountByFileId.get(sourceFileId) ?? 0) + 1
        );
      }

      const cropAssetKey = draft.cropAssetKey ?? null;
      if (cropAssetKey) {
        cropKeysToPersist.add(cropAssetKey);
      }

      statements.push(
        c.env.DB.prepare(
          `INSERT INTO questions (id, bank_id, group_id, current_version_id, deleted_at, created_at, updated_at)
           VALUES (?1, ?2, ?3, ?4, NULL, ?5, ?5)`
        ).bind(questionId, bankId, groupId, versionId, nowIso)
      );

      statements.push(
        c.env.DB.prepare(
          `INSERT INTO question_versions (
             id, question_id, version_num, type, stem_md, options_json,
             answer_key_json, short_answer_rules_json, explanation_md,
             difficulty, subject, topic, tags_json, marks, negative_marks,
             source_file_id, source_page, crop_asset_key,
             extraction_mode, review_status, confidence, warnings_json,
             content_hash, created_by, created_at
           ) VALUES (
             ?1, ?2, 1, ?3, ?4, ?5,
             ?6, ?7, ?8,
             ?9, ?10, ?11, ?12, ?13, ?14,
             ?15, ?16, ?17,
             'exact', 'approved', ?18, ?19,
             ?20, ?21, ?22
           )`
        ).bind(
          versionId,
          questionId,
          draft.type,
          draft.stemMd,
          JSON.stringify(draft.options ?? []),
          draft.answerKey ? JSON.stringify(draft.answerKey) : null,
          draft.shortAnswerRules ? JSON.stringify(draft.shortAnswerRules) : null,
          draft.explanationMd ?? null,
          draft.difficulty ?? 'medium',
          draft.subject ?? null,
          draft.topic ?? null,
          JSON.stringify(draft.tags ?? []),
          draft.marks ?? 1,
          draft.negativeMarks ?? 0,
          sourceFileId,
          draft.sourcePage ?? null,
          cropAssetKey,
          draft.confidence ?? null,
          JSON.stringify(draft.warnings ?? []),
          contentHash,
          actor.userId!,
          nowIso
        )
      );
    }
  };

  if (mergeStrategy === 'combined') {
    let bankId = existingCombinedBank?.id ?? null;
    let bankTitle = existingCombinedBank?.title ?? '';
    let createdNew = false;

    if (!bankId) {
      bankId = randomId('bnk');
      bankTitle =
        newBankTitle?.trim() ||
        `Imported Bank (${nowIso.slice(0, 10)})`;
      createdNew = true;
      const firstSubject =
        approvedDrafts.find((d) => d.subject)?.subject ?? null;
      statements.push(
        c.env.DB.prepare(
          `INSERT INTO question_banks (id, owner_id, title, description, subject, is_public, created_at, updated_at)
           VALUES (?1, ?2, ?3, ?4, ?5, 0, ?6, ?6)`
        ).bind(
          bankId,
          loaded.batch.owner_id,
          bankTitle,
          `Imported from batch ${batchId} (${batchFilesRes.results.length} file(s))`,
          firstSubject,
          nowIso
        )
      );
    } else {
      statements.push(
        c.env.DB.prepare('UPDATE question_banks SET updated_at = ?1 WHERE id = ?2').bind(
          nowIso,
          bankId
        )
      );
    }

    await insertDraftsIntoBank(bankId, approvedDrafts);
    createdOrUpdatedBanks.push({
      id: bankId,
      title: bankTitle,
      sourceFileId: null,
      importedCount: approvedDrafts.length,
      created: createdNew,
    });
  } else {
    // Separate bank per source file
    const groupedByFile = new Map<string, typeof approvedDrafts>();
    for (const draft of approvedDrafts) {
      const key = draft.sourceFileId ?? '__unspecified__';
      const list = groupedByFile.get(key);
      if (list) {
        list.push(draft);
      } else {
        groupedByFile.set(key, [draft]);
      }
    }

    for (const [fileKey, fileDrafts] of groupedByFile.entries()) {
      const fileRow = fileKey === '__unspecified__' ? undefined : filesById.get(fileKey);
      const bankId = randomId('bnk');
      const bankTitle = fileRow
        ? deriveBankTitleFromFilename(fileRow.filename, newBankTitle)
        : (newBankTitle?.trim() || `Imported Bank (${nowIso.slice(0, 10)})`);
      const firstSubject =
        fileDrafts.find((d) => d.subject)?.subject ?? null;

      statements.push(
        c.env.DB.prepare(
          `INSERT INTO question_banks (id, owner_id, title, description, subject, is_public, created_at, updated_at)
           VALUES (?1, ?2, ?3, ?4, ?5, 0, ?6, ?6)`
        ).bind(
          bankId,
          loaded.batch.owner_id,
          bankTitle,
          fileRow
            ? `Imported from ${fileRow.filename} (batch ${batchId})`
            : `Imported from batch ${batchId}`,
          firstSubject,
          nowIso
        )
      );

      await insertDraftsIntoBank(bankId, fileDrafts);
      createdOrUpdatedBanks.push({
        id: bankId,
        title: bankTitle,
        sourceFileId: fileRow?.id ?? null,
        importedCount: fileDrafts.length,
        created: true,
      });
    }
  }

  for (const [fId, count] of approvedCountByFileId.entries()) {
    statements.push(
      c.env.DB.prepare(
        `UPDATE import_files
         SET approved_count = approved_count + ?1,
             status = 'approved'
         WHERE id = ?2 AND batch_id = ?3`
      ).bind(count, fId, batchId)
    );
  }

  statements.push(
    c.env.DB.prepare(
      `UPDATE import_batches
       SET approved_count = approved_count + ?1,
           merge_strategy = ?2,
           status = 'completed'
       WHERE id = ?3`
    ).bind(approvedDrafts.length, mergeStrategy, batchId)
  );

  await c.env.DB.batch(statements);

  // Promote approved crop assets from temporary staging TTL to permanent bank assets
  if (cropKeysToPersist.size > 0) {
    const storage = createStorageAdapter(c.env);
    for (const cropKey of cropKeysToPersist) {
      const obj = await storage.getObject(cropKey);
      if (obj && obj.metadata.expiresAt !== null) {
        await storage.putObject(cropKey, obj.data, {
          contentType: obj.metadata.contentType,
          expiresAt: null,
          metadata: {
            ownerId: loaded.batch.owner_id,
            batchId,
            persisted: 'true',
          },
        });
      }
    }
  }

  return c.json({
    batchId,
    mergeStrategy,
    banks: createdOrUpdatedBanks,
    importedCount: approvedDrafts.length,
    skippedUnapprovedCount,
  });
});

// ---------------------------------------------------------------------------
// POST /api/imports/purge-expired
// ---------------------------------------------------------------------------
importRoutes.post('/purge-expired', async (c) => {
  const actor = c.get('actor')!;
  const nowIso = new Date().toISOString();
  const storage = createStorageAdapter(c.env);
  const purgedBlobs = await storage.purgeExpired(nowIso);

  let filesRes: D1Result;
  let batchesRes: D1Result;

  if (actor.role === 'admin') {
    filesRes = await c.env.DB.prepare(
      `DELETE FROM import_files
       WHERE expires_at <= ?1 AND status != 'approved' AND approved_count = 0`
    )
      .bind(nowIso)
      .run();
    batchesRes = await c.env.DB.prepare(
      `DELETE FROM import_batches
       WHERE expires_at <= ?1 AND status != 'completed' AND approved_count = 0`
    )
      .bind(nowIso)
      .run();
  } else {
    filesRes = await c.env.DB.prepare(
      `DELETE FROM import_files
       WHERE expires_at <= ?1
         AND status != 'approved'
         AND approved_count = 0
         AND batch_id IN (SELECT id FROM import_batches WHERE owner_id = ?2)`
    )
      .bind(nowIso, actor.userId!)
      .run();
    batchesRes = await c.env.DB.prepare(
      `DELETE FROM import_batches
       WHERE owner_id = ?1 AND expires_at <= ?2 AND status != 'completed' AND approved_count = 0`
    )
      .bind(actor.userId!, nowIso)
      .run();
  }

  return c.json({
    ok: true,
    purgedBlobs,
    purgedFiles: filesRes.meta?.changes ?? 0,
    purgedBatches: batchesRes.meta?.changes ?? 0,
    purgedAt: nowIso,
  });
});
