import { describe, expect, it } from 'vitest';
import { createJob, DEFAULT_OPTIONS } from '../src/transfer/plan.js';
import { uris } from './fakeSpotify.js';
import { connect, inventoryAndBackup, jobOf, runTransfer, setup, type Ctx } from './helpers.js';

function twoAccounts() {
  const ctx = setup();
  ctx.fake.addUser('origen', 'Cuenta Gratis');
  ctx.fake.addUser('destino', 'Cuenta Premium');
  connect(ctx, 'source', 'origen');
  connect(ctx, 'target', 'destino');
  return ctx;
}

function seedLibrary(ctx: Ctx, n: number, playlists: number[] = []) {
  const src = ctx.fake.users.get('origen')!;
  // Spotify devuelve "Me gusta" de la más reciente a la más antigua
  src.savedTracks = uris('L', n).map((uri, i) => ({ uri, added_at: new Date(Date.UTC(2024, 0, 1) + (n - i) * 60000).toISOString() }));
  playlists.forEach((size, k) => ctx.fake.addPlaylist('origen', `Playlist ${k}`, uris(`P${k}`, size)));
}

const allPlaylistIds = (snap: any) => snap.playlists.filter((p: any) => p.relation !== 'followed').map((p: any) => p.id);

describe('Volumen', () => {
  for (const n of [0, 1200, 3000, 10000]) {
    it(`transfiere y verifica ${n} canciones guardadas + playlists`, async () => {
      const ctx = twoAccounts();
      seedLibrary(ctx, n, n ? [Math.min(n, 250), 1] : []);
      const { snap, backupId } = await inventoryAndBackup(ctx);
      expect(snap.saved_tracks.length).toBe(n);
      expect(snap.completeness.saved_tracks).toEqual({ expected: n, got: n });

      const jobId = await runTransfer(ctx, backupId, { playlistIds: allPlaylistIds(snap), savedAlbums: false, followedArtists: false });
      const job = jobOf(ctx.db, jobId);
      expect(job.status).toBe('completed');
      expect(job.verification.ok).toBe(true);
      const dst = ctx.fake.users.get('destino')!;
      expect(dst.savedTracks.length).toBe(n);
      // El orden visual (más reciente primero) coincide en bloques de 40
      if (n) expect(dst.savedTracks[0].uri).toBe(ctx.fake.users.get('origen')!.savedTracks[0].uri);
    });
  }
});

describe('Biblioteca vacía', () => {
  it('sin nada seleccionado no crea trabajo', async () => {
    const ctx = twoAccounts();
    const { snap, backupId } = await inventoryAndBackup(ctx);
    expect(snap.playlists).toEqual([]);
    expect(() =>
      createJob(ctx.db, { snap, backupId, sourceUserId: 'origen', targetUserId: 'destino',
        options: { ...DEFAULT_OPTIONS, savedTracks: false, savedAlbums: false, followedArtists: false } }),
    ).toThrow(/No seleccionaste/);
  });
});

describe('Orden y duplicados', () => {
  it('conserva el orden y los duplicados intencionales de una playlist', async () => {
    const ctx = twoAccounts();
    const list = ['spotify:track:A1', 'spotify:track:B2', 'spotify:track:A1', 'spotify:track:C3', 'spotify:track:A1'];
    const pl = ctx.fake.addPlaylist('origen', 'Con repetidas', list);
    const { backupId } = await inventoryAndBackup(ctx);
    const jobId = await runTransfer(ctx, backupId, { playlistIds: [pl.id], savedTracks: false, savedAlbums: false, followedArtists: false });
    const created = [...ctx.fake.playlists.values()].find((p) => p.owner === 'destino')!;
    expect(created.items.map((i) => i.uri)).toEqual(list);
    expect(jobOf(ctx.db, jobId).verification.playlists[0].unintended_duplicates).toEqual([]);
  });

  it('modo "exact" preserva el orden exacto de Me gusta', async () => {
    const ctx = twoAccounts();
    seedLibrary(ctx, 95);
    const { backupId } = await inventoryAndBackup(ctx);
    await runTransfer(ctx, backupId, { likedOrder: 'exact', savedAlbums: false, followedArtists: false });
    expect(ctx.fake.users.get('destino')!.savedTracks.map((t) => t.uri)).toEqual(ctx.fake.users.get('origen')!.savedTracks.map((t) => t.uri));
  });

  it('playlists con nombres iguales se tratan como distintas y no toca las del destino', async () => {
    const ctx = twoAccounts();
    const a = ctx.fake.addPlaylist('origen', 'Mix', ['spotify:track:AAA']);
    const b = ctx.fake.addPlaylist('origen', 'Mix', ['spotify:track:BBB', 'spotify:track:CCC']);
    const existing = ctx.fake.addPlaylist('destino', 'Mix', ['spotify:track:ZZZ']);
    const { backupId } = await inventoryAndBackup(ctx);
    const jobId = await runTransfer(ctx, backupId, { playlistIds: [a.id, b.id], savedTracks: false, savedAlbums: false, followedArtists: false });
    expect(jobOf(ctx.db, jobId).status).toBe('completed');
    const mixes = [...ctx.fake.playlists.values()].filter((p) => p.owner === 'destino' && p.name === 'Mix');
    expect(mixes.length).toBe(3);
    expect(existing.items.map((i) => i.uri)).toEqual(['spotify:track:ZZZ']);
  });

  it('omite canciones locales y no disponibles explicando el motivo', async () => {
    const ctx = twoAccounts();
    const pl = ctx.fake.addPlaylist('origen', 'Mixta', ['spotify:track:OK1', 'spotify:local:x', 'spotify:track:GONE', 'spotify:track:OK2']);
    pl.items[1].is_local = true;
    pl.items[2].unavailable = true;
    const { snap, backupId } = await inventoryAndBackup(ctx);
    expect(snap.issues.filter((i) => i.scope === 'item').map((i) => i.reason).join(' ')).toMatch(/local.*no disponible/i);
    const jobId = await runTransfer(ctx, backupId, { playlistIds: [pl.id], savedTracks: false, savedAlbums: false, followedArtists: false });
    const job = jobOf(ctx.db, jobId);
    expect(job.status).toBe('completed');
    expect(job.verification.playlists[0].not_transferable).toBe(2);
    const created = [...ctx.fake.playlists.values()].find((p) => p.owner === 'destino')!;
    expect(created.items.map((i) => i.uri)).toEqual(['spotify:track:OK1', 'spotify:track:OK2']);
  });
});

describe('Simulación', () => {
  it('no realiza ninguna escritura', async () => {
    const ctx = twoAccounts();
    seedLibrary(ctx, 300, [120]);
    const { snap, backupId } = await inventoryAndBackup(ctx);
    const before = ctx.fake.writes;
    const jobId = await runTransfer(ctx, backupId, { dryRun: true, playlistIds: allPlaylistIds(snap) });
    expect(ctx.fake.writes).toBe(before);
    expect(jobOf(ctx.db, jobId).status).toBe('completed');
    const units = ctx.engine.units(jobId);
    expect(units.find((u) => u.unit_key === 'library:tracks')!.done).toBe(300);
    expect(units.find((u) => u.kind === 'playlist')!.detail).toMatch(/Se crearía/);
  });
});

describe('Sincronización incremental', () => {
  it('solo añade lo que falta y no recrea playlists', async () => {
    const ctx = twoAccounts();
    seedLibrary(ctx, 100, [150]);
    let { snap, backupId } = await inventoryAndBackup(ctx);
    await runTransfer(ctx, backupId, { playlistIds: allPlaylistIds(snap), savedAlbums: false, followedArtists: false });
    const created = [...ctx.fake.playlists.values()].filter((p) => p.owner === 'destino').length;

    // El origen crece
    const src = ctx.fake.users.get('origen')!;
    src.savedTracks.unshift({ uri: 'spotify:track:NEW1', added_at: new Date().toISOString() });
    const srcPl = [...ctx.fake.playlists.values()].find((p) => p.owner === 'origen')!;
    srcPl.items.push({ uri: 'spotify:track:NEW2', added_at: new Date().toISOString() });

    ({ snap, backupId } = await inventoryAndBackup(ctx));
    const writesBefore = ctx.fake.writes;
    const jobId = await runTransfer(ctx, backupId, { playlistIds: allPlaylistIds(snap), savedAlbums: false, followedArtists: false });
    const job = jobOf(ctx.db, jobId);
    expect(job.status).toBe('completed');
    expect([...ctx.fake.playlists.values()].filter((p) => p.owner === 'destino').length).toBe(created);
    expect(ctx.fake.writes - writesBefore).toBe(2); // 1 PUT /me/library + 1 POST items
    const tracksUnit = ctx.engine.units(jobId).find((u) => u.unit_key === 'library:tracks')!;
    expect(tracksUnit.skipped).toBe(100);
    expect(tracksUnit.done).toBe(1);
  });

  it('si la playlist destino fue modificada, la marca en conflicto y no la toca', async () => {
    const ctx = twoAccounts();
    const pl = ctx.fake.addPlaylist('origen', 'Base', ['spotify:track:A', 'spotify:track:B']);
    let { backupId } = await inventoryAndBackup(ctx);
    await runTransfer(ctx, backupId, { playlistIds: [pl.id], savedTracks: false, savedAlbums: false, followedArtists: false });
    const dst = [...ctx.fake.playlists.values()].find((p) => p.owner === 'destino')!;
    dst.items[0].uri = 'spotify:track:MANUAL';
    pl.items.push({ uri: 'spotify:track:C', added_at: '' });
    ({ backupId } = await inventoryAndBackup(ctx));
    const jobId = await runTransfer(ctx, backupId, { playlistIds: [pl.id], savedTracks: false, savedAlbums: false, followedArtists: false });
    expect(ctx.engine.units(jobId)[0].status).toBe('conflict');
    expect(dst.items.length).toBe(2);
    expect(jobOf(ctx.db, jobId).status).toBe('completed_with_errors');
  });
});

describe('Respaldo importado sin cuenta de origen', () => {
  it('transfiere desde un respaldo importado con el origen desconectado', async () => {
    const ctx = twoAccounts();
    seedLibrary(ctx, 50, [10]);
    const { snap, backupId } = await inventoryAndBackup(ctx);
    ctx.accounts.disconnect('source');
    const jobId = await runTransfer(ctx, backupId, { playlistIds: allPlaylistIds(snap), savedAlbums: false, followedArtists: false });
    expect(jobOf(ctx.db, jobId).verification.ok).toBe(true);
  });
});

describe('Artistas y playlists de terceros', () => {
  it('reporta claramente si Spotify no admite seguir artistas', async () => {
    const ctx = twoAccounts();
    ctx.fake.users.get('origen')!.following = uris('AR', 3, 'artist');
    const { backupId } = await inventoryAndBackup(ctx);
    const jobId = await runTransfer(ctx, backupId, { savedTracks: false, savedAlbums: false, followedArtists: true });
    const u = ctx.engine.units(jobId)[0];
    expect(u.status).toBe('error');
    expect(u.detail).toMatch(/artistas/);
    expect(jobOf(ctx.db, jobId).status).toBe('completed_with_errors');
  });

  it('sigue artistas y álbumes cuando la API lo admite', async () => {
    const ctx = twoAccounts();
    ctx.fake.rejectArtistSave = false;
    ctx.fake.users.get('origen')!.following = uris('AR', 120, 'artist');
    ctx.fake.users.get('origen')!.savedAlbums = uris('AL', 70, 'album').map((uri) => ({ uri, added_at: '2024-01-01T00:00:00Z' }));
    const { backupId } = await inventoryAndBackup(ctx);
    const jobId = await runTransfer(ctx, backupId, { savedTracks: false });
    expect(jobOf(ctx.db, jobId).verification.ok).toBe(true);
    expect(ctx.fake.users.get('destino')!.following.length).toBe(120);
  });

  it('las playlists de terceros se siguen en lugar de copiarse', async () => {
    const ctx = twoAccounts();
    ctx.fake.addUser('otro');
    const ajena = ctx.fake.addPlaylist('otro', 'Top ajeno', ['spotify:track:X']);
    ctx.fake.users.get('origen')!.followedPlaylists.push(ajena.id);
    const { snap, backupId } = await inventoryAndBackup(ctx);
    const p = snap.playlists[0];
    expect(p.relation).toBe('followed');
    expect(p.items).toBeNull();
    expect(() => createJob(ctx.db, { snap, backupId, sourceUserId: 'origen', targetUserId: 'destino', options: { ...DEFAULT_OPTIONS, playlistIds: [p.id] } }))
      .toThrow(/no es accesible/);
    const jobId = await runTransfer(ctx, backupId, { followPlaylistIds: [p.id], savedTracks: false, savedAlbums: false, followedArtists: false });
    expect(jobOf(ctx.db, jobId).verification.ok).toBe(true);
    expect(ctx.fake.users.get('destino')!.followedPlaylists).toContain(ajena.id);
  });

  it('playlists colaborativas accesibles se copian', async () => {
    const ctx = twoAccounts();
    ctx.fake.addUser('amigo');
    const colab = ctx.fake.addPlaylist('amigo', 'Colab', ['spotify:track:Q1', 'spotify:track:Q2'], { collaborative: true, public: false, collaborators: ['origen'] });
    const { snap, backupId } = await inventoryAndBackup(ctx);
    expect(snap.playlists[0].relation).toBe('collaborative');
    await runTransfer(ctx, backupId, { playlistIds: [colab.id], savedTracks: false, savedAlbums: false, followedArtists: false });
    const copy = [...ctx.fake.playlists.values()].find((p) => p.owner === 'destino')!;
    expect(copy.items.length).toBe(2);
    expect(copy.collaborative).toBe(true);
    expect(copy.public).toBe(false);
  });
});
