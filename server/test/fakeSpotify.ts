/**
 * Spotify simulado en memoria para pruebas. Implementa solo los endpoints vigentes
 * que usa la app y permite inyectar fallos (429, 5xx, red, tokens caducados, páginas vacías).
 */
import type { Transport } from '../src/spotify/http.js';

interface Pl {
  id: string; name: string; description: string; public: boolean; collaborative: boolean;
  owner: string; collaborators: string[]; items: { uri: string; is_local?: boolean; unavailable?: boolean; added_at: string }[];
}
interface User {
  id: string; name: string;
  savedTracks: { uri: string; added_at: string }[];
  savedAlbums: { uri: string; added_at: string }[];
  following: string[]; // artist uris
  followedPlaylists: string[]; // playlist ids
}

type Fault =
  | { kind: 'network-before' } // la petición no llega
  | { kind: 'network-after' } // se aplica pero la respuesta se pierde
  | { kind: 'status-after'; status: number } // se aplica y responde 5xx
  | { kind: 'status-before'; status: number; retryAfter?: number };

export class FakeSpotify {
  users = new Map<string, User>();
  playlists = new Map<string, Pl>();
  tokens = new Map<string, { user: string; expired: boolean }>();
  refreshTokens = new Map<string, string>();
  writes = 0;
  requests = 0;
  /** Fallos a aplicar a las próximas peticiones que cumplan `match`. */
  faults: { match: (method: string, path: string) => boolean; fault: Fault; times: number }[] = [];
  /** Si true, PUT /me/library rechaza URIs de artista (como indica la documentación actual). */
  rejectArtistSave = true;
  /** offset -> veces que devolver página vacía (simula paginación incompleta). */
  emptyPages = new Map<string, number>();
  private seq = 0;

  addUser(id: string, name = id): User {
    const u: User = { id, name, savedTracks: [], savedAlbums: [], following: [], followedPlaylists: [] };
    this.users.set(id, u);
    return u;
  }
  issueToken(user: string) {
    const t = `tok_${user}_${++this.seq}`;
    this.tokens.set(t, { user, expired: false });
    const r = `ref_${user}_${this.seq}`;
    this.refreshTokens.set(r, user);
    return { access: t, refresh: r };
  }
  expireTokensOf(user: string) {
    for (const v of this.tokens.values()) if (v.user === user) v.expired = true;
  }
  addPlaylist(owner: string, name: string, uris: string[], extra: Partial<Pl> = {}): Pl {
    const id = `PL${++this.seq}x${name.replace(/[^A-Za-z0-9]/g, '').slice(0, 10)}`;
    const pl: Pl = {
      id, name, description: '', public: true, collaborative: false, owner, collaborators: [],
      items: uris.map((uri, i) => ({ uri, added_at: new Date(Date.UTC(2020, 0, 1) + i * 1000).toISOString() })), ...extra,
    };
    this.playlists.set(id, pl);
    return pl;
  }
  fault(match: (m: string, p: string) => boolean, fault: Fault, times = 1) {
    this.faults.push({ match, fault, times });
  }

  private json(status: number, body: unknown, headers: Record<string, string> = {}) {
    return new Response(body === undefined ? '' : JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...headers } });
  }
  private err(status: number, message: string) {
    return this.json(status, { error: { status, message } });
  }
  private track(uri: string) {
    const id = uri.split(':')[2];
    return { type: 'track', uri, id, name: `Canción ${id}`, artists: [{ name: `Artista ${id.slice(0, 3)}` }], album: { name: `Álbum ${id.slice(0, 2)}` } };
  }
  private paged<T>(all: T[], q: URLSearchParams, key: string) {
    const limit = Math.min(Number(q.get('limit') ?? 20), 50);
    const offset = Number(q.get('offset') ?? 0);
    const k = `${key}@${offset}`;
    const n = this.emptyPages.get(k) ?? 0;
    if (n > 0) {
      this.emptyPages.set(k, n - 1);
      return { items: [], total: all.length, limit, offset, next: null };
    }
    const items = all.slice(offset, offset + limit);
    return { items, total: all.length, limit, offset, next: offset + limit < all.length ? 'more' : null };
  }
  private plObj(p: Pl) {
    return {
      id: p.id, uri: `spotify:playlist:${p.id}`, name: p.name, description: p.description, public: p.public,
      collaborative: p.collaborative, owner: { id: p.owner, display_name: this.users.get(p.owner)?.name ?? p.owner },
      snapshot_id: `snap${p.items.length}`, items: { total: p.items.length },
    };
  }

  transport: Transport = async (url, init) => {
    this.requests++;
    const u = new URL(url);
    const method = (init.method ?? 'GET').toUpperCase();

    if (u.hostname === 'accounts.spotify.com') {
      const body = new URLSearchParams(String(init.body));
      if (body.get('grant_type') === 'refresh_token') {
        const user = this.refreshTokens.get(body.get('refresh_token') ?? '');
        if (!user) return this.json(400, { error: 'invalid_grant', error_description: 'Invalid refresh token' });
        const t = this.issueToken(user);
        return this.json(200, { access_token: t.access, expires_in: 3600, scope: 'x' });
      }
      if (body.get('grant_type') === 'authorization_code') {
        // En la prueba el "code" es code_<usuario>; se exige el code_verifier de PKCE
        const user = (body.get('code') ?? '').replace(/^code_/, '');
        if (!this.users.has(user) || !body.get('code_verifier')) return this.json(400, { error: 'invalid_grant' });
        const t = this.issueToken(user);
        return this.json(200, { access_token: t.access, refresh_token: t.refresh, expires_in: 3600, scope: 'user-read-private' });
      }
      return this.json(400, { error: 'unsupported_grant_type' });
    }

    const path = u.pathname.replace(/^\/v1/, '');
    const isWrite = method !== 'GET';
    let applyThen: Fault | null = null;
    const fi = this.faults.findIndex((f) => f.times > 0 && f.match(method, path));
    if (fi >= 0) {
      const f = this.faults[fi];
      f.times--;
      if (f.fault.kind === 'network-before') throw new TypeError('fetch failed (simulado)');
      if (f.fault.kind === 'status-before') {
        return this.json(f.fault.status, { error: { status: f.fault.status, message: 'simulado' } },
          f.fault.retryAfter !== undefined ? { 'Retry-After': String(f.fault.retryAfter) } : {});
      }
      applyThen = f.fault;
    }

    const auth = (init.headers as Record<string, string>)?.Authorization?.replace('Bearer ', '');
    const tok = auth ? this.tokens.get(auth) : undefined;
    if (!tok || tok.expired) return this.err(401, 'The access token expired');
    const me = this.users.get(tok.user)!;
    const q = u.searchParams;
    const body = init.body ? JSON.parse(String(init.body)) : undefined;

    const res = this.route(method, path, q, body, me);
    if (isWrite && res.status < 300) this.writes++;
    if (applyThen?.kind === 'network-after') throw new TypeError('socket hang up (simulado)');
    if (applyThen?.kind === 'status-after') return this.err(applyThen.status, 'simulado');
    return res;
  };

  private route(method: string, path: string, q: URLSearchParams, body: any, me: User): Response {
    let m: RegExpMatchArray | null;
    if (method === 'GET' && path === '/me') return this.json(200, { id: me.id, display_name: me.name });

    if (method === 'GET' && path === '/me/playlists') {
      const mine = [...this.playlists.values()].filter((p) => p.owner === me.id || p.collaborators.includes(me.id) || me.followedPlaylists.includes(p.id));
      const page = this.paged(mine, q, `${me.id}:playlists`);
      return this.json(200, { ...page, items: page.items.map((p) => this.plObj(p)) });
    }
    if (method === 'POST' && path === '/me/playlists') {
      if (!body?.name) return this.err(400, 'Missing name');
      const p = this.addPlaylist(me.id, body.name, [], { description: body.description ?? '', public: body.public ?? true, collaborative: !!body.collaborative });
      return this.json(201, this.plObj(p));
    }
    if ((m = path.match(/^\/playlists\/([^/]+)$/)) && method === 'GET') {
      const p = this.playlists.get(m[1]);
      return p ? this.json(200, this.plObj(p)) : this.err(404, 'Not found');
    }
    if ((m = path.match(/^\/playlists\/([^/]+)\/items$/))) {
      const p = this.playlists.get(m[1]);
      if (!p) return this.err(404, 'Not found');
      const canRead = p.owner === me.id || p.collaborators.includes(me.id);
      if (!canRead) return this.err(403, 'Forbidden');
      if (method === 'GET') {
        const page = this.paged(p.items, q, `${p.id}:items`);
        return this.json(200, {
          ...page,
          items: page.items.map((e) => ({
            added_at: e.added_at, is_local: !!e.is_local,
            item: e.unavailable ? null : e.is_local ? { uri: e.uri, name: 'Local', is_local: true, artists: [] } : this.track(e.uri),
          })),
        });
      }
      if (method === 'POST') {
        const uris: string[] = body?.uris ?? [];
        if (uris.length > 100) return this.err(400, 'Too many');
        if (uris.some((x) => !/^spotify:(track|episode):/.test(x))) return this.err(400, 'Invalid uri');
        p.items.push(...uris.map((uri) => ({ uri, added_at: new Date().toISOString() })));
        return this.json(201, { snapshot_id: `snap${p.items.length}` });
      }
    }
    if (method === 'GET' && path === '/me/tracks') {
      const page = this.paged(me.savedTracks, q, `${me.id}:tracks`);
      return this.json(200, { ...page, items: page.items.map((t) => ({ added_at: t.added_at, track: this.track(t.uri) })) });
    }
    if (method === 'GET' && path === '/me/albums') {
      const page = this.paged(me.savedAlbums, q, `${me.id}:albums`);
      return this.json(200, { ...page, items: page.items.map((a) => ({ added_at: a.added_at, album: { uri: a.uri, name: a.uri, artists: [] } })) });
    }
    if (method === 'GET' && path === '/me/following') {
      const limit = Math.min(Number(q.get('limit') ?? 20), 50);
      const after = q.get('after');
      const start = after ? me.following.indexOf(after) + 1 : 0;
      const slice = me.following.slice(start, start + limit);
      const more = start + limit < me.following.length;
      return this.json(200, {
        artists: { items: slice.map((uri) => ({ uri, name: uri })), total: me.following.length, next: more ? 'more' : null, cursors: { after: more ? slice[slice.length - 1] : null } },
      });
    }
    if (path === '/me/library') {
      const uris = (q.get('uris') ?? '').split(',').filter(Boolean);
      if (method === 'PUT') {
        if (uris.length === 0 || uris.length > 40) return this.err(400, 'uris: 1..40');
        if (this.rejectArtistSave && uris.some((x) => x.startsWith('spotify:artist:'))) return this.err(400, 'Unsupported uri type');
        const ts = new Date().toISOString();
        for (const x of uris) {
          const type = x.split(':')[1];
          if (type === 'track' && !me.savedTracks.some((t) => t.uri === x)) me.savedTracks.unshift({ uri: x, added_at: ts });
          if (type === 'album' && !me.savedAlbums.some((t) => t.uri === x)) me.savedAlbums.unshift({ uri: x, added_at: ts });
          if (type === 'artist' && !me.following.includes(x)) me.following.unshift(x);
          if (type === 'playlist') {
            const id = x.split(':')[2];
            if (!me.followedPlaylists.includes(id)) me.followedPlaylists.push(id);
          }
        }
        return this.json(200, undefined);
      }
    }
    if (method === 'GET' && path === '/me/library/contains') {
      const uris = (q.get('uris') ?? '').split(',').filter(Boolean);
      if (uris.length > 40) return this.err(400, 'uris max 40');
      return this.json(200, uris.map((x) => {
        const [, type, id] = x.split(':');
        if (type === 'track') return me.savedTracks.some((t) => t.uri === x);
        if (type === 'album') return me.savedAlbums.some((t) => t.uri === x);
        if (type === 'artist') return me.following.includes(x);
        if (type === 'playlist') return me.followedPlaylists.includes(id);
        return false;
      }));
    }
    return this.err(404, `Ruta simulada no implementada: ${method} ${path}`);
  }
}

export const uris = (prefix: string, n: number, type = 'track') =>
  Array.from({ length: n }, (_, i) => `spotify:${type}:${prefix}${String(i).padStart(6, '0')}`);
