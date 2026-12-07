import { describe, expect, it } from 'vitest';
import { takeInventory } from '../src/inventory.js';
import { TransferEngine } from '../src/transfer/engine.js';
import { createJob, DEFAULT_OPTIONS } from '../src/transfer/plan.js';
import { uris } from './fakeSpotify.js';
import { connect, inventoryAndBackup, jobOf, runTransfer, setup } from './helpers.js';

function base(opts: Parameters<typeof setup>[0] = {}) {
  const ctx = setup(opts);
  ctx.fake.addUser('origen');
  ctx.fake.addUser('destino');
  connect(ctx, 'source', 'origen');
  connect(ctx, 'target', 'destino');
  return ctx;
}
const only = (ids: string[]) => ({ playlistIds: ids, savedTracks: false, savedAlbums: false, followedArtists: false });
const destPlaylists = (ctx: ReturnType<typeof base>) => [...ctx.fake.playlists.values()].filter((p) => p.owner === 'destino');

describe('Paginación incompleta', () => {
  it('reintenta una página vacía inesperada y completa el inventario', async () => {
    const ctx = base();
    ctx.fake.users.get('origen')!.savedTracks = uris('T', 120).map((uri) => ({ uri, added_at: '2024-01-01T00:00:00Z' }));
    ctx.fake.emptyPages.set('origen:tracks@50', 1);
    const snap = await takeInventory(ctx.accounts.api('source'));
    expect(snap.saved_tracks.length).toBe(120);
    expect(snap.issues).toEqual([]);
  });
  it('si la página sigue vacía, marca el inventario como incompleto', async () => {
    const ctx = base();
    ctx.fake.users.get('origen')!.savedTracks = uris('T', 120).map((uri) => ({ uri, added_at: '2024-01-01T00:00:00Z' }));
    ctx.fake.emptyPages.set('origen:tracks@50', 10);
    const snap = await takeInventory(ctx.accounts.api('source'));
    expect(snap.completeness.saved_tracks).toEqual({ expected: 120, got: 50 });
    expect(snap.issues[0].scope).toBe('saved_tracks');
  });
});

describe('Tokens caducados', () => {
  it('renueva el token a mitad de la transferencia y continúa', async () => {
    const ctx = base();
    const pl = ctx.fake.addPlaylist('origen', 'Larga', uris('X', 350));
    const { backupId } = await inventoryAndBackup(ctx);
    let n = 0;
    ctx.fake.fault((m, p) => {
      if (m === 'POST' && p.endsWith('/items') && ++n === 2) ctx.fake.expireTokensOf('destino');
      return false;
    }, { kind: 'network-before' });
    const jobId = await runTransfer(ctx, backupId, only([pl.id]));
    expect(jobOf(ctx.db, jobId).status).toBe('completed');
    expect(destPlaylists(ctx)[0].items.length).toBe(350);
  });
  it('si el refresh token es inválido, pausa y pide reconectar', async () => {
    const ctx = base();
    const pl = ctx.fake.addPlaylist('origen', 'P', uris('X', 10));
    const { backupId } = await inventoryAndBackup(ctx);
    ctx.fake.expireTokensOf('destino');
    ctx.fake.refreshTokens.clear();
    const jobId = await runTransfer(ctx, backupId, only([pl.id]));
    const job = jobOf(ctx.db, jobId);
    expect(job.status).toBe('paused');
    expect(job.error).toMatch(/renovar/);
  });
});

describe('Límites de peticiones (429)', () => {
  it('respeta Retry-After y continúa', async () => {
    const waits: number[] = [];
    const ctx = base({ sleep: async (ms) => void waits.push(ms) });
    const pl = ctx.fake.addPlaylist('origen', 'P', uris('X', 250));
    const { backupId } = await inventoryAndBackup(ctx);
    ctx.fake.fault((m, p) => m === 'POST' && p.endsWith('/items'), { kind: 'status-before', status: 429, retryAfter: 3 }, 2);
    const jobId = await runTransfer(ctx, backupId, only([pl.id]));
    expect(jobOf(ctx.db, jobId).status).toBe('completed');
    expect(waits.filter((w) => w >= 3000).length).toBe(2);
    expect(destPlaylists(ctx)[0].items.length).toBe(250);
  });
  it('si Spotify pide esperar demasiado, pausa y luego se reanuda sin duplicar', async () => {
    const ctx = base();
    const pl = ctx.fake.addPlaylist('origen', 'P', uris('X', 250));
    const { backupId } = await inventoryAndBackup(ctx);
    let calls = 0;
    ctx.fake.fault((m, p) => m === 'POST' && p.endsWith('/items') && ++calls === 2, { kind: 'status-before', status: 429, retryAfter: 86400 });
    const jobId = await runTransfer(ctx, backupId, only([pl.id]));
    expect(jobOf(ctx.db, jobId).status).toBe('paused');
    expect(destPlaylists(ctx)[0].items.length).toBe(100);
    await ctx.engine.start(jobId);
    expect(jobOf(ctx.db, jobId).status).toBe('completed');
    expect(destPlaylists(ctx)[0].items.map((i) => i.uri)).toEqual(uris('X', 250));
  });
  it('reintenta errores 5xx en lecturas con backoff', async () => {
    const ctx = base();
    ctx.fake.fault((m, p) => m === 'GET' && p === '/me/tracks', { kind: 'status-before', status: 503 }, 3);
    const snap = await takeInventory(ctx.accounts.api('source'));
    expect(snap.issues).toEqual([]);
  });
});

describe('Respuestas ambiguas tras una escritura', () => {
  it('añadir: se aplicó pero se perdió la respuesta -> no duplica', async () => {
    const ctx = base();
    const pl = ctx.fake.addPlaylist('origen', 'P', uris('X', 230));
    const { backupId } = await inventoryAndBackup(ctx);
    ctx.fake.fault((m, p) => m === 'POST' && p.endsWith('/items'), { kind: 'network-after' });
    ctx.fake.fault((m, p) => m === 'POST' && p.endsWith('/items'), { kind: 'status-after', status: 502 });
    const jobId = await runTransfer(ctx, backupId, only([pl.id]));
    expect(jobOf(ctx.db, jobId).verification.ok).toBe(true);
    expect(destPlaylists(ctx)[0].items.map((i) => i.uri)).toEqual(uris('X', 230));
  });
  it('añadir: no llegó al servidor -> reintenta tras reconciliar', async () => {
    const ctx = base();
    const pl = ctx.fake.addPlaylist('origen', 'P', uris('X', 150));
    const { backupId } = await inventoryAndBackup(ctx);
    ctx.fake.fault((m, p) => m === 'POST' && p.endsWith('/items'), { kind: 'network-before' });
    const jobId = await runTransfer(ctx, backupId, only([pl.id]));
    expect(jobOf(ctx.db, jobId).verification.ok).toBe(true);
    expect(destPlaylists(ctx)[0].items.length).toBe(150);
  });
  it('crear playlist: respuesta perdida -> adopta la creada, no crea otra', async () => {
    const ctx = base();
    const pl = ctx.fake.addPlaylist('origen', 'Única', uris('X', 5));
    const { backupId } = await inventoryAndBackup(ctx);
    ctx.fake.fault((m, p) => m === 'POST' && p === '/me/playlists', { kind: 'network-after' });
    const jobId = await runTransfer(ctx, backupId, only([pl.id]));
    expect(jobOf(ctx.db, jobId).status).toBe('completed');
    expect(destPlaylists(ctx).length).toBe(1);
  });
});

describe('Interrupciones y reanudación', () => {
  it('corte del proceso justo después de escribir: al reanudar no duplica', async () => {
    let checkpoints = 0;
    let crashAt = 6;
    const ctx = base({
      hooks: {
        beforeCheckpoint: () => {
          if (++checkpoints === crashAt) throw new Error('CORTE SIMULADO');
        },
      },
    });
    const pl1 = ctx.fake.addPlaylist('origen', 'Uno', uris('A', 420));
    const pl2 = ctx.fake.addPlaylist('origen', 'Dos', uris('B', 90));
    ctx.fake.users.get('origen')!.savedTracks = uris('L', 130).map((uri) => ({ uri, added_at: '2024-01-01T00:00:00Z' }));
    const { backupId } = await inventoryAndBackup(ctx);
    const jobId = await runTransfer(ctx, backupId, { playlistIds: [pl1.id, pl2.id], savedAlbums: false, followedArtists: false });
    expect(jobOf(ctx.db, jobId).status).toBe('interrupted');

    // "Reinicio" de la app: nuevo motor sobre la misma base de datos
    crashAt = -1;
    const engine2 = new TransferEngine(ctx.db, () => ctx.accounts.api('target'), () => 'origen');
    engine2.recoverInterrupted();
    await engine2.start(jobId);
    const job = jobOf(ctx.db, jobId);
    expect(job.status).toBe('completed');
    expect(job.verification.ok).toBe(true);
    expect(destPlaylists(ctx).map((p) => p.items.length).sort()).toEqual([420, 90].sort());
  });

  it('corte entre crear la playlist y guardar el checkpoint: no la recrea', async () => {
    let crash = true;
    const ctx = base({
      hooks: {
        beforeCheckpoint: (_j, _u) => {
          // el 3.er checkpoint de la unidad ocurre justo tras crear la playlist
          if (crash && destPlaylists(ctx).length === 1) {
            crash = false;
            throw new Error('CORTE');
          }
        },
      },
    });
    const pl = ctx.fake.addPlaylist('origen', 'Nueva', uris('A', 40));
    const { backupId } = await inventoryAndBackup(ctx);
    const jobId = await runTransfer(ctx, backupId, only([pl.id]));
    expect(jobOf(ctx.db, jobId).status).toBe('interrupted');
    await ctx.engine.start(jobId);
    expect(jobOf(ctx.db, jobId).status).toBe('completed');
    expect(destPlaylists(ctx).length).toBe(1);
    expect(destPlaylists(ctx)[0].items.length).toBe(40);
  });

  it('pausa a petición del usuario y reanuda', async () => {
    const ctx = base();
    const pl = ctx.fake.addPlaylist('origen', 'P', uris('A', 1000));
    const { backupId } = await inventoryAndBackup(ctx);
    let adds = 0;
    let jobId = '';
    ctx.fake.fault((m, p) => {
      if (m === 'POST' && p.endsWith('/items') && ++adds === 3) ctx.engine.requestPause(jobId);
      return false;
    }, { kind: 'network-before' });
    const snap = (await inventoryAndBackup(ctx)).snap;
    jobId = createJob(ctx.db, { snap, backupId, sourceUserId: 'origen', targetUserId: 'destino', options: { ...DEFAULT_OPTIONS, dryRun: false, ...only([pl.id]) } });
    await ctx.engine.start(jobId);
    expect(jobOf(ctx.db, jobId).status).toBe('paused');
    const partial = destPlaylists(ctx)[0].items.length;
    expect(partial).toBeGreaterThan(0);
    expect(partial).toBeLessThan(1000);
    await ctx.engine.start(jobId);
    expect(jobOf(ctx.db, jobId).status).toBe('completed');
    expect(destPlaylists(ctx)[0].items.map((i) => i.uri)).toEqual(uris('A', 1000));
  });
});

describe('Sesiones invertidas y misma cuenta', () => {
  it('si se invierten las cuentas después de planificar, no escribe nada', async () => {
    const ctx = base();
    const pl = ctx.fake.addPlaylist('origen', 'P', uris('A', 10));
    const { snap, backupId } = await inventoryAndBackup(ctx);
    const jobId = createJob(ctx.db, { snap, backupId, sourceUserId: 'origen', targetUserId: 'destino', options: { ...DEFAULT_OPTIONS, dryRun: false, ...only([pl.id]) } });
    ctx.accounts.swapRoles();
    const writes = ctx.fake.writes;
    await ctx.engine.start(jobId);
    const job = jobOf(ctx.db, jobId);
    expect(job.status).toBe('paused');
    expect(job.error).toMatch(/no es la misma/);
    expect(ctx.fake.writes).toBe(writes);
  });
  it('rechaza un trabajo cuyo destino es la cuenta del respaldo', async () => {
    const ctx = base();
    const { snap, backupId } = await inventoryAndBackup(ctx);
    expect(() => createJob(ctx.db, { snap, backupId, sourceUserId: null, targetUserId: 'origen', options: DEFAULT_OPTIONS })).toThrow(/invertidas/);
  });
  it('detecta la misma cuenta al conectar por OAuth (PKCE)', async () => {
    const ctx = setup();
    ctx.fake.addUser('yo');
    const url = new URL(ctx.accounts.startLogin('source'));
    expect(url.searchParams.get('code_challenge_method')).toBe('S256');
    expect(url.searchParams.get('redirect_uri')).toBe('http://127.0.0.1:8888/callback');
    await ctx.accounts.handleCallback('code_yo', url.searchParams.get('state')!);
    const url2 = new URL(ctx.accounts.startLogin('target'));
    await expect(ctx.accounts.handleCallback('code_yo', url2.searchParams.get('state')!)).rejects.toThrow(/cuentas distintas/);
    expect(ctx.accounts.get('target')).toBeUndefined();
  });
  it('rechaza un state OAuth desconocido', async () => {
    const ctx = setup();
    await expect(ctx.accounts.handleCallback('x', 'falso')).rejects.toThrow(/desconocida/);
  });
});
