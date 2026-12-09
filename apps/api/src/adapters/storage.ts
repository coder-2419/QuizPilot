import type {
  StorageAdapter,
  StorageObjectMetadata,
  StorageObjectResult,
  StoragePutOptions,
} from '@quizpilot/shared';
import type { Bindings } from '../env.js';

interface AssetBlobRow {
  key: string;
  content_type: string;
  size_bytes: number;
  data: ArrayBuffer | Uint8Array | number[];
  expires_at: string | null;
  created_at: string;
}

function toUint8Array(data: Uint8Array | ArrayBuffer | number[]): Uint8Array {
  if (data instanceof Uint8Array) {
    return data;
  }
  if (data instanceof ArrayBuffer) {
    return new Uint8Array(data);
  }
  return new Uint8Array(data);
}

export class D1StorageAdapter implements StorageAdapter {
  readonly backend = 'd1' as const;

  constructor(private readonly db: D1Database) {}

  async putObject(
    key: string,
    data: Uint8Array | ArrayBuffer,
    options: StoragePutOptions
  ): Promise<StorageObjectMetadata> {
    const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
    const createdAt = new Date().toISOString();
    const expiresAt = options.expiresAt ?? null;
    const metadataJson = options.metadata ? JSON.stringify(options.metadata) : null;

    await this.db
      .prepare(
        `INSERT INTO asset_blobs (key, content_type, size_bytes, data, metadata_json, expires_at, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
         ON CONFLICT(key) DO UPDATE SET
           content_type = excluded.content_type,
           size_bytes = excluded.size_bytes,
           data = excluded.data,
           metadata_json = excluded.metadata_json,
           expires_at = excluded.expires_at`
      )
      .bind(key, options.contentType, bytes.byteLength, bytes, metadataJson, expiresAt, createdAt)
      .run();

    return {
      key,
      contentType: options.contentType,
      sizeBytes: bytes.byteLength,
      expiresAt,
      createdAt,
    };
  }

  async getObject(key: string): Promise<StorageObjectResult | null> {
    const row = await this.db
      .prepare(
        `SELECT key, content_type, size_bytes, data, expires_at, created_at
         FROM asset_blobs
         WHERE key = ?1`
      )
      .bind(key)
      .first<AssetBlobRow>();

    if (!row) {
      return null;
    }

    if (row.expires_at && row.expires_at <= new Date().toISOString()) {
      await this.deleteObject(key);
      return null;
    }

    return {
      metadata: {
        key: row.key,
        contentType: row.content_type,
        sizeBytes: row.size_bytes,
        expiresAt: row.expires_at,
        createdAt: row.created_at,
      },
      data: toUint8Array(row.data),
    };
  }

  async deleteObject(key: string): Promise<void> {
    await this.db.prepare('DELETE FROM asset_blobs WHERE key = ?1').bind(key).run();
  }

  async purgeExpired(nowIso = new Date().toISOString()): Promise<number> {
    const res = await this.db
      .prepare('DELETE FROM asset_blobs WHERE expires_at IS NOT NULL AND expires_at <= ?1')
      .bind(nowIso)
      .run();
    return res.meta?.changes ?? 0;
  }
}

export class R2StorageAdapter implements StorageAdapter {
  readonly backend = 'r2' as const;

  constructor(private readonly bucket: R2Bucket) {}

  async putObject(
    key: string,
    data: Uint8Array | ArrayBuffer,
    options: StoragePutOptions
  ): Promise<StorageObjectMetadata> {
    const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
    const createdAt = new Date().toISOString();
    const customMetadata: Record<string, string> = {
      ...(options.metadata ?? {}),
      ...(options.expiresAt ? { expiresAt: options.expiresAt } : {}),
    };

    await this.bucket.put(key, bytes, {
      httpMetadata: { contentType: options.contentType },
      customMetadata,
    });

    return {
      key,
      contentType: options.contentType,
      sizeBytes: bytes.byteLength,
      expiresAt: options.expiresAt ?? null,
      createdAt,
    };
  }

  async getObject(key: string): Promise<StorageObjectResult | null> {
    const obj = await this.bucket.get(key);
    if (!obj) {
      return null;
    }
    const expiresAt = obj.customMetadata?.expiresAt ?? null;
    if (expiresAt && expiresAt <= new Date().toISOString()) {
      await this.deleteObject(key);
      return null;
    }
    const buf = await obj.arrayBuffer();
    return {
      metadata: {
        key: obj.key,
        contentType: obj.httpMetadata?.contentType ?? 'application/octet-stream',
        sizeBytes: obj.size,
        expiresAt,
        createdAt: obj.uploaded.toISOString(),
      },
      data: new Uint8Array(buf),
    };
  }

  async deleteObject(key: string): Promise<void> {
    await this.bucket.delete(key);
  }

  async purgeExpired(nowIso = new Date().toISOString()): Promise<number> {
    let deleted = 0;
    let cursor: string | undefined;
    do {
      const list = await this.bucket.list({ cursor });
      for (const obj of list.objects) {
        const exp = obj.customMetadata?.expiresAt;
        if (exp && exp <= nowIso) {
          await this.bucket.delete(obj.key);
          deleted++;
        }
      }
      cursor = list.truncated ? list.cursor : undefined;
    } while (cursor);
    return deleted;
  }
}

export function createStorageAdapter(env: Pick<Bindings, 'DB' | 'ASSETS_BUCKET'>): StorageAdapter {
  if (env.ASSETS_BUCKET) {
    return new R2StorageAdapter(env.ASSETS_BUCKET);
  }
  return new D1StorageAdapter(env.DB);
}
