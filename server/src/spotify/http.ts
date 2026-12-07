import { SPOTIFY_API } from '../config.js';

/** Igual que fetch. Se inyecta para poder usar un Spotify simulado en las pruebas. */
export type Transport = (url: string, init: RequestInit) => Promise<Response>;

export class ApiError extends Error {
  constructor(public status: number, message: string, public reason?: string) {
    super(message);
  }
}
/** Sesión inválida y la renovación del token también falló. */
export class AuthError extends ApiError {}
/** Spotify pidió esperar demasiado (p. ej. cuota diaria agotada). El trabajo debe pausarse. */
export class RateLimitError extends ApiError {
  constructor(public retryAfterSec: number, reason?: string) {
    super(429, `Límite de peticiones: Spotify pide esperar ${retryAfterSec}s`, reason);
  }
}
/**
 * Una escritura pudo haberse aplicado o no (timeout, error de red, 5xx).
 * NUNCA se reintenta a ciegas: primero hay que reconciliar consultando Spotify.
 */
export class UncertainWriteError extends ApiError {}

export interface ClientOptions {
  transport?: Transport;
  getAccessToken: () => Promise<string>;
  /** Renueva el token y devuelve el nuevo. Lanza si no se puede. */
  refreshAccessToken: () => Promise<string>;
  sleep?: (ms: number) => Promise<void>;
  maxRetries?: number;
  /** Espera máxima aceptada por Retry-After antes de pausar el trabajo. */
  maxRetryAfterSec?: number;
  /** Pausa mínima entre peticiones para no saturar la cuota. */
  minIntervalMs?: number;
  log?: (msg: string) => void;
}

interface ReqOpts {
  query?: Record<string, string | number | undefined>;
  body?: unknown;
  /** true para GET y escrituras idempotentes (PUT /me/library). */
  idempotent?: boolean;
}

export const defaultSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export class SpotifyClient {
  private transport: Transport;
  private sleep: (ms: number) => Promise<void>;
  private maxRetries: number;
  private maxRetryAfterSec: number;
  private minIntervalMs: number;
  private lastRequestAt = 0;
  public requestCount = 0;

  constructor(private opts: ClientOptions) {
    this.transport = opts.transport ?? ((u, i) => fetch(u, i));
    this.sleep = opts.sleep ?? defaultSleep;
    this.maxRetries = opts.maxRetries ?? 6;
    this.maxRetryAfterSec = opts.maxRetryAfterSec ?? 300;
    this.minIntervalMs = opts.minIntervalMs ?? 0;
  }

  buildUrl(path: string, query?: ReqOpts['query']) {
    const url = new URL(path.startsWith('http') ? path : SPOTIFY_API + path);
    for (const [k, v] of Object.entries(query ?? {})) if (v !== undefined) url.searchParams.set(k, String(v));
    return url.toString();
  }

  async request<T = any>(method: string, path: string, o: ReqOpts = {}): Promise<{ status: number; data: T }> {
    const idempotent = o.idempotent ?? method === 'GET';
    const url = this.buildUrl(path, o.query);
    let refreshed = false;
    let attempt = 0;

    for (;;) {
      attempt++;
      const wait = this.lastRequestAt + this.minIntervalMs - Date.now();
      if (wait > 0) await this.sleep(wait);
      this.lastRequestAt = Date.now();

      const token = await this.opts.getAccessToken();
      let res: Response;
      try {
        this.requestCount++;
        res = await this.transport(url, {
          method,
          headers: {
            Authorization: `Bearer ${token}`,
            ...(o.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
          },
          body: o.body !== undefined ? JSON.stringify(o.body) : undefined,
        });
      } catch (e) {
        // Error de red: no sabemos si llegó al servidor.
        if (!idempotent) throw new UncertainWriteError(0, `Error de red en ${method} ${path}: ${(e as Error).message}`);
        if (attempt > this.maxRetries) throw new ApiError(0, `Error de red persistente: ${(e as Error).message}`);
        await this.sleep(this.backoff(attempt));
        continue;
      }

      if (res.status >= 200 && res.status < 300) {
        const text = await res.text();
        return { status: res.status, data: (text ? JSON.parse(text) : null) as T };
      }

      const errBody = await res.json().catch(() => null as any);
      const message = errBody?.error?.message ?? errBody?.error_description ?? `HTTP ${res.status}`;
      const reason = errBody?.error?.reason;

      if (res.status === 401) {
        if (refreshed) throw new AuthError(401, 'La sesión expiró y no se pudo renovar. Vuelve a conectar la cuenta.');
        refreshed = true;
        try {
          await this.opts.refreshAccessToken();
        } catch (e) {
          throw new AuthError(401, `No se pudo renovar el token: ${(e as Error).message}`);
        }
        continue; // 401 significa que la petición no se aplicó: es seguro repetir
      }

      if (res.status === 429) {
        const ra = Number(res.headers.get('Retry-After') ?? '5');
        const sec = Number.isFinite(ra) && ra >= 0 ? ra : 5;
        if (sec > this.maxRetryAfterSec || attempt > this.maxRetries) throw new RateLimitError(sec, reason);
        this.opts.log?.(`429 recibido; esperando ${sec}s (Retry-After)`);
        await this.sleep(sec * 1000 + 250);
        continue; // 429 significa que no se aplicó
      }

      if (res.status >= 500) {
        if (!idempotent) throw new UncertainWriteError(res.status, `Spotify respondió ${res.status} a ${method} ${path}; resultado incierto`);
        if (attempt > this.maxRetries) throw new ApiError(res.status, `Spotify no responde (${res.status}) tras ${this.maxRetries} reintentos`);
        await this.sleep(this.backoff(attempt));
        continue;
      }

      if (res.status === 403) {
        throw new ApiError(403, `Acceso denegado (403): ${message}. Revisa que la cuenta esté en "User Management" de tu app y que aceptaste todos los permisos.`, reason);
      }
      throw new ApiError(res.status, `${method} ${path} falló (${res.status}): ${message}`, reason);
    }
  }

  private backoff(attempt: number) {
    const base = Math.min(30000, 500 * 2 ** (attempt - 1));
    return base / 2 + Math.random() * (base / 2);
  }
}
