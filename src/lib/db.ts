import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import { getConfig } from "@/lib/config";
import { SEED_LISTS, SEED_TEMPLATES } from "@/lib/seed";

export type DB = Database.Database;

const SCHEMA = `
CREATE TABLE IF NOT EXISTS templates (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, subject TEXT NOT NULL DEFAULT '',
  html TEXT NOT NULL, document_json TEXT, mode TEXT NOT NULL DEFAULT 'email', created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS lists (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, columns_json TEXT NOT NULL, rows_json TEXT NOT NULL,
  row_count INTEGER NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS blasts (
  id TEXT PRIMARY KEY, subject TEXT NOT NULL, sender_name TEXT NOT NULL, sender_email TEXT NOT NULL,
  campaign_name TEXT, source_label TEXT, compiled_html TEXT NOT NULL, compiled_text TEXT NOT NULL,
  status TEXT NOT NULL, generation INTEGER NOT NULL DEFAULT 0, error TEXT,
  created_at INTEGER NOT NULL, started_at INTEGER, finished_at INTEGER
);
CREATE TABLE IF NOT EXISTS messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT, blast_id TEXT NOT NULL REFERENCES blasts(id),
  batch_no INTEGER NOT NULL, email TEXT NOT NULL, first_name TEXT NOT NULL, last_name TEXT NOT NULL,
  company TEXT NOT NULL, status TEXT NOT NULL, provider_id TEXT, error TEXT, sent_at INTEGER,
  delivery TEXT, delivery_detail TEXT
);
CREATE INDEX IF NOT EXISTS messages_queue ON messages(blast_id, status, batch_no);
CREATE TABLE IF NOT EXISTS suppressions (
  email TEXT PRIMARY KEY, reason TEXT NOT NULL, created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS fax_documents (
  id TEXT PRIMARY KEY, filename TEXT NOT NULL, size INTEGER NOT NULL, pages INTEGER NOT NULL,
  data BLOB NOT NULL, created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS fax_blasts (
  id TEXT PRIMARY KEY, reference TEXT NOT NULL, from_name TEXT NOT NULL, caller_id TEXT NOT NULL,
  campaign_name TEXT, audience TEXT, document_id TEXT NOT NULL REFERENCES fax_documents(id),
  cover_json TEXT, pdf_pages INTEGER NOT NULL, total_pages INTEGER NOT NULL,
  status TEXT NOT NULL, generation INTEGER NOT NULL DEFAULT 0, error TEXT,
  created_at INTEGER NOT NULL, started_at INTEGER, finished_at INTEGER
);
CREATE TABLE IF NOT EXISTS fax_messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT, blast_id TEXT NOT NULL REFERENCES fax_blasts(id),
  wave_no INTEGER NOT NULL, fax_number TEXT NOT NULL, attention TEXT NOT NULL, first_name TEXT NOT NULL,
  facility TEXT NOT NULL, status TEXT NOT NULL, job_id TEXT, error TEXT
);
CREATE INDEX IF NOT EXISTS fax_messages_queue ON fax_messages(blast_id, status, wave_no);
CREATE TABLE IF NOT EXISTS fax_suppressions (
  fax_number TEXT PRIMARY KEY, reason TEXT NOT NULL, created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS scheduled_jobs (
  id TEXT PRIMARY KEY, mode TEXT NOT NULL, name TEXT NOT NULL, subject TEXT NOT NULL, payload_json TEXT NOT NULL,
  audience_json TEXT NOT NULL, rule_json TEXT NOT NULL, send_time TEXT NOT NULL, time_zone TEXT NOT NULL,
  status TEXT NOT NULL, created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS scheduled_runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT, job_id TEXT NOT NULL REFERENCES scheduled_jobs(id), run_at INTEGER NOT NULL,
  status TEXT NOT NULL, blast_id TEXT, detail TEXT, UNIQUE(job_id, run_at)
);
CREATE INDEX IF NOT EXISTS scheduled_runs_due ON scheduled_runs(status, run_at);
CREATE TABLE IF NOT EXISTS campaign_attributions (
  mode TEXT NOT NULL, blast_id TEXT NOT NULL, campaign_id TEXT NOT NULL, campaign_name TEXT NOT NULL,
  status TEXT NOT NULL, summary TEXT, detail_json TEXT, attempts INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, PRIMARY KEY (mode, blast_id)
);
CREATE INDEX IF NOT EXISTS campaign_attributions_status ON campaign_attributions(status);
CREATE TABLE IF NOT EXISTS images (
  hash TEXT PRIMARY KEY, mime TEXT NOT NULL, data BLOB NOT NULL
);
`;

export function openDatabase(file: string): DB {
  if (file !== ":memory:") fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new Database(file);
  db.pragma("journal_mode = WAL");
  db.pragma("foreign_keys = ON");
  ensureSchema(db);
  seed(db);
  return db;
}

/** Databases from before sections have no document_json column. */
function migrate(db: DB) {
  const columns = db.prepare("PRAGMA table_info(templates)").all() as Array<{ name: string }>;
  if (!columns.some((column) => column.name === "document_json")) {
    db.exec("ALTER TABLE templates ADD COLUMN document_json TEXT");
  }
  if (!columns.some((column) => column.name === "mode")) {
    db.exec("ALTER TABLE templates ADD COLUMN mode TEXT NOT NULL DEFAULT 'email'");
  }
  const messageColumns = db.prepare("PRAGMA table_info(messages)").all() as Array<{ name: string }>;
  if (!messageColumns.some((column) => column.name === "delivery")) {
    db.exec("ALTER TABLE messages ADD COLUMN delivery TEXT");
    db.exec("ALTER TABLE messages ADD COLUMN delivery_detail TEXT");
  }
  db.exec("CREATE INDEX IF NOT EXISTS messages_provider ON messages(provider_id)");
  // The Salesforce Contact or Lead each recipient came from, for campaign write-back.
  for (const table of ["messages", "fax_messages"]) {
    const cols = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
    if (!cols.some((column) => column.name === "sf_id")) db.exec(`ALTER TABLE ${table} ADD COLUMN sf_id TEXT`);
  }
}

function seed(db: DB) {
  const { count } = db.prepare("SELECT COUNT(*) AS count FROM templates").get() as { count: number };
  const firstRun = count === 0;
  const now = Date.now();
  // Built-ins stay current on existing databases. Saved templates are separate rows.
  const template = db.prepare(
    `INSERT INTO templates (id, name, mode, subject, html, document_json, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET name = excluded.name, subject = excluded.subject, html = excluded.html,
     document_json = excluded.document_json`,
  );
  SEED_TEMPLATES.forEach((t, index) => {
    const stamp = now - index;
    const body = "document" in t ? t.document.body : "";
    const content = "document" in t ? t.document : t.fax;
    template.run(t.id, t.name, t.mode, t.subject, body, JSON.stringify(content), stamp, stamp);
  });
  if (!firstRun) return;
  const list = db.prepare(
    "INSERT INTO lists (id, name, columns_json, rows_json, row_count, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
  );
  for (const l of SEED_LISTS) {
    list.run(l.id, l.name, JSON.stringify(l.columns), JSON.stringify(l.rows), l.rows.length, now, now);
  }
}

/** Bump when SCHEMA gains a table, so a handle opened by older code is brought up to date. */
const SCHEMA_VERSION = 6;

/** Creates any missing tables. Safe to run on every start, because every statement is IF NOT EXISTS. */
export function ensureSchema(db: DB) {
  db.exec(SCHEMA);
  migrate(db);
}

// Next.js can load a module more than once, so the handle lives on globalThis.
// A hot reload keeps that handle, which is why the schema version is checked too.
const globalStore = globalThis as unknown as { __blastlineDb?: DB; __blastlineDbVersion?: number };

export function getDb(): DB {
  if (!globalStore.__blastlineDb) {
    globalStore.__blastlineDb = openDatabase(getConfig().databasePath);
    globalStore.__blastlineDbVersion = SCHEMA_VERSION;
  } else if (globalStore.__blastlineDbVersion !== SCHEMA_VERSION) {
    ensureSchema(globalStore.__blastlineDb);
    globalStore.__blastlineDbVersion = SCHEMA_VERSION;
  }
  return globalStore.__blastlineDb;
}
