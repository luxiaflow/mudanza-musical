import type { DB } from '../db.js';
import type { SpotifyApi } from '../spotify/api.js';
import type { LibrarySnapshot } from '../spotify/types.js';
import { libraryUris, transferableUris, type LibraryKind, type PlaylistUnitState, type TransferOptions } from './plan.js';

export interface PlaylistCheck {
  source_id: string;
  name: string;
  target_id: string | null;
  expected: number;
  actual: number;
  order_ok: boolean;
  missing: string[]; // URIs que faltan (multiconjunto)
  unintended_duplicates: string[]; // URIs que aparecen más veces que en el origen
  unexpected: string[]; // URIs que no están en el origen
  first_mismatch_position: number | null;
  not_transferable: number;
}
export interface LibraryCheck {
  kind: LibraryKind;
  expected: number;
  present: number;
  missing: string[];
}
export interface Verification {
  verified_at: string;
  ok: boolean;
  playlists: PlaylistCheck[];
  library: LibraryCheck[];
  pending_errors: { unit: string; detail: string }[];
}

function multiset(a: string[]) {
  const m = new Map<string, number>();
  for (const x of a) m.set(x, (m.get(x) ?? 0) + 1);
  return m;
}

/**
 * Vuelve a consultar Spotify y compara con el respaldo.
 * Un 200/201 no se considera éxito por sí solo: aquí se comprueba el estado real.
 */
export async function verifyJob(db: DB, jobId: string, snap: LibrarySnapshot, api: SpotifyApi): Promise<Verification> {
  const job = db.prepare('SELECT options_json FROM jobs WHERE id=?').get(jobId) as { options_json: string };
  const opts = JSON.parse(job.options_json) as TransferOptions;
  const units = db.prepare('SELECT * FROM job_units WHERE job_id=? ORDER BY seq').all(jobId) as any[];
  const res: Verification = { verified_at: new Date().toISOString(), ok: true, playlists: [], library: [], pending_errors: [] };

  for (const u of units) {
    if (u.status === 'error' || u.status === 'conflict') res.pending_errors.push({ unit: u.title, detail: u.detail ?? u.status });
    if (u.kind === 'playlist') {
      const sid = u.unit_key.slice('playlist:'.length);
      const pl = snap.playlists.find((p) => p.id === sid)!;
      const expected = transferableUris(pl);
      const st = JSON.parse(u.state_json) as PlaylistUnitState;
      const actual = st.targetPlaylistId ? (await api.playlistItems(st.targetPlaylistId)).items.map((e) => e.uri ?? '') : [];
      const em = multiset(expected);
      const am = multiset(actual);
      const missing: string[] = [];
      const dups: string[] = [];
      const unexpected: string[] = [];
      for (const [k, n] of em) for (let i = 0; i < n - (am.get(k) ?? 0); i++) missing.push(k);
      for (const [k, n] of am) {
        const e = em.get(k) ?? 0;
        if (e === 0) unexpected.push(k);
        else for (let i = 0; i < n - e; i++) dups.push(k);
      }
      const mm = expected.findIndex((x, i) => actual[i] !== x);
      const check: PlaylistCheck = {
        source_id: sid, name: pl.name, target_id: st.targetPlaylistId ?? null,
        expected: expected.length, actual: actual.length,
        order_ok: mm === -1 && actual.length === expected.length,
        missing, unintended_duplicates: dups, unexpected,
        first_mismatch_position: mm === -1 ? (actual.length > expected.length ? expected.length : null) : mm,
        not_transferable: (pl.items?.length ?? 0) - expected.length,
      };
      if (!check.order_ok || missing.length || dups.length || unexpected.length) res.ok = false;
      res.playlists.push(check);
    } else {
      const kind = u.unit_key.slice('library:'.length) as LibraryKind;
      const uris = kind === 'follow_playlists'
        ? snap.playlists.filter((p) => opts.followPlaylistIds.includes(p.id)).map((p) => p.uri)
        : libraryUris(snap, kind);
      const has = await api.libraryContains(uris);
      const missing = uris.filter((_, i) => !has[i]);
      if (missing.length) res.ok = false;
      res.library.push({ kind, expected: uris.length, present: uris.length - missing.length, missing });
    }
  }
  if (res.pending_errors.length) res.ok = false;
  return res;
}
