import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Bindings } from '../src/env.js';
import { createApp } from '../src/index.js';
import { clearRateLimitBuckets } from '../src/middleware/rateLimit.js';
import { SqliteD1Database } from './helpers/d1-shim.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const MIGRATION_SQL = readFileSync(
  resolve(__dirname, '../migrations/0001_init.sql'),
  'utf-8'
);

const VALID_PNG_BYTES = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
  0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
  0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
  0x08, 0x06, 0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4, 0x89,
]);

function createTestEnv(db: D1Database): Bindings {
  return {
    DB: db,
    LIVE_QUIZ_ROOM: {} as DurableObjectNamespace,
    ENVIRONMENT: 'local',
    APP_ORIGIN: 'http://localhost:5173',
    SESSION_SECRET: 'test-session-secret-with-32-chars-minimum',
  };
}

function extractCookie(res: Response, name: string): string {
  const setCookies = res.headers.getSetCookie?.() ?? [];
  const fallback = res.headers.get('set-cookie');
  const candidates =
    setCookies.length > 0 ? setCookies : fallback ? [fallback] : [];
  for (const cookie of candidates) {
    const prefix = `${name}=`;
    if (cookie.startsWith(prefix)) {
      const end = cookie.indexOf(';');
      return end === -1 ? cookie.slice(prefix.length) : cookie.slice(prefix.length, end);
    }
  }
  throw new Error(`Missing cookie ${name}`);
}

async function loginAs(
  app: ReturnType<typeof createApp>,
  env: Bindings,
  email: string,
  role: 'creator' | 'participant' | 'admin'
): Promise<string> {
  const res = await app.request(
    'http://localhost/api/auth/local-dev',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, name: email.split('@')[0], role }),
    },
    env
  );
  expect(res.status).toBe(200);
  return extractCookie(res, 'qp_session');
}

describe('Milestone 3: Universal Import API (/api/imports)', () => {
  let db: SqliteD1Database;
  let env: Bindings;
  let app: ReturnType<typeof createApp>;
  let creatorCookie: string;
  let otherCreatorCookie: string;

  beforeEach(async () => {
    clearRateLimitBuckets();
    db = new SqliteD1Database();
    await db.exec(MIGRATION_SQL);
    env = createTestEnv(db);
    app = createApp();
    creatorCookie = await loginAs(app, env, 'creator@quizpilot.local', 'creator');
    otherCreatorCookie = await loginAs(app, env, 'other@quizpilot.local', 'creator');
  });

  it('enforces creator/admin RBAC on import endpoints', async () => {
    const unauth = await app.request('http://localhost/api/imports/batches', {}, env);
    expect(unauth.status).toBe(401);

    const participantCookie = await loginAs(app, env, 'student@quizpilot.local', 'participant');
    const forbidden = await app.request(
      'http://localhost/api/imports/batches',
      { headers: { Cookie: `qp_session=${participantCookie}` } },
      env
    );
    expect(forbidden.status).toBe(403);
  });

  it('creates multi-file batches with 7-day TTL and isolates per-file failures (including legacy .doc)', async () => {
    const pdfHeaderB64 = Buffer.from('%PDF-1.7\n').toString('base64');
    const ole2HeaderB64 = Buffer.from([
      0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1,
    ]).toString('base64');

    const res = await app.request(
      'http://localhost/api/imports/batches',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Cookie: `qp_session=${creatorCookie}`,
        },
        body: JSON.stringify({
          mergeStrategy: 'combined',
          files: [
            {
              filename: 'Midterm_2025.pdf',
              mimeType: 'application/pdf',
              sizeBytes: 120_000,
              pageCount: 4,
              headerBase64: pdfHeaderB64,
            },
            {
              filename: 'Old_Exam.doc',
              mimeType: 'application/msword',
              sizeBytes: 40_000,
              headerBase64: ole2HeaderB64,
            },
            {
              filename: 'TooBig.pdf',
              mimeType: 'application/pdf',
              sizeBytes: 60 * 1024 * 1024,
            },
          ],
        }),
      },
      env
    );

    expect(res.status).toBe(201);
    const data = (await res.json()) as {
      batch: { id: string; status: string; totalFiles: number; expiresAt: string; createdAt: string };
      files: Array<{ id: string; filename: string; status: string; errorMessage: string | null }>;
    };

    expect(data.batch.totalFiles).toBe(3);
    expect(data.batch.status).toBe('uploading');

    const ttlMs = Date.parse(data.batch.expiresAt) - Date.parse(data.batch.createdAt);
    expect(ttlMs).toBeGreaterThan(6.9 * 86400 * 1000);
    expect(ttlMs).toBeLessThan(7.1 * 86400 * 1000);

    expect(data.files[0]!.status).toBe('queued');
    expect(data.files[0]!.errorMessage).toBeNull();
    expect(data.files[1]!.status).toBe('failed');
    expect(data.files[1]!.errorMessage).toContain('.docx');
    expect(data.files[2]!.status).toBe('failed');
    expect(data.files[2]!.errorMessage).toContain('50 MB');
  });

  it('stores cropped PNG diagrams via StorageAdapter, enforces nosniff & ownership, and rejects spoofed bytes', async () => {
    const batchRes = await app.request(
      'http://localhost/api/imports/batches',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Cookie: `qp_session=${creatorCookie}`,
        },
        body: JSON.stringify({
          files: [{ filename: 'physics.pdf', mimeType: 'application/pdf', sizeBytes: 5000 }],
        }),
      },
      env
    );
    const { batch, files } = (await batchRes.json()) as {
      batch: { id: string };
      files: Array<{ id: string }>;
    };
    const fileId = files[0]!.id;

    // Reject spoofed image upload
    const badCrop = await app.request(
      `http://localhost/api/imports/batches/${batch.id}/files/${fileId}/crop`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Cookie: `qp_session=${creatorCookie}`,
        },
        body: JSON.stringify({
          imageBase64: Buffer.from('not-a-real-png').toString('base64'),
          contentType: 'image/png',
          filename: 'fake.png',
        }),
      },
      env
    );
    expect(badCrop.status).toBe(400);

    // Upload valid PNG crop via multipart/form-data
    const formData = new FormData();
    formData.append(
      'file',
      new Blob([VALID_PNG_BYTES], { type: 'image/png' }),
      'diagram.png'
    );

    const cropRes = await app.request(
      `http://localhost/api/imports/batches/${batch.id}/files/${fileId}/crop`,
      {
        method: 'POST',
        headers: { Cookie: `qp_session=${creatorCookie}` },
        body: formData,
      },
      env
    );
    expect(cropRes.status).toBe(201);
    const cropBody = (await cropRes.json()) as {
      assetKey: string;
      url: string;
      contentType: string;
    };
    expect(cropBody.contentType).toBe('image/png');
    expect(cropBody.assetKey).toContain(batch.id);

    // Retrieve via ?key=
    const assetByQuery = await app.request(
      `http://localhost${cropBody.url}`,
      { headers: { Cookie: `qp_session=${creatorCookie}` } },
      env
    );
    expect(assetByQuery.status).toBe(200);
    expect(assetByQuery.headers.get('Content-Type')).toBe('image/png');
    expect(assetByQuery.headers.get('X-Content-Type-Options')).toBe('nosniff');
    const fetchedBytes = new Uint8Array(await assetByQuery.arrayBuffer());
    expect(Array.from(fetchedBytes)).toEqual(Array.from(VALID_PNG_BYTES));

    // Retrieve via wildcard path /assets/:key
    const assetByPath = await app.request(
      `http://localhost/api/imports/assets/${cropBody.assetKey}`,
      { headers: { Cookie: `qp_session=${creatorCookie}` } },
      env
    );
    expect(assetByPath.status).toBe(200);

    // Cross-creator access is forbidden
    const forbiddenAsset = await app.request(
      `http://localhost${cropBody.url}`,
      { headers: { Cookie: `qp_session=${otherCreatorCookie}` } },
      env
    );
    expect(forbiddenAsset.status).toBe(403);
  });

  it('commits ONLY approved drafts with exact provenance in Combined and Separate modes, and purges expired unapproved rows', async () => {
    const batchRes = await app.request(
      'http://localhost/api/imports/batches',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Cookie: `qp_session=${creatorCookie}`,
        },
        body: JSON.stringify({
          mergeStrategy: 'combined',
          files: [
            { filename: 'Algebra_Set.pdf', mimeType: 'application/pdf', sizeBytes: 12_000 },
            { filename: 'Geometry_Set.docx', mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', sizeBytes: 18_000 },
          ],
        }),
      },
      env
    );
    const { batch, files } = (await batchRes.json()) as {
      batch: { id: string };
      files: Array<{ id: string }>;
    };

    // Upload a crop for file 0
    const cropRes = await app.request(
      `http://localhost/api/imports/batches/${batch.id}/files/${files[0]!.id}/crop`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Cookie: `qp_session=${creatorCookie}`,
        },
        body: JSON.stringify({
          imageBase64: Buffer.from(VALID_PNG_BYTES).toString('base64'),
          contentType: 'image/png',
          filename: 'graph.png',
        }),
      },
      env
    );
    const { assetKey } = (await cropRes.json()) as { assetKey: string };

    // Reject finalize if 0 drafts are approved (Mandatory Human Review gate)
    const zeroApproved = await app.request(
      `http://localhost/api/imports/batches/${batch.id}/finalize`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Cookie: `qp_session=${creatorCookie}`,
        },
        body: JSON.stringify({
          mergeStrategy: 'combined',
          drafts: [
            {
              tempId: 'd1',
              sourceFileId: files[0]!.id,
              type: 'short_answer',
              stemMd: 'Unapproved question',
              options: [],
              approved: false,
            },
          ],
        }),
      },
      env
    );
    expect(zeroApproved.status).toBe(400);

    // Finalize in separate mode with 2 approved + 1 unapproved draft
    const finalizeRes = await app.request(
      `http://localhost/api/imports/batches/${batch.id}/finalize`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Cookie: `qp_session=${creatorCookie}`,
        },
        body: JSON.stringify({
          mergeStrategy: 'separate',
          drafts: [
            {
              tempId: 'd1',
              sourceFileId: files[0]!.id,
              sourcePage: 2,
              groupTempId: 'grp_1',
              stimulusMd: 'Consider $f(x) = x^2$.',
              cropAssetKey: assetKey,
              type: 'single_mcq',
              stemMd: 'What is $f(3)$?',
              options: [
                { id: 'a', textMd: '6' },
                { id: 'b', textMd: '9' },
              ],
              answerKey: { type: 'single_mcq', correctOptionId: 'b' },
              extractionMode: 'exact',
              confidence: 0.94,
              warnings: [],
              approved: true,
            },
            {
              tempId: 'd2',
              sourceFileId: files[1]!.id,
              sourcePage: 1,
              type: 'numeric',
              stemMd: 'Sum of angles in a triangle in degrees?',
              options: [],
              answerKey: { type: 'numeric', targetValue: 180, tolerance: 0 },
              extractionMode: 'exact',
              confidence: 0.91,
              warnings: [],
              approved: true,
            },
            {
              tempId: 'd3',
              sourceFileId: files[1]!.id,
              sourcePage: 1,
              type: 'short_answer',
              stemMd: 'Rejected draft should never enter bank',
              options: [],
              approved: false,
            },
          ],
        }),
      },
      env
    );

    expect(finalizeRes.status).toBe(200);
    const finalized = (await finalizeRes.json()) as {
      mergeStrategy: string;
      banks: Array<{ id: string; title: string; importedCount: number }>;
      importedCount: number;
      skippedUnapprovedCount: number;
    };
    expect(finalized.mergeStrategy).toBe('separate');
    expect(finalized.banks).toHaveLength(2);
    expect(finalized.importedCount).toBe(2);
    expect(finalized.skippedUnapprovedCount).toBe(1);

    const qvRows = await db
      .prepare(
        `SELECT stem_md, source_file_id, source_page, crop_asset_key, extraction_mode, review_status, content_hash
         FROM question_versions`
      )
      .all<{
        stem_md: string;
        source_file_id: string;
        source_page: number | null;
        crop_asset_key: string | null;
        extraction_mode: string;
        review_status: string;
        content_hash: string;
      }>();

    expect(qvRows.results).toHaveLength(2);
    expect(qvRows.results.every((r) => r.extraction_mode === 'exact')).toBe(true);
    expect(qvRows.results.every((r) => r.review_status === 'approved')).toBe(true);
    expect(qvRows.results[0]!.crop_asset_key).toBe(assetKey);
    expect(qvRows.results[0]!.source_page).toBe(2);
    expect(qvRows.results[0]!.content_hash).toMatch(/^[a-f0-9]{64}$/);

    // Verify finalized crop blob has expires_at = NULL (protected from TTL purge)
    const blobRow = await db
      .prepare('SELECT expires_at FROM asset_blobs WHERE key = ?1')
      .bind(assetKey)
      .first<{ expires_at: string | null }>();
    expect(blobRow?.expires_at).toBeNull();

    // Seed an expired unapproved batch, file, and temporary blob
    await db
      .prepare(
        `INSERT INTO import_batches (id, owner_id, merge_strategy, status, total_files, extracted_count, approved_count, created_at, expires_at)
         SELECT 'impb_old', owner_id, 'combined', 'ready_for_review', 1, 1, 0, '2020-01-01T00:00:00.000Z', '2020-01-08T00:00:00.000Z'
         FROM import_batches WHERE id = ?1`
      )
      .bind(batch.id)
      .run();
    await db
      .prepare(
        `INSERT INTO import_files (id, batch_id, filename, mime_type, size_bytes, status, extracted_count, approved_count, expires_at, created_at)
         VALUES ('impf_old', 'impb_old', 'stale.pdf', 'application/pdf', 1000, 'ready_for_review', 1, 0, '2020-01-08T00:00:00.000Z', '2020-01-01T00:00:00.000Z')`
      )
      .run();
    await db
      .prepare(
        `INSERT INTO asset_blobs (key, content_type, size_bytes, data, expires_at, created_at)
         VALUES ('imports/expired/stale.png', 'image/png', 4, ?1, '2020-01-08T00:00:00.000Z', '2020-01-01T00:00:00.000Z')`
      )
      .bind(new Uint8Array([1, 2, 3, 4]))
      .run();

    const purgeRes = await app.request(
      'http://localhost/api/imports/purge-expired',
      {
        method: 'POST',
        headers: { Cookie: `qp_session=${creatorCookie}` },
      },
      env
    );
    expect(purgeRes.status).toBe(200);
    const purged = (await purgeRes.json()) as {
      purgedBlobs: number;
      purgedFiles: number;
      purgedBatches: number;
    };
    expect(purged.purgedBlobs).toBe(1);
    expect(purged.purgedFiles).toBe(1);
    expect(purged.purgedBatches).toBe(1);

    // Approved crop asset still exists after purge!
    const stillThere = await app.request(
      `http://localhost/api/imports/assets/${assetKey}`,
      { headers: { Cookie: `qp_session=${creatorCookie}` } },
      env
    );
    expect(stillThere.status).toBe(200);
  });

  it('supports combined merge strategy into an existing owned question bank', async () => {
    const now = new Date().toISOString();
    const userRow = await db
      .prepare(`SELECT id FROM users WHERE email = 'creator@quizpilot.local'`)
      .first<{ id: string }>();

    await db
      .prepare(
        `INSERT INTO question_banks (id, owner_id, title, subject, is_public, created_at, updated_at)
         VALUES ('bnk_existing', ?1, 'Existing Bio Bank', 'Biology', 0, ?2, ?2)`
      )
      .bind(userRow!.id, now)
      .run();

    const batchRes = await app.request(
      'http://localhost/api/imports/batches',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Cookie: `qp_session=${creatorCookie}`,
        },
        body: JSON.stringify({
          targetBankId: 'bnk_existing',
          mergeStrategy: 'combined',
          files: [{ filename: 'bio1.pdf', mimeType: 'application/pdf', sizeBytes: 2048 }],
        }),
      },
      env
    );
    const { batch, files } = (await batchRes.json()) as {
      batch: { id: string };
      files: Array<{ id: string }>;
    };

    const finRes = await app.request(
      `http://localhost/api/imports/batches/${batch.id}/finalize`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Cookie: `qp_session=${creatorCookie}`,
        },
        body: JSON.stringify({
          targetBankId: 'bnk_existing',
          mergeStrategy: 'combined',
          drafts: [
            {
              tempId: 'd1',
              sourceFileId: files[0]!.id,
              sourcePage: 1,
              type: 'true_false',
              stemMd: 'Mitochondria produce ATP.',
              options: [],
              answerKey: { type: 'true_false', correctBoolean: true },
              extractionMode: 'exact',
              approved: true,
            },
          ],
        }),
      },
      env
    );
    expect(finRes.status).toBe(200);
    const body = (await finRes.json()) as {
      banks: Array<{ id: string; created: boolean; importedCount: number }>;
    };
    expect(body.banks[0]!.id).toBe('bnk_existing');
    expect(body.banks[0]!.created).toBe(false);
    expect(body.banks[0]!.importedCount).toBe(1);
  });
});
