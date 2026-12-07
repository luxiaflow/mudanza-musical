import crypto from 'node:crypto';
import { now, type DB } from '../db.js';
import type { LibrarySnapshot, PlaylistSnapshot } from '../spotify/types.js';

export interface TransferOptions {
  /** Playlists propias/colaborativas cuyo contenido se copiará. */
  playlistIds: string[];
  /** Playlists de terceros que la cuenta destino empezará a seguir. */
  followPlaylistIds: string[];
  savedTracks: boolean;
  savedAlbums: boolean;
  followedArtists: boolean;
  /** 'batch' = 40 por petición (rápido). 'exact' = 1 por petición: conserva el orden exacto de Me gusta. */
  likedOrder: 'batch' | 'exact';
  /** 'keep' respeta pública/privada del origen; 'private' crea todo como privado. */
  visibility: 'keep' | 'private';
  dryRun: boolean;
}

export const DEFAULT_OPTIONS: TransferOptions = {
  playlistIds: [], followPlaylistIds: [], savedTracks: true, savedAlbums: true, followedArtists: true,
  likedOrder: 'batch', visibility: 'keep', dryRun: true,
};

export type UnitKind = 'playlist' | 'library';
export type LibraryKind = 'tracks' | 'albums' | 'artists' | 'follow_playlists';

export interface PlaylistUnitState {
  targetPlaylistId?: string;
  createState?: 'pending' | 'created' | 'reused';
  confirmed: number; // elementos transferibles ya confirmados en destino (prefijo)
}
export interface LibraryUnitState {
  filtered?: boolean;
  pending?: string[]; // URIs que faltan en destino (tras comprobar)
  confirmed: number; // índice dentro de pending
  unsupported?: boolean;
}

export function transferableUris(p: PlaylistSnapshot): string[] {
  return (p.items ?? []).filter((e) => e.uri).map((e) => e.uri!) as string[];
}

/** URIs de biblioteca en el orden en que deben guardarse. */
export function libraryUris(snap: LibrarySnapshot, kind: LibraryKind): string[] {
  const byDateAsc = <T extends { added_at: string | null }>(arr: T[]) =>
    // Spotify las devuelve de la más reciente a la más antigua. Guardamos de la más antigua a la más
    // reciente para que la cuenta destino conserve el mismo orden visual.
    [...arr].map((x, i) => ({ x, i })).sort((a, b) => b.i - a.i).map((o) => o.x);
  switch (kind) {
    case 'tracks':
      return dedupe(byDateAsc(snap.saved_tracks).map((t) => t.uri));
    case 'albums':
      return dedupe(byDateAsc(snap.saved_albums).map((a) => a.uri));
    case 'artists':
      return dedupe(snap.followed_artists.map((a) => a.uri));
    case 'follow_playlists':
      return [];
  }
}

const dedupe = (a: string[]) => [...new Set(a)];

const LIB_TITLES: Record<LibraryKind, string> = {
  tracks: 'Canciones "Me gusta"', albums: 'Álbumes guardados', artists: 'Artistas seguidos', follow_playlists: 'Playlists de terceros (seguir)',
};

/** Crea el trabajo y sus unidades. No llama a Spotify. */
export function createJob(
  db: DB,
  p: { snap: LibrarySnapshot; backupId: string; sourceUserId: string | null; targetUserId: string; options: TransferOptions },
) {
  const { snap, options } = p;
  if (p.sourceUserId && p.sourceUserId === p.targetUserId) throw new Error('Origen y destino son la misma cuenta.');
  if (snap.source.id === p.targetUserId) {
    throw new Error('El respaldo pertenece a la misma cuenta que el destino. ¿Están invertidas las cuentas de origen y destino?');
  }
  const id = 'job_' + new Date().toISOString().replace(/[:.]/g, '-') + '_' + crypto.randomBytes(3).toString('hex');
  const ts = now();

  const units: { key: string; kind: UnitKind; title: string; total: number; state: object }[] = [];
  const byId = new Map(snap.playlists.map((pl) => [pl.id, pl]));
  for (const pid of options.playlistIds) {
    const pl = byId.get(pid);
    if (!pl) throw new Error(`La playlist ${pid} no existe en el respaldo`);
    if (!pl.items) throw new Error(`No se puede copiar "${pl.name}": su contenido no es accesible. Puedes seguirla en su lugar.`);
    units.push({ key: `playlist:${pid}`, kind: 'playlist', title: pl.name, total: transferableUris(pl).length, state: { confirmed: 0 } });
  }
  const libs: [boolean, LibraryKind, number][] = [
    [options.savedTracks, 'tracks', libraryUris(snap, 'tracks').length],
    [options.savedAlbums, 'albums', libraryUris(snap, 'albums').length],
    [options.followedArtists, 'artists', libraryUris(snap, 'artists').length],
    [options.followPlaylistIds.length > 0, 'follow_playlists', options.followPlaylistIds.length],
  ];
  for (const [on, kind, total] of libs) {
    if (on) units.push({ key: `library:${kind}`, kind: 'library', title: LIB_TITLES[kind], total, state: { confirmed: 0 } });
  }
  if (units.length === 0) throw new Error('No seleccionaste nada para transferir.');

  db.exec('BEGIN');
  try {
    db.prepare(
      'INSERT INTO jobs(id,created_at,updated_at,status,dry_run,backup_id,source_user_id,target_user_id,options_json) VALUES (?,?,?,?,?,?,?,?,?)',
    ).run(id, ts, ts, 'planned', options.dryRun ? 1 : 0, p.backupId, snap.source.id, p.targetUserId, JSON.stringify(options));
    const ins = db.prepare('INSERT INTO job_units(job_id,unit_key,seq,kind,title,total,state_json) VALUES (?,?,?,?,?,?,?)');
    units.forEach((u, i) => ins.run(id, u.key, i, u.kind, u.title, u.total, JSON.stringify(u.state)));
    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
  return id;
}
