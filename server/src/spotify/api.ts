import { LIMITS } from '../config.js';
import { ApiError, SpotifyClient } from './http.js';
import type { PlaylistEntry } from './types.js';

/** Envoltorio tipado de los endpoints vigentes (migración feb-2026). Sin endpoints obsoletos. */

export interface Me {
  id: string;
  display_name: string | null;
}

export interface Page<T> {
  items: T[];
  total: number;
  complete: boolean; // false si faltaron elementos tras reintentar
  problem?: string;
}

const decodeEntities = (s: string) =>
  s
    .replace(/&#x2F;/g, '/')
    .replace(/&#39;|&#x27;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');

export class SpotifyApi {
  constructor(public client: SpotifyClient) {}

  async me(): Promise<Me> {
    const { data } = await this.client.request('GET', '/me');
    return { id: data.id, display_name: data.display_name ?? null };
  }

  /**
   * Paginación por offset que no confía solo en `next`:
   * recorre hasta `total` y reintenta páginas vacías inesperadas.
   */
  async paginate<T>(path: string, extract: (raw: any) => T, query: Record<string, string> = {}): Promise<Page<T>> {
    const items: T[] = [];
    let offset = 0;
    let total = Infinity;
    let emptyRetries = 0;
    while (offset < total) {
      const { data } = await this.client.request('GET', path, { query: { ...query, limit: LIMITS.pageSize, offset } });
      total = typeof data.total === 'number' ? data.total : items.length + data.items.length;
      const pageItems: any[] = data.items ?? [];
      if (pageItems.length === 0 && offset < total) {
        if (++emptyRetries > 2) {
          return { items, total, complete: false, problem: `Spotify devolvió páginas vacías en offset ${offset} de ${total}` };
        }
        continue;
      }
      emptyRetries = 0;
      for (const raw of pageItems) items.push(extract(raw));
      offset += pageItems.length;
    }
    return { items, total: total === Infinity ? 0 : total, complete: items.length >= (total === Infinity ? 0 : total) };
  }

  myPlaylists() {
    return this.paginate('/me/playlists', (p: any) => p);
  }

  async playlist(id: string) {
    const { data } = await this.client.request('GET', `/playlists/${id}`, {
      query: { fields: 'id,name,owner(id),snapshot_id' },
    });
    return data as { id: string; name: string; owner: { id: string }; snapshot_id: string };
  }

  async playlistItems(id: string): Promise<Page<PlaylistEntry>> {
    let pos = 0;
    return this.paginate(
      `/playlists/${id}/items`,
      (entry: any): PlaylistEntry => {
        const it = entry.item ?? entry.track; // `track` está obsoleto; se acepta por compatibilidad
        const position = pos++;
        if (entry.is_local || it?.is_local || (typeof it?.uri === 'string' && it.uri.startsWith('spotify:local:'))) {
          return {
            position, uri: null, kind: 'local', name: it?.name ?? '(archivo local)',
            artists: (it?.artists ?? []).map((a: any) => a.name).join(', '), album: it?.album?.name ?? '',
            added_at: entry.added_at ?? null, reason: 'Archivo local: no existe en el catálogo de Spotify',
          };
        }
        if (!it || !it.uri) {
          return { position, uri: null, kind: 'unavailable', name: '(no disponible)', artists: '', album: '', added_at: entry.added_at ?? null, reason: 'Elemento eliminado o no disponible en Spotify' };
        }
        const kind = it.type === 'episode' ? 'episode' : 'track';
        return {
          position, uri: it.uri, kind, name: it.name ?? '',
          artists: kind === 'episode' ? it.show?.name ?? '' : (it.artists ?? []).map((a: any) => a.name).join(', '),
          album: it.album?.name ?? '', added_at: entry.added_at ?? null,
        };
      },
      { additional_types: 'track,episode' },
    );
  }

  savedTracks() {
    return this.paginate('/me/tracks', (e: any) => ({
      uri: e.track?.uri ?? e.item?.uri ?? null,
      name: e.track?.name ?? '',
      artists: (e.track?.artists ?? []).map((a: any) => a.name).join(', '),
      album: e.track?.album?.name ?? '',
      added_at: e.added_at ?? null,
    }));
  }

  savedAlbums() {
    return this.paginate('/me/albums', (e: any) => ({
      uri: e.album?.uri ?? null,
      name: e.album?.name ?? '',
      artists: (e.album?.artists ?? []).map((a: any) => a.name).join(', '),
      added_at: e.added_at ?? null,
    }));
  }

  /** GET /me/following usa paginación por cursor. */
  async followedArtists(): Promise<Page<{ uri: string; name: string }>> {
    const items: { uri: string; name: string }[] = [];
    let after: string | undefined;
    let total = 0;
    for (let guard = 0; guard < 10000; guard++) {
      const { data } = await this.client.request('GET', '/me/following', {
        query: { type: 'artist', limit: LIMITS.pageSize, after },
      });
      const a = data.artists;
      total = a.total ?? total;
      for (const art of a.items ?? []) items.push({ uri: art.uri, name: art.name });
      after = a.cursors?.after ?? undefined;
      if (!a.next || !after || (a.items ?? []).length === 0) break;
    }
    return { items, total, complete: items.length >= total };
  }

  // ---------- Escrituras ----------

  async createPlaylist(p: { name: string; description: string; public: boolean; collaborative: boolean }) {
    const body = {
      name: p.name,
      description: decodeEntities(p.description).slice(0, 300),
      public: p.collaborative ? false : p.public,
      collaborative: p.collaborative,
    };
    const { data } = await this.client.request('POST', '/me/playlists', { body, idempotent: false });
    return data as { id: string; snapshot_id: string };
  }

  async addItems(playlistId: string, uris: string[]) {
    if (uris.length > LIMITS.playlistAddMax) throw new Error('Máximo 100 elementos por petición');
    const { data } = await this.client.request('POST', `/playlists/${playlistId}/items`, { body: { uris }, idempotent: false });
    return data as { snapshot_id: string };
  }

  /** PUT /me/library es idempotente: guardar algo ya guardado no crea duplicados. */
  async saveToLibrary(uris: string[]) {
    if (uris.length > LIMITS.libraryMax) throw new Error('Máximo 40 URIs por petición');
    await this.client.request('PUT', '/me/library', { query: { uris: uris.join(',') }, idempotent: true });
  }

  async libraryContains(uris: string[]): Promise<boolean[]> {
    const out: boolean[] = [];
    for (let i = 0; i < uris.length; i += LIMITS.libraryMax) {
      const chunk = uris.slice(i, i + LIMITS.libraryMax);
      const { data } = await this.client.request('GET', '/me/library/contains', { query: { uris: chunk.join(',') } });
      if (!Array.isArray(data) || data.length !== chunk.length) throw new ApiError(500, 'Respuesta inesperada de /me/library/contains');
      out.push(...data);
    }
    return out;
  }
}
