import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import { DATA_DIR, ensureDirs } from './config.js';

export type DB = DatabaseSync;

const SCHEMA = `
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);

CREATE TABLE IF NOT EXISTS accounts (
  role TEXT PRIMARY KEY CHECK (role IN ('source','target')),
  user_id TEXT NOT NULL,
  display_name TEXT,
  access_token_enc TEXT NOT NULL,
  refresh_token_enc TEXT,
  expires_at INTEGER NOT NULL,
  scopes TEXT,
  connected_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS oauth_pending (
  state TEXT PRIMARY KEY, role TEXT NOT NULL, verifier TEXT NOT NULL, created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS backups (
  id TEXT PRIMARY KEY,
  created_at TEXT NOT NULL,
  source_user_id TEXT,
  source_name TEXT,
  origin TEXT NOT NULL,          -- 'inventory' | 'import'
  json_path TEXT NOT NULL,
  csv_path TEXT,
  counts_json TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS jobs (
  id TEXT PRIMARY KEY,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  status TEXT NOT NULL,          -- planned|running|paused|interrupted|verifying|completed|completed_with_errors|failed|cancelled
  dry_run INTEGER NOT NULL,
  backup_id TEXT NOT NULL,
  source_user_id TEXT,
  target_user_id TEXT NOT NULL,
  options_json TEXT NOT NULL,
  error TEXT,
  verification_json TEXT,
  state_json TEXT NOT NULL DEFAULT '{}'
);

CREATE TABLE IF NOT EXISTS job_units (
  job_id TEXT NOT NULL,
  unit_key TEXT NOT NULL,        -- p.ej. 'playlist:<id>' | 'library:tracks'
  seq INTEGER NOT NULL,
  kind TEXT NOT NULL,            -- playlist | library
  title TEXT NOT NULL,
  total INTEGER NOT NULL,
  done INTEGER NOT NULL DEFAULT 0,
  skipped INTEGER NOT NULL DEFAULT 0,
  errors INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'pending', -- pending|running|done|error|conflict
  state_json TEXT NOT NULL DEFAULT '{}',
  detail TEXT,
  PRIMARY KEY (job_id, unit_key)
);

-- Relación playlist de origen -> playlist creada en destino. Evita recrearlas.
CREATE TABLE IF NOT EXISTS playlist_map (
  target_user_id TEXT NOT NULL,
  source_playlist_id TEXT NOT NULL,
  target_playlist_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (target_user_id, source_playlist_id)
);

CREATE TABLE IF NOT EXISTS events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  job_id TEXT, ts TEXT NOT NULL, level TEXT NOT NULL, message TEXT NOT NULL
);
`;

export function openDb(file?: string): DB {
  let target = file;
  if (!target) {
    ensureDirs();
    target = path.join(DATA_DIR, 'spotify-transfer.db');
  }
  const db = new DatabaseSync(target);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
  db.exec(SCHEMA);
  return db;
}

export function getSetting(db: DB, key: string): string | undefined {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as { value: string } | undefined;
  return row?.value;
}

export function setSetting(db: DB, key: string, value: string) {
  db.prepare('INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(key, value);
}

export function now() {
  return new Date().toISOString();
}

export function logEvent(db: DB, jobId: string | null, level: 'info' | 'warn' | 'error', message: string) {
  db.prepare('INSERT INTO events(job_id, ts, level, message) VALUES (?,?,?,?)').run(jobId, now(), level, message);
}
