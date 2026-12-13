/**
 * Demo only: the parts of better-sqlite3's API that BlastLine uses, on top of
 * sql.js (SQLite compiled to WebAssembly). The backend loads sql.js first and
 * hands it over through globalThis, because better-sqlite3 opens synchronously.
 */
import type { Database as SqlJsDatabase, SqlValue } from "sql.js";

type Params = unknown[];

const holder = globalThis as unknown as { __demoSqlDb?: SqlJsDatabase; __demoOnWrite?: () => void };

/** better-sqlite3 takes { name } for @name / :name / $name; sql.js wants the prefix in the key. */
function bindable(params: Params): SqlValue[] | Record<string, SqlValue> | undefined {
  if (params.length === 0) return undefined;
  const toSql = (value: unknown): SqlValue => {
    if (value === undefined || value === null) return null;
    if (typeof value === "boolean") return value ? 1 : 0;
    if (typeof value === "bigint") return Number(value);
    if (value instanceof Uint8Array) return value;
    if (value instanceof ArrayBuffer) return new Uint8Array(value);
    return value as SqlValue;
  };
  if (params.length === 1 && params[0] && typeof params[0] === "object" && !(params[0] instanceof Uint8Array) && !Array.isArray(params[0])) {
    const named: Record<string, SqlValue> = {};
    for (const [key, value] of Object.entries(params[0] as Record<string, unknown>)) {
      const v = toSql(value);
      named[`@${key}`] = v;
      named[`:${key}`] = v;
      named[`$${key}`] = v;
    }
    return named;
  }
  const flat = params.length === 1 && Array.isArray(params[0]) ? (params[0] as unknown[]) : params;
  return flat.map(toSql);
}

/** sql.js complains about named keys the statement doesn't use, so only pass the ones it has. */
function trimNamed(sql: string, values: ReturnType<typeof bindable>) {
  if (!values || Array.isArray(values)) return values;
  const used: Record<string, SqlValue> = {};
  for (const key of Object.keys(values)) if (new RegExp(`\\${key[0]}${key.slice(1)}\\b`).test(sql)) used[key] = values[key];
  return used;
}

const isWrite = (sql: string) => !/^\s*(SELECT|PRAGMA\s+table_info|WITH\b[\s\S]*\bSELECT)/i.test(sql);

class Statement {
  private plucking = false;
  constructor(private readonly db: SqlJsDatabase, private readonly sql: string, private readonly owner: Database) {}

  pluck(on = true) {
    this.plucking = on;
    return this;
  }

  private rows(params: Params) {
    const stmt = this.db.prepare(this.sql);
    try {
      const values = trimNamed(this.sql, bindable(params));
      if (values) stmt.bind(values);
      const out: Record<string, unknown>[] = [];
      while (stmt.step()) out.push(stmt.getAsObject());
      return out;
    } finally {
      stmt.free();
    }
  }

  private shape(row: Record<string, unknown> | undefined) {
    if (!row || !this.plucking) return row;
    return Object.values(row)[0];
  }

  all(...params: Params) {
    return this.rows(params).map((row) => this.shape(row));
  }

  get(...params: Params) {
    return this.shape(this.rows(params)[0]);
  }

  run(...params: Params) {
    const stmt = this.db.prepare(this.sql);
    try {
      const values = trimNamed(this.sql, bindable(params));
      if (values) stmt.bind(values);
      while (stmt.step()) { /* run to completion */ }
    } finally {
      stmt.free();
    }
    const changes = this.db.getRowsModified();
    const id = this.db.exec("SELECT last_insert_rowid()")[0]?.values[0]?.[0] ?? 0;
    if (isWrite(this.sql)) this.owner.touched();
    return { changes, lastInsertRowid: Number(id) };
  }

  *iterate(...params: Params) {
    yield* this.all(...params);
  }
}

export default class Database {
  private readonly db: SqlJsDatabase;
  private depth = 0;

  constructor(_file?: string) {
    if (!holder.__demoSqlDb) throw new Error("The demo database isn't loaded yet.");
    this.db = holder.__demoSqlDb;
  }

  touched() {
    holder.__demoOnWrite?.();
  }

  prepare(sql: string) {
    return new Statement(this.db, sql, this);
  }

  exec(sql: string) {
    this.db.exec(sql);
    if (isWrite(sql)) this.touched();
    return this;
  }

  pragma(source: string) {
    // WAL means nothing in memory. foreign_keys and table_info still matter.
    if (/journal_mode/i.test(source)) return [];
    const result = this.db.exec(`PRAGMA ${source}`);
    if (!result[0]) return [];
    const { columns, values } = result[0];
    return values.map((row) => Object.fromEntries(columns.map((c, i) => [c, row[i]])));
  }

  /** Nested calls become savepoints, like better-sqlite3. */
  transaction<A extends unknown[], R>(fn: (...args: A) => R) {
    return (...args: A): R => {
      const name = `sp${this.depth}`;
      this.db.exec(this.depth === 0 ? "BEGIN" : `SAVEPOINT ${name}`);
      this.depth += 1;
      try {
        const result = fn(...args);
        this.depth -= 1;
        this.db.exec(this.depth === 0 ? "COMMIT" : `RELEASE ${name}`);
        this.touched();
        return result;
      } catch (error) {
        this.depth -= 1;
        this.db.exec(this.depth === 0 ? "ROLLBACK" : `ROLLBACK TO ${name}; RELEASE ${name}`);
        throw error;
      }
    };
  }

  close() { /* the demo keeps one database for the page's life */ }
}

// Lets `Database.Database` resolve as a type, like the real package.
// eslint-disable-next-line @typescript-eslint/no-namespace
export declare namespace Database {
  type Database = import("./better-sqlite3").default;
}
