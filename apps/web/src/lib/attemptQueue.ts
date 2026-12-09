import type { SubmittedAnswerValue } from '@quizpilot/shared';

export interface QueuedAnswerRecord {
  id: string;
  attemptId: string;
  questionVersionId: string;
  answer: SubmittedAnswerValue | null;
  queuedAt: string;
  retryCount: number;
}

const DB_NAME = 'quizpilot_attempt_queue';
const DB_VERSION = 1;
const STORE_NAME = 'pending_answers';

// In-memory fallback for environments where IndexedDB is unavailable.
const memoryFallback = new Map<string, QueuedAnswerRecord>();
const flushLocks = new Map<string, Promise<{ flushedCount: number; remainingCount: number }>>();

function makeRecordId(attemptId: string, questionVersionId: string): string {
  return `${attemptId}::${questionVersionId}`;
}

function hasIndexedDb(): boolean {
  return typeof indexedDB !== 'undefined';
}

function openQueueDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        const store = db.createObjectStore(STORE_NAME, { keyPath: 'id' });
        store.createIndex('by_attempt', 'attemptId', { unique: false });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('Failed to open IndexedDB'));
  });
}

function idbRequest<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('IndexedDB request failed'));
  });
}

function idbTransactionDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('IndexedDB transaction failed'));
    tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted'));
  });
}

export async function enqueueAttemptAnswer(
  attemptId: string,
  questionVersionId: string,
  answer: SubmittedAnswerValue | null
): Promise<QueuedAnswerRecord> {
  const record: QueuedAnswerRecord = {
    id: makeRecordId(attemptId, questionVersionId),
    attemptId,
    questionVersionId,
    answer,
    queuedAt: new Date().toISOString(),
    retryCount: 0,
  };

  if (!hasIndexedDb()) {
    memoryFallback.set(record.id, record);
    return record;
  }

  try {
    const db = await openQueueDb();
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).put(record);
    await idbTransactionDone(tx);
    db.close();
  } catch {
    memoryFallback.set(record.id, record);
  }

  return record;
}

export async function getPendingAttemptAnswers(
  attemptId: string
): Promise<QueuedAnswerRecord[]> {
  if (!hasIndexedDb()) {
    return Array.from(memoryFallback.values()).filter(
      (r) => r.attemptId === attemptId
    );
  }

  try {
    const db = await openQueueDb();
    const tx = db.transaction(STORE_NAME, 'readonly');
    const index = tx.objectStore(STORE_NAME).index('by_attempt');
    const rows = (await idbRequest(index.getAll(attemptId))) as QueuedAnswerRecord[];
    await idbTransactionDone(tx);
    db.close();
    return rows.sort((a, b) => a.queuedAt.localeCompare(b.queuedAt));
  } catch {
    return Array.from(memoryFallback.values()).filter(
      (r) => r.attemptId === attemptId
    );
  }
}

export async function countPendingAttemptAnswers(attemptId: string): Promise<number> {
  const rows = await getPendingAttemptAnswers(attemptId);
  return rows.length;
}

export async function clearSyncedAttemptAnswers(
  attemptId: string,
  questionVersionIds: readonly string[]
): Promise<void> {
  if (questionVersionIds.length === 0) return;

  for (const qvid of questionVersionIds) {
    memoryFallback.delete(makeRecordId(attemptId, qvid));
  }

  if (!hasIndexedDb()) return;

  try {
    const db = await openQueueDb();
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    for (const qvid of questionVersionIds) {
      store.delete(makeRecordId(attemptId, qvid));
    }
    await idbTransactionDone(tx);
    db.close();
  } catch {
    // Fallback already cleared above.
  }
}

export async function clearAttemptQueue(attemptId: string): Promise<void> {
  const rows = await getPendingAttemptAnswers(attemptId);
  await clearSyncedAttemptAnswers(
    attemptId,
    rows.map((r) => r.questionVersionId)
  );
}

async function incrementRetryCounts(records: readonly QueuedAnswerRecord[]): Promise<void> {
  if (records.length === 0) return;

  if (!hasIndexedDb()) {
    for (const r of records) {
      const cur = memoryFallback.get(r.id);
      if (cur) {
        memoryFallback.set(r.id, { ...cur, retryCount: cur.retryCount + 1 });
      }
    }
    return;
  }

  try {
    const db = await openQueueDb();
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    for (const r of records) {
      store.put({ ...r, retryCount: r.retryCount + 1 });
    }
    await idbTransactionDone(tx);
    db.close();
  } catch {
    // Ignore retry counter update error.
  }
}

/**
 * Flushes all queued answers for an attempt through the provided sender function.
 * Concurrent calls for the same attemptId share the same in-flight promise.
 */
export async function flushAttemptQueue(
  attemptId: string,
  sendAnswers: (
    answers: Array<{
      questionVersionId: string;
      answer: SubmittedAnswerValue | null;
    }>
  ) => Promise<void>
): Promise<{ flushedCount: number; remainingCount: number }> {
  const existingLock = flushLocks.get(attemptId);
  if (existingLock) {
    return existingLock;
  }

  const run = (async () => {
    let flushedCount = 0;
    const pending = await getPendingAttemptAnswers(attemptId);
    if (pending.length === 0) {
      return { flushedCount: 0, remainingCount: 0 };
    }

    // Snapshot queuedAt timestamps so any concurrent edit made during the HTTP request is preserved.
    const snapshotTimestamps = new Map<string, string>();
    for (const rec of pending) {
      snapshotTimestamps.set(rec.questionVersionId, rec.queuedAt);
    }

    try {
      await sendAnswers(
        pending.map((r) => ({
          questionVersionId: r.questionVersionId,
          answer: r.answer,
        }))
      );

      // Only delete entries whose queuedAt has not changed while request was in flight
      const latest = await getPendingAttemptAnswers(attemptId);
      const safeToDelete: string[] = [];
      for (const rec of latest) {
        if (snapshotTimestamps.get(rec.questionVersionId) === rec.queuedAt) {
          safeToDelete.push(rec.questionVersionId);
        }
      }
      await clearSyncedAttemptAnswers(attemptId, safeToDelete);
      flushedCount = safeToDelete.length;
    } catch (err) {
      await incrementRetryCounts(pending);
      throw err;
    }

    const remaining = await countPendingAttemptAnswers(attemptId);
    return { flushedCount, remainingCount: remaining };
  })();

  flushLocks.set(attemptId, run);
  try {
    return await run;
  } finally {
    flushLocks.delete(attemptId);
  }
}
