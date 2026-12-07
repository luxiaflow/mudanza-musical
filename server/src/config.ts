import fs from 'node:fs';
import path from 'node:path';

/** Lee .env (opcional) sin dependencias externas. Solo claves simples KEY=VALUE. */
function loadDotEnv(file: string) {
  if (!fs.existsSync(file)) return;
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2];
  }
}
loadDotEnv(path.resolve('.env'));

export const HOST = '127.0.0.1'; // Solo loopback: nunca 0.0.0.0
export const PORT = Number(process.env.PORT ?? 8888);
export const DATA_DIR = path.resolve(process.env.DATA_DIR ?? './data');
export const BACKUP_DIR = path.join(DATA_DIR, 'backups');
export const REPORT_DIR = path.join(DATA_DIR, 'reports');
export const REDIRECT_URI = `http://${HOST}:${PORT}/callback`;

export const SPOTIFY_ACCOUNTS = 'https://accounts.spotify.com';
export const SPOTIFY_API = 'https://api.spotify.com/v1';

/**
 * Scopes verificados en la documentación oficial (dic-2026):
 * - user-read-private: GET /me
 * - playlist-read-private / playlist-read-collaborative: GET /me/playlists, GET /playlists/{id}/items
 * - playlist-modify-public / playlist-modify-private: POST /me/playlists, POST /playlists/{id}/items
 * - user-library-read / user-library-modify: GET /me/tracks, /me/albums, PUT /me/library, contains
 * - user-follow-read / user-follow-modify: GET /me/following y seguir vía PUT /me/library
 */
export const SCOPES = [
  'user-read-private',
  'playlist-read-private',
  'playlist-read-collaborative',
  'playlist-modify-public',
  'playlist-modify-private',
  'user-library-read',
  'user-library-modify',
  'user-follow-read',
  'user-follow-modify',
];

/** Límites oficiales por petición (documentación verificada). */
export const LIMITS = {
  pageSize: 50, // GET /me/tracks, /me/albums, /me/playlists, /playlists/{id}/items, /me/following
  playlistAddMax: 100, // POST /playlists/{id}/items
  libraryMax: 40, // PUT /me/library y GET /me/library/contains
};

export function ensureDirs() {
  for (const d of [DATA_DIR, BACKUP_DIR, REPORT_DIR]) fs.mkdirSync(d, { recursive: true });
}
