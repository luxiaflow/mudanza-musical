import { ApiError } from './spotify/http.js';
import type { SpotifyApi } from './spotify/api.js';
import type { InventoryIssue, LibrarySnapshot, PlaylistSnapshot } from './spotify/types.js';

export type ProgressFn = (msg: string) => void;

/** Extrae la biblioteca completa de una cuenta con paginación completa. Solo lectura. */
export async function takeInventory(api: SpotifyApi, onProgress: ProgressFn = () => {}): Promise<LibrarySnapshot> {
  const issues: InventoryIssue[] = [];
  const me = await api.me();
  onProgress(`Cuenta: ${me.display_name ?? me.id}`);

  onProgress('Leyendo playlists…');
  const pls = await api.myPlaylists();
  if (!pls.complete) issues.push({ scope: 'playlist', reason: pls.problem ?? 'Lista de playlists incompleta' });

  const playlists: PlaylistSnapshot[] = [];
  let i = 0;
  for (const p of pls.items) {
    i++;
    if (!p) continue;
    const ownerId = p.owner?.id ?? '';
    const relation = ownerId === me.id ? 'owned' : p.collaborative ? 'collaborative' : 'followed';
    const snap: PlaylistSnapshot = {
      id: p.id, uri: p.uri, name: p.name ?? '', description: p.description ?? '',
      public: p.public ?? null, collaborative: !!p.collaborative,
      owner_id: ownerId, owner_name: p.owner?.display_name ?? ownerId, relation,
      snapshot_id: p.snapshot_id ?? '', total_reported: p.items?.total ?? p.tracks?.total ?? 0,
      items: null, items_complete: false,
    };
    if (relation === 'followed') {
      issues.push({
        scope: 'playlist', id: p.id, name: snap.name,
        reason: 'Playlist de otra persona: Spotify no permite leer su contenido. Se podrá seguir desde la cuenta destino, no copiar.',
      });
    } else {
      onProgress(`Playlist ${i}/${pls.items.length}: ${snap.name}`);
      try {
        const page = await api.playlistItems(p.id);
        snap.items = page.items;
        snap.items_complete = page.complete;
        if (!page.complete) issues.push({ scope: 'playlist', id: p.id, name: snap.name, reason: page.problem ?? 'Contenido incompleto' });
        for (const e of page.items) {
          if (!e.uri) issues.push({ scope: 'item', id: p.id, name: `${snap.name} #${e.position + 1} ${e.name}`, reason: e.reason ?? 'No transferible' });
        }
      } catch (e) {
        if (e instanceof ApiError && (e.status === 403 || e.status === 404)) {
          issues.push({ scope: 'playlist', id: p.id, name: snap.name, reason: `Sin acceso al contenido (${e.status}).` });
        } else throw e;
      }
    }
    playlists.push(snap);
  }

  onProgress('Leyendo canciones guardadas (Me gusta)…');
  const tracks = await api.savedTracks();
  if (!tracks.complete) issues.push({ scope: 'saved_tracks', reason: tracks.problem ?? 'Lista incompleta' });
  const saved_tracks = tracks.items.filter((t) => {
    if (!t.uri) issues.push({ scope: 'item', name: t.name || '(sin nombre)', reason: 'Canción guardada no disponible' });
    return !!t.uri;
  }) as LibrarySnapshot['saved_tracks'];

  onProgress('Leyendo álbumes guardados…');
  const albums = await api.savedAlbums();
  if (!albums.complete) issues.push({ scope: 'saved_albums', reason: albums.problem ?? 'Lista incompleta' });
  const saved_albums = albums.items.filter((a) => !!a.uri) as LibrarySnapshot['saved_albums'];

  onProgress('Leyendo artistas seguidos…');
  const artists = await api.followedArtists();
  if (!artists.complete) issues.push({ scope: 'followed_artists', reason: 'Lista de artistas incompleta' });

  return {
    format: 'spotify-transfer-backup', version: 1, created_at: new Date().toISOString(),
    source: { id: me.id, display_name: me.display_name ?? me.id },
    playlists, saved_tracks, saved_albums, followed_artists: artists.items, issues,
    completeness: {
      saved_tracks: { expected: tracks.total, got: tracks.items.length },
      saved_albums: { expected: albums.total, got: albums.items.length },
      followed_artists: { expected: artists.total, got: artists.items.length },
      playlists: { expected: pls.total, got: pls.items.length },
    },
  };
}

export function snapshotCounts(s: LibrarySnapshot) {
  const owned = s.playlists.filter((p) => p.relation !== 'followed');
  return {
    playlists: s.playlists.length,
    playlists_copiables: owned.length,
    playlists_seguidas: s.playlists.length - owned.length,
    playlist_items: owned.reduce((n, p) => n + (p.items?.length ?? 0), 0),
    saved_tracks: s.saved_tracks.length,
    saved_albums: s.saved_albums.length,
    followed_artists: s.followed_artists.length,
    issues: s.issues.length,
  };
}
