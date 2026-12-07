import crypto from 'node:crypto';
import { REDIRECT_URI, SCOPES, SPOTIFY_ACCOUNTS } from '../config.js';
import type { TokenCipher } from '../crypto.js';
import { getSetting, now, type DB } from '../db.js';
import { SpotifyApi } from '../spotify/api.js';
import { SpotifyClient, type Transport } from '../spotify/http.js';

export type Role = 'source' | 'target';
export const ROLES: Role[] = ['source', 'target'];

const b64url = (b: Buffer) => b.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

export function createPkce() {
  const verifier = b64url(crypto.randomBytes(64)); // 86 caracteres, dentro del rango 43-128
  const challenge = b64url(crypto.createHash('sha256').update(verifier).digest());
  return { verifier, challenge };
}

interface AccountRow {
  role: Role;
  user_id: string;
  display_name: string | null;
  access_token_enc: string;
  refresh_token_enc: string | null;
  expires_at: number;
  scopes: string | null;
  connected_at: string;
}

export class SameAccountError extends Error {}

export class AccountStore {
  private transport: Transport;
  private refreshing = new Map<Role, Promise<string>>();

  constructor(
    private db: DB,
    private cipher: TokenCipher,
    opts: { transport?: Transport; clientMinIntervalMs?: number; sleep?: (ms: number) => Promise<void> } = {},
  ) {
    this.transport = opts.transport ?? ((u, i) => fetch(u, i));
    this.clientOpts = { minIntervalMs: opts.clientMinIntervalMs ?? 120, sleep: opts.sleep };
  }
  private clientOpts: { minIntervalMs: number; sleep?: (ms: number) => Promise<void> };

  clientId(): string {
    const id = getSetting(this.db, 'client_id');
    if (!id) throw new Error('Falta configurar el Client ID de tu app de Spotify (asistente de configuración).');
    return id;
  }

  startLogin(role: Role): string {
    const { verifier, challenge } = createPkce();
    const state = b64url(crypto.randomBytes(24));
    this.db.prepare('DELETE FROM oauth_pending WHERE created_at < ?').run(Date.now() - 15 * 60_000);
    this.db.prepare('INSERT INTO oauth_pending(state, role, verifier, created_at) VALUES (?,?,?,?)').run(state, role, verifier, Date.now());
    const u = new URL(SPOTIFY_ACCOUNTS + '/authorize');
    u.search = new URLSearchParams({
      client_id: this.clientId(),
      response_type: 'code',
      redirect_uri: REDIRECT_URI,
      code_challenge_method: 'S256',
      code_challenge: challenge,
      state,
      scope: SCOPES.join(' '),
      show_dialog: 'true', // obliga a mostrar la pantalla de Spotify (útil al cambiar de cuenta)
    }).toString();
    return u.toString();
  }

  private async tokenRequest(params: Record<string, string>) {
    const res = await this.transport(SPOTIFY_ACCOUNTS + '/api/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ client_id: this.clientId(), ...params }).toString(),
    });
    const data: any = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error_description ?? data.error ?? `HTTP ${res.status}`);
    return data as { access_token: string; refresh_token?: string; expires_in: number; scope?: string };
  }

  /** Completa el flujo OAuth. Devuelve el rol conectado. */
  async handleCallback(code: string, state: string): Promise<{ role: Role; user_id: string; display_name: string | null }> {
    const pending = this.db.prepare('SELECT role, verifier FROM oauth_pending WHERE state = ?').get(state) as
      | { role: Role; verifier: string }
      | undefined;
    if (!pending) throw new Error('Solicitud de inicio de sesión desconocida o caducada. Inténtalo de nuevo.');
    this.db.prepare('DELETE FROM oauth_pending WHERE state = ?').run(state);

    const tok = await this.tokenRequest({
      grant_type: 'authorization_code',
      code,
      redirect_uri: REDIRECT_URI,
      code_verifier: pending.verifier,
    });

    const tmpClient = new SpotifyClient({
      transport: this.transport,
      getAccessToken: async () => tok.access_token,
      refreshAccessToken: async () => {
        throw new Error('token recién emitido');
      },
    });
    const me = await new SpotifyApi(tmpClient).me();

    const other = this.get(pending.role === 'source' ? 'target' : 'source');
    if (other && other.user_id === me.id) {
      throw new SameAccountError(
        `La cuenta "${me.display_name ?? me.id}" ya está conectada como ${other.role === 'source' ? 'ORIGEN' : 'DESTINO'}. ` +
          'Origen y destino deben ser cuentas distintas. Cierra sesión en spotify.com o usa una ventana privada e inténtalo de nuevo.',
      );
    }

    this.db
      .prepare(
        `INSERT INTO accounts(role,user_id,display_name,access_token_enc,refresh_token_enc,expires_at,scopes,connected_at)
         VALUES (?,?,?,?,?,?,?,?)
         ON CONFLICT(role) DO UPDATE SET user_id=excluded.user_id, display_name=excluded.display_name,
           access_token_enc=excluded.access_token_enc, refresh_token_enc=excluded.refresh_token_enc,
           expires_at=excluded.expires_at, scopes=excluded.scopes, connected_at=excluded.connected_at`,
      )
      .run(
        pending.role, me.id, me.display_name, this.cipher.encrypt(tok.access_token),
        tok.refresh_token ? this.cipher.encrypt(tok.refresh_token) : null,
        Date.now() + tok.expires_in * 1000, tok.scope ?? '', now(),
      );
    return { role: pending.role, user_id: me.id, display_name: me.display_name };
  }

  get(role: Role): AccountRow | undefined {
    return this.db.prepare('SELECT * FROM accounts WHERE role = ?').get(role) as AccountRow | undefined;
  }

  status() {
    return Object.fromEntries(
      ROLES.map((r) => {
        const a = this.get(r);
        if (!a) return [r, { connected: false }];
        const granted = new Set((a.scopes ?? '').split(' ').filter(Boolean));
        return [r, {
          connected: true, user_id: a.user_id, display_name: a.display_name, connected_at: a.connected_at,
          token_expires_at: new Date(a.expires_at).toISOString(),
          missing_scopes: SCOPES.filter((s) => !granted.has(s)),
        }];
      }),
    );
  }

  disconnect(role: Role) {
    this.db.prepare('DELETE FROM accounts WHERE role = ?').run(role);
  }

  /** Intercambia origen y destino (si el usuario los conectó al revés). */
  swapRoles() {
    const s = this.get('source');
    const t = this.get('target');
    this.db.exec('BEGIN');
    try {
      this.db.prepare('DELETE FROM accounts').run();
      const ins = this.db.prepare(
        'INSERT INTO accounts(role,user_id,display_name,access_token_enc,refresh_token_enc,expires_at,scopes,connected_at) VALUES (?,?,?,?,?,?,?,?)',
      );
      if (s) ins.run('target', s.user_id, s.display_name, s.access_token_enc, s.refresh_token_enc, s.expires_at, s.scopes, s.connected_at);
      if (t) ins.run('source', t.user_id, t.display_name, t.access_token_enc, t.refresh_token_enc, t.expires_at, t.scopes, t.connected_at);
      this.db.exec('COMMIT');
    } catch (e) {
      this.db.exec('ROLLBACK');
      throw e;
    }
  }

  private async refresh(role: Role): Promise<string> {
    // Evita dos renovaciones simultáneas para la misma cuenta
    const inflight = this.refreshing.get(role);
    if (inflight) return inflight;
    const p = (async () => {
      const a = this.get(role);
      if (!a?.refresh_token_enc) throw new Error('No hay refresh token; vuelve a conectar la cuenta.');
      const tok = await this.tokenRequest({ grant_type: 'refresh_token', refresh_token: this.cipher.decrypt(a.refresh_token_enc) });
      this.db
        .prepare('UPDATE accounts SET access_token_enc=?, refresh_token_enc=COALESCE(?, refresh_token_enc), expires_at=? WHERE role=?')
        .run(this.cipher.encrypt(tok.access_token), tok.refresh_token ? this.cipher.encrypt(tok.refresh_token) : null, Date.now() + tok.expires_in * 1000, role);
      return tok.access_token;
    })();
    this.refreshing.set(role, p);
    try {
      return await p;
    } finally {
      this.refreshing.delete(role);
    }
  }

  api(role: Role, log?: (m: string) => void): SpotifyApi {
    if (!this.get(role)) throw new Error(`La cuenta de ${role === 'source' ? 'origen' : 'destino'} no está conectada.`);
    const client = new SpotifyClient({
      transport: this.transport,
      minIntervalMs: this.clientOpts.minIntervalMs,
      sleep: this.clientOpts.sleep,
      log,
      getAccessToken: async () => {
        const a = this.get(role);
        if (!a) throw new Error('Cuenta desconectada durante la operación.');
        if (a.expires_at - Date.now() < 60_000) return this.refresh(role);
        return this.cipher.decrypt(a.access_token_enc);
      },
      refreshAccessToken: () => this.refresh(role),
    });
    return new SpotifyApi(client);
  }
}
