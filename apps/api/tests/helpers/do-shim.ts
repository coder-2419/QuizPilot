import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import type { Bindings } from '../../src/env.js';

function normalizeSqlParam(value: unknown): SQLInputValue {
  if (value === undefined || value === null) return null;
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'bigint') {
    return value;
  }
  if (typeof value === 'boolean') {
    return value ? 1 : 0;
  }
  if (value instanceof Uint8Array) {
    return value;
  }
  if (value instanceof ArrayBuffer) {
    return new Uint8Array(value);
  }
  return String(value);
}

class ShimSqlStorageCursor<T extends Record<string, SqlStorageValue>>
  implements SqlStorageCursor<T>
{
  private index = 0;
  readonly columnNames: string[];
  readonly rowsRead: number;
  readonly rowsWritten: number;

  constructor(
    private readonly rows: T[],
    rowsRead: number,
    rowsWritten: number
  ) {
    this.rowsRead = rowsRead;
    this.rowsWritten = rowsWritten;
    this.columnNames = rows.length > 0 ? Object.keys(rows[0]!) : [];
  }

  next(): IteratorResult<T, undefined> {
    if (this.index >= this.rows.length) {
      return { value: undefined, done: true };
    }
    return { value: this.rows[this.index++]!, done: false };
  }

  [Symbol.iterator](): IterableIterator<T> {
    return this;
  }

  toArray(): T[] {
    return [...this.rows];
  }

  one(): T {
    if (this.rows.length !== 1) {
      throw new Error(`Expected exactly 1 row from SQL cursor, got ${this.rows.length}`);
    }
    return this.rows[0]!;
  }

  *raw<U extends SqlStorageValue[]>(): IterableIterator<U> {
    for (const row of this.rows) {
      yield Object.values(row) as U;
    }
  }

  close(): void {
    // In-memory materialized cursor
  }

  [Symbol.dispose](): void {
    this.close();
  }
}

export class ShimSqlStorage implements SqlStorage {
  readonly Cursor = ShimSqlStorageCursor as unknown as typeof SqlStorageCursor;
  readonly Statement = class {} as unknown as typeof SqlStorageStatement;
  readonly rawDb: DatabaseSync;

  constructor(db?: DatabaseSync) {
    this.rawDb = db ?? new DatabaseSync(':memory:');
  }

  get databaseSize(): number {
    const row = this.rawDb
      .prepare('SELECT page_count * page_size AS size FROM pragma_page_count(), pragma_page_size()')
      .get() as { size?: number } | undefined;
    return row?.size ?? 0;
  }

  exec<T extends Record<string, SqlStorageValue>>(
    query: string,
    ...bindings: unknown[]
  ): SqlStorageCursor<T> {
    const trimmed = query.trim();
    if (bindings.length === 0 && /;\s*\S/.test(trimmed)) {
      this.rawDb.exec(trimmed);
      return new ShimSqlStorageCursor<T>([], 0, 0);
    }

    const params = bindings.map(normalizeSqlParam);
    const stmt = this.rawDb.prepare(trimmed);
    const upper = trimmed.toUpperCase();
    const returnsRows =
      upper.startsWith('SELECT') ||
      upper.startsWith('PRAGMA') ||
      upper.startsWith('WITH') ||
      upper.startsWith('EXPLAIN') ||
      /\bRETURNING\b/i.test(trimmed);

    if (returnsRows) {
      const rows = stmt.all(...params) as T[];
      return new ShimSqlStorageCursor<T>(rows, rows.length, 0);
    }

    const info = stmt.run(...params);
    return new ShimSqlStorageCursor<T>([], 0, Number(info.changes));
  }
}

type WsListener = (event: { data?: unknown; code?: number; reason?: string; wasClean?: boolean }) => void;

export class MockWebSocket {
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static readonly CLOSING = 2;
  static readonly CLOSED = 3;

  readonly CONNECTING = 0;
  readonly OPEN = 1;
  readonly CLOSING = 2;
  readonly CLOSED = 3;

  readyState = 1;
  url = 'ws://localhost/ws/live';
  protocol = '';
  extensions = '';
  binaryType: 'blob' | 'arraybuffer' = 'arraybuffer';
  bufferedAmount = 0;

  private attachmentJson: string | null = null;
  private peer: MockWebSocket | null = null;
  private readonly listeners = new Map<string, Set<WsListener>>();
  private onMessageDispatcher: ((data: string | ArrayBuffer) => Promise<void>) | null = null;
  private onCloseDispatcher: ((code: number, reason: string) => Promise<void>) | null = null;
  readonly receivedMessages: string[] = [];
  private unreadCursor = 0;

  onmessage: ((ev: MessageEvent) => void) | null = null;
  onclose: ((ev: CloseEvent) => void) | null = null;
  onerror: ((ev: Event) => void) | null = null;
  onopen: ((ev: Event) => void) | null = null;

  _linkPeer(peer: MockWebSocket): void {
    this.peer = peer;
  }

  _setDispatchers(
    onMessage: (data: string | ArrayBuffer) => Promise<void>,
    onClose: (code: number, reason: string) => Promise<void>
  ): void {
    this.onMessageDispatcher = onMessage;
    this.onCloseDispatcher = onClose;
  }

  accept(): void {
    // No-op in Hibernation API tests
  }

  serializeAttachment(attachment: unknown): void {
    this.attachmentJson = attachment === undefined ? null : JSON.stringify(attachment);
  }

  deserializeAttachment(): unknown | null {
    if (this.attachmentJson === null) return null;
    return JSON.parse(this.attachmentJson) as unknown;
  }

  send(data: string | ArrayBuffer | ArrayBufferView): void {
    if (this.readyState !== 1) {
      throw new Error('Cannot send on a closed MockWebSocket');
    }
    if (!this.peer || this.peer.readyState !== 1) {
      return;
    }

    if (typeof data === 'string') {
      this.peer.deliverInbound(data);
    } else if (data instanceof ArrayBuffer) {
      this.peer.deliverInbound(data);
    } else {
      const slice = data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength);
      this.peer.deliverInbound(slice as ArrayBuffer);
    }
  }

  async sendJson(payload: unknown): Promise<void> {
    if (this.readyState !== 1) {
      throw new Error('Cannot send on a closed MockWebSocket');
    }
    const text = JSON.stringify(payload);
    if (this.peer?.onMessageDispatcher) {
      await this.peer.onMessageDispatcher(text);
    } else if (this.peer) {
      this.peer.deliverInbound(text);
    }
  }

  async closeClient(code = 1000, reason = ''): Promise<void> {
    if (this.readyState === 3) return;
    this.readyState = 3;
    if (this.peer?.onCloseDispatcher) {
      await this.peer.onCloseDispatcher(code, reason);
    }
    this.emit('close', { code, reason, wasClean: true });
  }

  close(code = 1000, reason = ''): void {
    if (this.readyState === 3) return;
    this.readyState = 3;
    this.emit('close', { code, reason, wasClean: true });
    if (this.peer && this.peer.readyState !== 3) {
      this.peer.readyState = 3;
      this.peer.emit('close', { code, reason, wasClean: true });
    }
  }

  private deliverInbound(data: string | ArrayBuffer): void {
    if (typeof data === 'string') {
      this.receivedMessages.push(data);
    }
    if (this.onMessageDispatcher) {
      void this.onMessageDispatcher(data);
    }
    this.emit('message', { data });
  }

  drainJson<T = unknown>(): T[] {
    const slice = this.receivedMessages.slice(this.unreadCursor);
    this.unreadCursor = this.receivedMessages.length;
    return slice.map((item) => JSON.parse(item) as T);
  }

  allJson<T = unknown>(): T[] {
    return this.receivedMessages.map((item) => JSON.parse(item) as T);
  }

  addEventListener(type: string, listener: WsListener): void {
    const set = this.listeners.get(type) ?? new Set<WsListener>();
    set.add(listener);
    this.listeners.set(type, set);
  }

  removeEventListener(type: string, listener: WsListener): void {
    this.listeners.get(type)?.delete(listener);
  }

  private emit(
    type: string,
    event: { data?: unknown; code?: number; reason?: string; wasClean?: boolean }
  ): void {
    if (type === 'message' && this.onmessage) {
      this.onmessage(event as MessageEvent);
    } else if (type === 'close' && this.onclose) {
      this.onclose(event as CloseEvent);
    } else if (type === 'error' && this.onerror) {
      this.onerror(event as unknown as Event);
    }
    const set = this.listeners.get(type);
    if (set) {
      for (const listener of set) {
        listener(event);
      }
    }
  }
}

export function createMockWebSocketPair(): [MockWebSocket, MockWebSocket] {
  const client = new MockWebSocket();
  const server = new MockWebSocket();
  client._linkPeer(server);
  server._linkPeer(client);
  return [client, server];
}

export function installWebSocketPairGlobal(): void {
  const g = globalThis as unknown as { WebSocketPair?: unknown };
  if (!g.WebSocketPair) {
    g.WebSocketPair = class ShimWebSocketPair {
      0: MockWebSocket;
      1: MockWebSocket;
      constructor() {
        const [client, server] = createMockWebSocketPair();
        this[0] = client;
        this[1] = server;
      }
    };
  }
}

installWebSocketPairGlobal();

export class ShimDurableObjectStorage implements DurableObjectStorage {
  readonly sql: ShimSqlStorage;
  readonly kv: SyncKvStorage;
  private readonly kvMap = new Map<string, unknown>();
  private alarmAt: number | null = null;
  private txnDepth = 0;

  constructor(db?: DatabaseSync) {
    this.sql = new ShimSqlStorage(db);
    const kvMap = this.kvMap;
    this.kv = {
      get: <T = unknown>(key: string) => kvMap.get(key) as T | undefined,
      put: <T = unknown>(key: string, value: T) => {
        kvMap.set(key, value);
      },
      delete: (key: string) => kvMap.delete(key),
      list: <T = unknown>() => new Map(kvMap) as Map<string, T>,
    } as unknown as SyncKvStorage;
  }

  transactionSync<T>(closure: () => T): T {
    if (this.txnDepth > 0) {
      return closure();
    }
    this.txnDepth += 1;
    this.sql.rawDb.exec('BEGIN IMMEDIATE;');
    try {
      const result = closure();
      this.sql.rawDb.exec('COMMIT;');
      return result;
    } catch (err) {
      this.sql.rawDb.exec('ROLLBACK;');
      throw err;
    } finally {
      this.txnDepth -= 1;
    }
  }

  async get<T = unknown>(keyOrKeys: string | string[]): Promise<T | Map<string, T> | undefined> {
    if (Array.isArray(keyOrKeys)) {
      const out = new Map<string, T>();
      for (const k of keyOrKeys) {
        if (this.kvMap.has(k)) out.set(k, this.kvMap.get(k) as T);
      }
      return out;
    }
    return this.kvMap.get(keyOrKeys) as T | undefined;
  }

  async list<T = unknown>(): Promise<Map<string, T>> {
    return new Map(this.kvMap) as Map<string, T>;
  }

  async put<T>(keyOrEntries: string | Record<string, T>, value?: T): Promise<void> {
    if (typeof keyOrEntries === 'string') {
      this.kvMap.set(keyOrEntries, value);
      return;
    }
    for (const [k, v] of Object.entries(keyOrEntries)) {
      this.kvMap.set(k, v);
    }
  }

  delete(key: string, options?: DurableObjectPutOptions): Promise<boolean>;
  delete(keys: string[], options?: DurableObjectPutOptions): Promise<number>;
  async delete(keyOrKeys: string | string[]): Promise<boolean | number> {
    if (Array.isArray(keyOrKeys)) {
      let count = 0;
      for (const k of keyOrKeys) {
        if (this.kvMap.delete(k)) count += 1;
      }
      return count;
    }
    return this.kvMap.delete(keyOrKeys);
  }

  async deleteAll(): Promise<void> {
    this.kvMap.clear();
  }

  async transaction<T>(closure: (txn: DurableObjectTransaction) => Promise<T>): Promise<T> {
    const self = this;
    const txn = {
      get: self.get.bind(self),
      list: self.list.bind(self),
      put: self.put.bind(self),
      delete: self.delete.bind(self),
      rollback: () => {
        throw new Error('Transaction rolled back');
      },
      getAlarm: self.getAlarm.bind(self),
      setAlarm: self.setAlarm.bind(self),
      deleteAlarm: self.deleteAlarm.bind(self),
    } as unknown as DurableObjectTransaction;
    return closure(txn);
  }

  async getAlarm(): Promise<number | null> {
    return this.alarmAt;
  }

  async setAlarm(scheduledTime: number | Date): Promise<void> {
    this.alarmAt = scheduledTime instanceof Date ? scheduledTime.getTime() : scheduledTime;
  }

  async deleteAlarm(): Promise<void> {
    this.alarmAt = null;
  }

  async sync(): Promise<void> {}
  async getCurrentBookmark(): Promise<string> {
    return 'bm_0';
  }
  async getBookmarkForTime(): Promise<string> {
    return 'bm_0';
  }
  async onNextSessionRestoreBookmark(bookmark: string): Promise<string> {
    return bookmark;
  }
}

export class ShimDurableObjectState implements DurableObjectState {
  readonly id: DurableObjectId;
  readonly storage: ShimDurableObjectStorage;
  readonly exports = {} as Cloudflare.Exports;
  readonly props = undefined;
  readonly facets = {} as DurableObjectFacets;

  private readonly acceptedSockets: Array<{ ws: MockWebSocket; tags: string[] }> = [];
  private autoResponse: WebSocketRequestResponsePair | null = null;
  private eventTimeoutMs: number | null = null;
  private concurrencyQueue: Promise<unknown> = Promise.resolve();
  private target: DurableObject | null = null;

  constructor(name = 'test-room') {
    this.id = {
      name,
      toString: () => `do_${name}`,
      equals: (other: DurableObjectId) => other.toString() === `do_${name}`,
    };
    this.storage = new ShimDurableObjectStorage();
  }

  bindTarget(target: DurableObject): void {
    this.target = target;
  }

  simulateHibernate<T extends DurableObject>(factory: () => T): T {
    const fresh = factory();
    this.target = fresh;
    return fresh;
  }

  waitUntil(_promise: Promise<unknown>): void {
    // Track background work if needed
  }

  blockConcurrencyWhile<T>(callback: () => Promise<T>): Promise<T> {
    const next = this.concurrencyQueue.then(callback, callback);
    this.concurrencyQueue = next.then(
      () => undefined,
      () => undefined
    );
    return next;
  }

  acceptWebSocket(ws: WebSocket, tags: string[] = []): void {
    const mockWs = ws as unknown as MockWebSocket;
    mockWs._setDispatchers(
      async (data) => {
        if (this.target?.webSocketMessage) {
          await this.target.webSocketMessage(ws, data);
        }
      },
      async (code, reason) => {
        if (this.target?.webSocketClose) {
          await this.target.webSocketClose(ws, code, reason, true);
        }
      }
    );
    this.acceptedSockets.push({ ws: mockWs, tags: [...tags] });
  }

  getWebSockets(tag?: string): WebSocket[] {
    return this.acceptedSockets
      .filter(
        (entry) =>
          entry.ws.readyState === MockWebSocket.OPEN &&
          (!tag || entry.tags.includes(tag))
      )
      .map((entry) => entry.ws as unknown as WebSocket);
  }

  getTags(ws: WebSocket): string[] {
    const entry = this.acceptedSockets.find((e) => (e.ws as unknown as WebSocket) === ws);
    return entry ? [...entry.tags] : [];
  }

  setWebSocketAutoResponse(maybeReqResp?: WebSocketRequestResponsePair): void {
    this.autoResponse = maybeReqResp ?? null;
  }

  getWebSocketAutoResponse(): WebSocketRequestResponsePair | null {
    return this.autoResponse;
  }

  getWebSocketAutoResponseTimestamp(): Date | null {
    return null;
  }

  setHibernatableWebSocketEventTimeout(timeoutMs?: number): void {
    this.eventTimeoutMs = timeoutMs ?? null;
  }

  getHibernatableWebSocketEventTimeout(): number | null {
    return this.eventTimeoutMs;
  }

  abort(reason?: string): void {
    throw new Error(reason ?? 'Durable Object aborted');
  }
}

export interface TestDurableObjectNamespace extends DurableObjectNamespace {
  getRoomState(name: string): ShimDurableObjectState | undefined;
  getRoomInstance(name: string): DurableObject | undefined;
  hibernateRoom(name: string): DurableObject;
}

export function createTestDurableObjectNamespace<T extends DurableObject>(
  factory: (state: DurableObjectState, env: Bindings) => T,
  getEnv: () => Bindings
): TestDurableObjectNamespace {
  const rooms = new Map<string, { state: ShimDurableObjectState; instance: T }>();

  function getOrCreate(idStr: string, name?: string) {
    let entry = rooms.get(idStr);
    if (!entry) {
      const state = new ShimDurableObjectState(name ?? idStr);
      const instance = factory(state, getEnv());
      state.bindTarget(instance);
      entry = { state, instance };
      rooms.set(idStr, entry);
    }
    return entry;
  }

  const ns: TestDurableObjectNamespace = {
    newUniqueId: () => {
      const uid = crypto.randomUUID();
      return {
        toString: () => uid,
        equals: (other: DurableObjectId) => other.toString() === uid,
      };
    },
    idFromName: (name: string) => {
      const key = `name:${name}`;
      return {
        name,
        toString: () => key,
        equals: (other: DurableObjectId) => other.toString() === key,
      };
    },
    idFromString: (id: string) => ({
      toString: () => id,
      equals: (other: DurableObjectId) => other.toString() === id,
    }),
    get: (id: DurableObjectId) => {
      const entry = getOrCreate(id.toString(), id.name);
      return {
        id,
        name: id.name,
        fetch: (input: RequestInfo | URL, init?: RequestInit) => {
          const req =
            input instanceof Request
              ? input
              : new Request(typeof input === 'string' ? input : input.toString(), init);
          return entry.instance.fetch(req);
        },
        connect: () => {
          throw new Error('connect() not implemented in test shim');
        },
      } as unknown as DurableObjectStub;
    },
    getByName: (name: string) => {
      const id = ns.idFromName(name);
      return ns.get(id);
    },
    jurisdiction: () => ns,
    getRoomState: (name: string) => rooms.get(`name:${name}`)?.state,
    getRoomInstance: (name: string) => rooms.get(`name:${name}`)?.instance,
    hibernateRoom: (name: string) => {
      const key = `name:${name}`;
      const existing = rooms.get(key);
      if (!existing) {
        throw new Error(`Room ${name} does not exist yet`);
      }
      const fresh = existing.state.simulateHibernate(() =>
        factory(existing.state, getEnv())
      );
      existing.instance = fresh;
      return fresh;
    },
  };

  return ns;
}
