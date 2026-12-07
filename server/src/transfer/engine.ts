import { loadBackup } from '../backup.js';
import { LIMITS } from '../config.js';
import { logEvent, now, type DB } from '../db.js';
import type { SpotifyApi } from '../spotify/api.js';
import { ApiError, AuthError, RateLimitError, UncertainWriteError } from '../spotify/http.js';
import type { LibrarySnapshot } from '../spotify/types.js';
import {
  libraryUris, transferableUris,
  type LibraryKind, type LibraryUnitState, type PlaylistUnitState, type TransferOptions,
} from './plan.js';
import { verifyJob } from './verify.js';

export interface JobRow {
  id: string; created_at: string; updated_at: string; status: string; dry_run: number; backup_id: string;
  source_user_id: string | null; target_user_id: string; options_json: string; error: string | null;
  verification_json: string | null; state_json: string;
}
export interface UnitRow {
  job_id: string; unit_key: string; seq: number; kind: 'playlist' | 'library'; title: string; total: number;
  done: number; skipped: number; errors: number; status: string; state_json: string; detail: string | null;
}

/** Señal interna para detener el trabajo de forma ordenada. */
class StopSignal extends Error {
  constructor(public status: 'paused' | 'interrupted', message: string) {
    super(message);
  }
}

export interface EngineHooks {
  /** Solo para pruebas: se ejecuta antes de guardar cada checkpoint (permite simular un corte). */
  beforeCheckpoint?: (jobId: string, unitKey: string) => void;
}

export class TransferEngine {
  private pauseRequested = new Set<string>();
  private running = new Map<string, Promise<void>>();

  constructor(
    private db: DB,
    /** Devuelve el cliente de la cuenta destino (con tokens vigentes). */
    private targetApi: () => SpotifyApi,
    private sourceUserId: () => string | null,
    private hooks: EngineHooks = {},
  ) {}

  /** Al arrancar: los trabajos que quedaron "running" se marcan como interrumpidos. */
  recoverInterrupted() {
    this.db.prepare(`UPDATE jobs SET status='interrupted', updated_at=? WHERE status IN ('running','verifying')`).run(now());
  }

  getJob(id: string) {
    return this.db.prepare('SELECT * FROM jobs WHERE id=?').get(id) as JobRow | undefined;
  }
  units(id: string) {
    return this.db.prepare('SELECT * FROM job_units WHERE job_id=? ORDER BY seq').all(id) as unknown as UnitRow[];
  }
  isRunning(id: string) {
    return this.running.has(id);
  }

  requestPause(id: string) {
    if (this.running.has(id)) this.pauseRequested.add(id);
  }

  /** Inicia o reanuda. Devuelve inmediatamente; usa wait() para esperar. */
  start(id: string) {
    const job = this.getJob(id);
    if (!job) throw new Error('Trabajo no encontrado');
    if (this.running.has(id)) throw new Error('El trabajo ya está en ejecución');
    if (['completed', 'cancelled'].includes(job.status)) throw new Error('El trabajo ya terminó');
    if (this.running.size > 0) throw new Error('Ya hay otra transferencia en curso. Páusala o espera a que termine.');
    this.pauseRequested.delete(id);
    const p = this.run(id).finally(() => {
      this.running.delete(id);
      this.pauseRequested.delete(id);
    });
    this.running.set(id, p);
    return p;
  }

  async wait(id: string) {
    await this.running.get(id);
  }

  private setStatus(id: string, status: string, error: string | null = null) {
    this.db.prepare('UPDATE jobs SET status=?, error=?, updated_at=? WHERE id=?').run(status, error, now(), id);
  }

  private saveUnit(jobId: string, u: UnitRow, state: object, patch: Partial<UnitRow> = {}) {
    this.hooks.beforeCheckpoint?.(jobId, u.unit_key);
    Object.assign(u, patch);
    u.state_json = JSON.stringify(state);
    this.db
      .prepare('UPDATE job_units SET done=?, skipped=?, errors=?, status=?, state_json=?, detail=? WHERE job_id=? AND unit_key=?')
      .run(u.done, u.skipped, u.errors, u.status, u.state_json, u.detail, jobId, u.unit_key);
    this.db.prepare('UPDATE jobs SET updated_at=? WHERE id=?').run(now(), jobId);
  }

  private checkPause(jobId: string) {
    if (this.pauseRequested.has(jobId)) throw new StopSignal('paused', 'Pausado por el usuario');
  }

  private async run(jobId: string) {
    const job = this.getJob(jobId)!;
    const opts = JSON.parse(job.options_json) as TransferOptions;
    const dry = !!job.dry_run;
    const log = (level: 'info' | 'warn' | 'error', m: string) => logEvent(this.db, jobId, level, m);
    this.setStatus(jobId, 'running');
    log('info', job.status === 'planned' ? `Inicio (${dry ? 'simulación' : 'real'})` : 'Reanudación');

    try {
      const snap = loadBackup(this.db, job.backup_id);
      const api = this.targetApi();

      // Protección contra sesiones invertidas o cuenta equivocada
      const me = await api.me();
      if (me.id !== job.target_user_id) {
        throw new StopSignal('paused',
          `La cuenta destino conectada (${me.display_name ?? me.id}) no es la misma con la que se creó este trabajo. ` +
          'No se escribió nada. Conecta la cuenta correcta como DESTINO para continuar.');
      }
      const src = this.sourceUserId();
      if (src && src === me.id) throw new StopSignal('paused', 'Origen y destino son la misma cuenta. Corrige las cuentas conectadas.');

      // Playlists existentes en destino antes de crear nada (para reconciliar creaciones inciertas)
      const jobState = JSON.parse(job.state_json || '{}');
      if (!dry && !jobState.preExisting) {
        const pls = await api.myPlaylists();
        jobState.preExisting = pls.items.map((p: any) => p.id);
        this.db.prepare('UPDATE jobs SET state_json=? WHERE id=?').run(JSON.stringify(jobState), jobId);
      }

      for (const u of this.units(jobId)) {
        if (u.status === 'done' || u.status === 'conflict') continue;
        this.checkPause(jobId);
        try {
          if (u.kind === 'playlist') await this.runPlaylist(jobId, u, snap, opts, api, dry, jobState.preExisting ?? [], log);
          else await this.runLibrary(jobId, u, snap, opts, api, dry, log);
        } catch (e) {
          if (e instanceof StopSignal || e instanceof RateLimitError || e instanceof AuthError) throw e;
          if (!(e instanceof ApiError)) throw e; // error inesperado: interrumpe sin marcar la unidad
          const st = JSON.parse(u.state_json);
          // En playlists, `skipped` son elementos no transferibles que no cuentan en `total`
          const pendingCount = u.total - u.done - (u.kind === 'library' ? u.skipped : 0);
          this.saveUnit(jobId, u, st, { status: 'error', detail: e.message, errors: Math.max(0, pendingCount) });
          log('error', `${u.title}: ${e.message}`);
        }
      }

      if (!dry) {
        this.setStatus(jobId, 'verifying');
        log('info', 'Verificando contra Spotify…');
        const verification = await verifyJob(this.db, jobId, snap, api);
        this.db.prepare('UPDATE jobs SET verification_json=? WHERE id=?').run(JSON.stringify(verification), jobId);
        const ok = verification.ok && this.units(jobId).every((x) => x.status === 'done');
        this.setStatus(jobId, ok ? 'completed' : 'completed_with_errors');
        log(ok ? 'info' : 'warn', ok ? 'Transferencia verificada sin diferencias' : 'Terminó con diferencias o errores; revisa el reporte');
      } else {
        this.setStatus(jobId, 'completed');
        log('info', 'Simulación terminada: no se realizó ninguna escritura');
      }
    } catch (e) {
      if (e instanceof StopSignal) {
        this.setStatus(jobId, e.status, e.status === 'paused' && e.message === 'Pausado por el usuario' ? null : e.message);
        log('warn', e.message);
      } else if (e instanceof RateLimitError) {
        const msg = `Spotify limitó las peticiones (esperar ${e.retryAfterSec}s${e.reason ? ', ' + e.reason : ''}). Se pausó; reanuda más tarde.`;
        this.setStatus(jobId, 'paused', msg);
        log('warn', msg);
      } else if (e instanceof AuthError) {
        this.setStatus(jobId, 'paused', e.message);
        log('error', e.message);
      } else {
        const msg = (e as Error).message;
        this.setStatus(jobId, 'interrupted', msg);
        log('error', `Interrumpido: ${msg}`);
      }
    }
  }

  // ---------------- Playlists ----------------

  private async runPlaylist(
    jobId: string, u: UnitRow, snap: LibrarySnapshot, opts: TransferOptions, api: SpotifyApi, dry: boolean,
    preExisting: string[], log: (l: 'info' | 'warn' | 'error', m: string) => void,
  ) {
    const sourceId = u.unit_key.slice('playlist:'.length);
    const pl = snap.playlists.find((p) => p.id === sourceId)!;
    const uris = transferableUris(pl);
    const skipped = (pl.items?.length ?? 0) - uris.length;
    const state = JSON.parse(u.state_json) as PlaylistUnitState;
    const job = this.getJob(jobId)!;
    this.saveUnit(jobId, u, state, { status: 'running', skipped });

    const mapped = this.db
      .prepare('SELECT target_playlist_id FROM playlist_map WHERE target_user_id=? AND source_playlist_id=?')
      .get(job.target_user_id, sourceId) as { target_playlist_id: string } | undefined;

    if (dry) {
      let already = 0;
      if (mapped) {
        try {
          already = (await api.playlistItems(mapped.target_playlist_id)).items.length;
        } catch { /* si ya no existe, se recrearía */ }
      }
      const toAdd = Math.max(0, uris.length - already);
      this.saveUnit(jobId, u, state, {
        status: 'done', done: toAdd,
        detail: mapped ? `Ya transferida antes: se añadirían ${toAdd} elementos faltantes` : `Se crearía la playlist con ${uris.length} elementos`,
      });
      return;
    }

    // 1) Obtener o crear la playlist destino (sin recrear las ya transferidas)
    if (!state.targetPlaylistId && mapped) {
      try {
        const t = await api.playlist(mapped.target_playlist_id);
        if (t.owner?.id === job.target_user_id) {
          state.targetPlaylistId = t.id;
          state.createState = 'reused';
        }
      } catch (e) {
        if (!(e instanceof ApiError && (e.status === 404 || e.status === 403))) throw e;
      }
      if (!state.targetPlaylistId) {
        this.db.prepare('DELETE FROM playlist_map WHERE target_user_id=? AND source_playlist_id=?').run(job.target_user_id, sourceId);
        log('warn', `"${pl.name}": la playlist creada anteriormente ya no existe en destino; se creará de nuevo`);
      }
    }

    if (!state.targetPlaylistId) {
      if (state.createState === 'pending') {
        // La creación anterior quedó incierta: buscar si realmente se creó antes de reintentar
        const found = await this.findUncertainCreated(api, pl.name, preExisting, job.target_user_id);
        if (found === 'ambiguous') {
          this.saveUnit(jobId, u, state, { status: 'conflict', detail: 'Hay varias playlists nuevas con el mismo nombre; revisa manualmente.' });
          return;
        }
        if (found) state.targetPlaylistId = found;
      }
      if (!state.targetPlaylistId) {
        state.createState = 'pending';
        this.saveUnit(jobId, u, state);
        try {
          const created = await api.createPlaylist({
            name: pl.name, description: pl.description,
            public: opts.visibility === 'private' ? false : pl.public !== false,
            collaborative: pl.collaborative,
          });
          state.targetPlaylistId = created.id;
        } catch (e) {
          if (!(e instanceof UncertainWriteError)) throw e;
          log('warn', `"${pl.name}": creación incierta; reconciliando`);
          const found = await this.findUncertainCreated(api, pl.name, preExisting, job.target_user_id);
          if (found === 'ambiguous' || !found) {
            throw new ApiError(0, `No se pudo confirmar la creación de "${pl.name}". Reanuda para reintentar con seguridad.`);
          }
          state.targetPlaylistId = found;
        }
      }
      state.createState = 'created';
      this.db
        .prepare('INSERT OR REPLACE INTO playlist_map(target_user_id,source_playlist_id,target_playlist_id,created_at) VALUES (?,?,?,?)')
        .run(job.target_user_id, sourceId, state.targetPlaylistId, now());
      this.saveUnit(jobId, u, state);
      log('info', `Playlist "${pl.name}" lista en destino`);
    }

    // 2) Reconciliar: cuántos elementos hay realmente en destino (cubre cortes entre escritura y checkpoint)
    const current = await api.playlistItems(state.targetPlaylistId!);
    const L = current.items.length;
    const prefixMismatch = current.items.findIndex((e, i) => e.uri !== uris[i]);
    if (L > uris.length || (state.createState === 'reused' && prefixMismatch !== -1)) {
      this.saveUnit(jobId, u, state, {
        status: 'conflict',
        detail: 'La playlist en destino tiene contenido distinto al del origen (fue modificada). No se modificó; revisa manualmente.',
      });
      log('warn', `"${pl.name}": conflicto, no se toca`);
      return;
    }
    state.confirmed = L;
    this.saveUnit(jobId, u, state, { done: L });

    // 3) Añadir en lotes de 100, en orden. Los duplicados intencionales se conservan porque se copia por posición.
    while (state.confirmed < uris.length) {
      this.checkPause(jobId);
      const batch = uris.slice(state.confirmed, state.confirmed + LIMITS.playlistAddMax);
      try {
        await api.addItems(state.targetPlaylistId!, batch);
      } catch (e) {
        if (!(e instanceof UncertainWriteError)) throw e;
        log('warn', `"${pl.name}": respuesta ambigua al añadir; reconciliando`);
        const after = (await api.playlistItems(state.targetPlaylistId!)).items.length;
        if (after === state.confirmed + batch.length) {
          /* se aplicó */
        } else if (after === state.confirmed) {
          continue; // no se aplicó: es seguro reintentar
        } else {
          this.saveUnit(jobId, u, state, { status: 'conflict', detail: `Resultado ambiguo: se esperaban ${state.confirmed} o ${state.confirmed + batch.length} elementos y hay ${after}.` });
          return;
        }
      }
      state.confirmed += batch.length;
      this.saveUnit(jobId, u, state, { done: state.confirmed });
    }
    this.saveUnit(jobId, u, state, { status: 'done', detail: null });
  }

  private async findUncertainCreated(api: SpotifyApi, name: string, preExisting: string[], targetUserId: string): Promise<string | null | 'ambiguous'> {
    const mappedIds = new Set(
      (this.db.prepare('SELECT target_playlist_id FROM playlist_map WHERE target_user_id=?').all(targetUserId) as { target_playlist_id: string }[])
        .map((r) => r.target_playlist_id),
    );
    const pre = new Set(preExisting);
    const all = await api.myPlaylists();
    const cands = all.items.filter((p: any) => p.name === name && p.owner?.id === targetUserId && !pre.has(p.id) && !mappedIds.has(p.id));
    if (cands.length === 0) return null;
    if (cands.length > 1) return 'ambiguous';
    return cands[0].id;
  }

  // ---------------- Biblioteca ----------------

  private async runLibrary(
    jobId: string, u: UnitRow, snap: LibrarySnapshot, opts: TransferOptions, api: SpotifyApi, dry: boolean,
    log: (l: 'info' | 'warn' | 'error', m: string) => void,
  ) {
    const kind = u.unit_key.slice('library:'.length) as LibraryKind;
    const state = JSON.parse(u.state_json) as LibraryUnitState;
    const all = kind === 'follow_playlists'
      ? snap.playlists.filter((p) => opts.followPlaylistIds.includes(p.id)).map((p) => p.uri)
      : libraryUris(snap, kind);
    this.saveUnit(jobId, u, state, { status: 'running' });

    // 1) Qué falta realmente en destino (no duplicar, sincronización incremental)
    if (!state.filtered) {
      const has = await api.libraryContains(all);
      state.pending = all.filter((_, i) => !has[i]);
      state.filtered = true;
      state.confirmed = 0;
      this.saveUnit(jobId, u, state, { skipped: all.length - state.pending.length, done: 0 });
    }
    const pending = state.pending!;

    if (dry) {
      this.saveUnit(jobId, u, state, {
        status: 'done', done: pending.length,
        detail: `Se guardarían ${pending.length}; ${u.skipped} ya existen en destino`,
      });
      return;
    }

    const size = kind === 'tracks' && opts.likedOrder === 'exact' ? 1 : LIMITS.libraryMax;
    while (state.confirmed < pending.length) {
      this.checkPause(jobId);
      const batch = pending.slice(state.confirmed, state.confirmed + size);
      try {
        await api.saveToLibrary(batch); // idempotente: repetirlo no crea duplicados
      } catch (e) {
        if (e instanceof ApiError && e.status === 400 && kind === 'artists') {
          state.unsupported = true;
          this.saveUnit(jobId, u, state, {
            status: 'error', errors: pending.length - state.confirmed,
            detail: 'Spotify rechazó seguir artistas mediante PUT /me/library (la documentación actual no lista URIs de artista). Síguelos manualmente usando el CSV del respaldo.',
          });
          log('error', 'Seguir artistas no está admitido por la API actual');
          return;
        }
        throw e;
      }
      state.confirmed += batch.length;
      this.saveUnit(jobId, u, state, { done: state.confirmed });
    }
    this.saveUnit(jobId, u, state, { status: 'done', detail: null });
  }
}
