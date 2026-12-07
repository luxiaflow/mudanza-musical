import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { DB } from './db.js';
import { snapshotCounts } from './inventory.js';
import type { LibrarySnapshot } from './spotify/types.js';

/**
 * Respaldos: solo metadatos (nombres, URIs, orden, fechas). Nunca audio.
 * JSON = respaldo completo e importable. CSV = vista legible en Excel.
 */

const csvCell = (v: unknown) => {
  const s = v === null || v === undefined ? '' : String(v);
  // Evita inyección de fórmulas al abrir en Excel
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return /[",\n\r;]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
};

export function snapshotToCsv(s: LibrarySnapshot): string {
  const rows: unknown[][] = [['tipo', 'coleccion', 'posicion', 'nombre', 'artistas', 'album', 'uri', 'fecha_guardado', 'nota']];
  for (const p of s.playlists) {
    if (!p.items) {
      rows.push(['playlist_seguida', p.name, '', p.name, p.owner_name, '', p.uri, '', 'Contenido no accesible']);
      continue;
    }
    for (const e of p.items) rows.push(['playlist', p.name, e.position + 1, e.name, e.artists, e.album, e.uri ?? '', e.added_at ?? '', e.reason ?? '']);
  }
  s.saved_tracks.forEach((t, i) => rows.push(['me_gusta', 'Me gusta', i + 1, t.name, t.artists, t.album, t.uri, t.added_at ?? '', '']));
  s.saved_albums.forEach((a, i) => rows.push(['album', 'Álbumes', i + 1, a.name, a.artists, '', a.uri, a.added_at ?? '', '']));
  s.followed_artists.forEach((a, i) => rows.push(['artista', 'Artistas', i + 1, a.name, '', '', a.uri, '', '']));
  return '﻿' + rows.map((r) => r.map(csvCell).join(',')).join('\r\n') + '\r\n';
}

const URI_RE = /^spotify:(track|episode|album|artist|playlist|show):[A-Za-z0-9]{1,64}$/;

/** Valida un respaldo antes de importarlo. Devuelve la lista de problemas (vacía = válido). */
export function validateSnapshot(x: any): string[] {
  const errs: string[] = [];
  if (!x || typeof x !== 'object') return ['El archivo no es un objeto JSON'];
  if (x.format !== 'spotify-transfer-backup') errs.push('Formato desconocido (falta format="spotify-transfer-backup")');
  if (x.version !== 1) errs.push(`Versión no soportada: ${x.version}`);
  for (const k of ['playlists', 'saved_tracks', 'saved_albums', 'followed_artists', 'issues']) if (!Array.isArray(x[k])) errs.push(`Falta la lista "${k}"`);
  if (errs.length) return errs;
  const checkUri = (u: any, where: string) => {
    if (typeof u !== 'string' || !URI_RE.test(u)) errs.push(`URI inválida en ${where}: ${String(u).slice(0, 80)}`);
  };
  x.playlists.forEach((p: any, i: number) => {
    if (typeof p.id !== 'string' || typeof p.name !== 'string') errs.push(`Playlist #${i + 1} sin id o nombre`);
    if (p.items !== null && !Array.isArray(p.items)) errs.push(`Playlist "${p.name}" con items inválidos`);
    (p.items ?? []).forEach((e: any, j: number) => e.uri !== null && checkUri(e.uri, `playlist "${p.name}" #${j + 1}`));
  });
  x.saved_tracks.forEach((t: any, i: number) => checkUri(t.uri, `Me gusta #${i + 1}`));
  x.saved_albums.forEach((a: any, i: number) => checkUri(a.uri, `álbum #${i + 1}`));
  x.followed_artists.forEach((a: any, i: number) => checkUri(a.uri, `artista #${i + 1}`));
  return errs.slice(0, 50);
}

export interface BackupRow {
  id: string;
  created_at: string;
  source_user_id: string | null;
  source_name: string | null;
  origin: string;
  json_path: string;
  csv_path: string | null;
  counts_json: string;
}

export function saveBackup(db: DB, dir: string, snap: LibrarySnapshot, origin: 'inventory' | 'import'): BackupRow {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const id = `${stamp}_${crypto.randomBytes(3).toString('hex')}`;
  const folder = path.join(dir, id);
  fs.mkdirSync(folder, { recursive: true });
  const jsonPath = path.join(folder, 'biblioteca.json');
  const csvPath = path.join(folder, 'biblioteca.csv');
  fs.writeFileSync(jsonPath, JSON.stringify(snap, null, 2));
  fs.writeFileSync(csvPath, snapshotToCsv(snap));
  const row: BackupRow = {
    id, created_at: new Date().toISOString(), source_user_id: snap.source.id, source_name: snap.source.display_name,
    origin, json_path: jsonPath, csv_path: csvPath, counts_json: JSON.stringify(snapshotCounts(snap)),
  };
  db.prepare('INSERT INTO backups(id,created_at,source_user_id,source_name,origin,json_path,csv_path,counts_json) VALUES (?,?,?,?,?,?,?,?)').run(
    row.id, row.created_at, row.source_user_id, row.source_name, row.origin, row.json_path, row.csv_path, row.counts_json,
  );
  return row;
}

export function listBackups(db: DB): BackupRow[] {
  return db.prepare('SELECT * FROM backups ORDER BY created_at DESC').all() as unknown as BackupRow[];
}

export function loadBackup(db: DB, id: string): LibrarySnapshot {
  const row = db.prepare('SELECT * FROM backups WHERE id = ?').get(id) as BackupRow | undefined;
  if (!row) throw new Error('Respaldo no encontrado');
  const snap = JSON.parse(fs.readFileSync(row.json_path, 'utf8'));
  const errs = validateSnapshot(snap);
  if (errs.length) throw new Error('Respaldo dañado: ' + errs.join('; '));
  return snap;
}

export function importBackup(db: DB, dir: string, raw: string): BackupRow {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw.replace(/^﻿/, ''));
  } catch {
    throw new Error('El archivo no es JSON válido');
  }
  const errs = validateSnapshot(parsed);
  if (errs.length) throw new Error('Respaldo inválido: ' + errs.join('; '));
  return saveBackup(db, dir, parsed as LibrarySnapshot, 'import');
}
