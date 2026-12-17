/**
 * Cloudflare build only: stands in for `better-sqlite3` (aliased in next.config.ts when
 * JOURNAL_TARGET=cloudflare). Every call goes to the SQLite database of the Durable Object
 * that serves the request (cloudflare/worker.ts puts its storage on globalThis), so the
 * synchronous drizzle code and bootstrap.ts run unchanged.
 *
 * Covers only the better-sqlite3 surface this app and drizzle-orm/better-sqlite3 use.
 */

type Cursor = {
  toArray(): Record<string, unknown>[];
  raw(): IterableIterator<unknown[]>;
  [Symbol.iterator](): IterableIterator<Record<string, unknown>>;
  columnNames: string[];
  rowsWritten: number;
};
type Storage = {
  sql: { exec(query: string, ...bindings: unknown[]): Cursor };
  transactionSync<T>(fn: () => T): T;
};

const storage = (): Storage => {
  const value = (globalThis as { __journalStorage?: Storage }).__journalStorage;
  if (!value)
    throw new Error("Journal storage is only available inside the JournalStore Durable Object");
  return value;
};

class SqliteError extends Error {
  code: string;
  constructor(message: string, code: string) {
    super(message);
    this.name = "SqliteError";
    this.code = code;
  }
}

const wrap = (error: unknown): unknown => {
  if (!(error instanceof Error)) return error;
  const code = /SQLITE_[A-Z_]+/.exec(error.message)?.[0] ?? "SQLITE_ERROR";
  const wrapped = new SqliteError(error.message, code);
  wrapped.stack = error.stack;
  return wrapped;
};

const toParam = (value: unknown): unknown => {
  if (value === undefined) return null;
  if (typeof value === "boolean") return value ? 1 : 0;
  if (typeof value === "bigint") return Number(value);
  if (value instanceof Uint8Array)
    return value.buffer.slice(value.byteOffset, value.byteOffset + value.byteLength);
  return value;
};

const fromValue = (value: unknown): unknown =>
  value instanceof ArrayBuffer ? Buffer.from(value) : value;

const fromRow = (row: Record<string, unknown>) => {
  for (const key in row) row[key] = fromValue(row[key]);
  return row;
};

const exec = (query: string, params: unknown[]): Cursor => {
  try {
    return storage().sql.exec(query, ...params.map(toParam));
  } catch (error) {
    throw wrap(error);
  }
};

const flatten = (params: unknown[]): unknown[] =>
  params.length === 1 && Array.isArray(params[0]) ? (params[0] as unknown[]) : params;

class Statement {
  private rawMode = false;
  private pluckMode = false;
  constructor(readonly source: string) {
    if (/^\s*(savepoint|release|rollback|begin|commit)\b/i.test(source))
      throw new Error(
        `Durable Object SQLite does not allow "${source.trim()}"; use db.transaction()`,
      );
  }
  raw(on = true) {
    this.rawMode = on;
    return this;
  }
  pluck(on = true) {
    this.pluckMode = on;
    return this;
  }
  run(...params: unknown[]) {
    const cursor = exec(this.source, flatten(params));
    for (const _ of cursor.raw());
    const { changes, id } = exec(
      "SELECT changes() AS changes, last_insert_rowid() AS id",
      [],
    ).toArray()[0] as { changes: number; id: number };
    return { changes, lastInsertRowid: id };
  }
  private rows(params: unknown[]): IterableIterator<unknown> {
    const cursor = exec(this.source, flatten(params));
    const raw = this.rawMode;
    const pluck = this.pluckMode;
    return (function* () {
      if (raw || pluck) {
        for (const row of cursor.raw()) {
          const values = row.map(fromValue);
          yield pluck ? values[0] : values;
        }
      } else {
        for (const row of cursor) yield fromRow(row);
      }
    })();
  }
  all(...params: unknown[]) {
    return [...this.rows(params)];
  }
  get(...params: unknown[]) {
    for (const row of this.rows(params)) return row;
    return undefined;
  }
  iterate(...params: unknown[]) {
    return this.rows(params);
  }
}

type Transaction<A extends unknown[], R> = ((...args: A) => R) & {
  deferred: (...args: A) => R;
  immediate: (...args: A) => R;
  exclusive: (...args: A) => R;
};

let depth = 0;

class Database {
  static SqliteError = SqliteError;
  readonly open = true;
  readonly memory = false;
  readonly readonly = false;
  constructor(readonly name = "journal.db") {}
  get inTransaction() {
    return depth > 0;
  }
  prepare(source: string) {
    return new Statement(source);
  }
  exec(source: string) {
    for (const _ of exec(source, []).raw());
    return this;
  }
  pragma(source: string, options: { simple?: boolean } = {}) {
    // WAL and foreign keys are fixed by the Durable Object runtime.
    if (/^\s*(journal_mode|foreign_keys|busy_timeout|synchronous)\s*=/i.test(source)) return [];
    const rows = exec(`PRAGMA ${source}`, []).toArray().map(fromRow);
    return options.simple ? Object.values(rows[0] ?? {})[0] : rows;
  }
  transaction<A extends unknown[], R>(fn: (...args: A) => R): Transaction<A, R> {
    const run = (...args: A): R => {
      if (depth > 0) return fn(...args);
      depth++;
      try {
        return storage().transactionSync(() => fn(...args));
      } finally {
        depth--;
      }
    };
    return Object.assign(run, { deferred: run, immediate: run, exclusive: run });
  }
  close() {
    return this;
  }
}

export { SqliteError };
export default Database;
