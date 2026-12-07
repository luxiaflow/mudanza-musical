import fs from 'node:fs';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { importBackup, loadBackup, snapshotToCsv, validateSnapshot } from '../src/backup.js';
import { TokenCipher } from '../src/crypto.js';
import { uris } from './fakeSpotify.js';
import { connect, inventoryAndBackup, setup } from './helpers.js';

process.env.NODE_ENV = 'test';

describe('Respaldos', () => {
  it('exporta JSON y CSV y se puede importar en otra instalación', async () => {
    const ctx = setup();
    ctx.fake.addUser('origen');
    connect(ctx, 'source', 'origen');
    ctx.fake.addPlaylist('origen', '=Fórmula, "rara"', uris('P', 3));
    ctx.fake.users.get('origen')!.savedTracks = uris('T', 5).map((uri) => ({ uri, added_at: '2024-01-01T00:00:00Z' }));
    const { snap, backupId } = await inventoryAndBackup(ctx);
    const row = ctx.db.prepare('SELECT * FROM backups WHERE id=?').get(backupId) as any;
    expect(fs.existsSync(row.json_path) && fs.existsSync(row.csv_path)).toBe(true);
    const csv = fs.readFileSync(row.csv_path, 'utf8');
    expect(csv).toContain(`"'=Fórmula, ""rara"""`); // sin inyección de fórmulas
    expect(csv.split('\r\n').length).toBe(1 + 3 + 5 + 1);

    const other = setup();
    const imported = importBackup(other.db, other.backupDir, fs.readFileSync(row.json_path, 'utf8'));
    expect(loadBackup(other.db, imported.id)).toEqual(snap);
    expect(snapshotToCsv(snap)).toBe(csv);
  });

  it('rechaza respaldos inválidos o manipulados', () => {
    const ctx = setup();
    expect(() => importBackup(ctx.db, ctx.backupDir, 'no es json')).toThrow(/JSON/);
    expect(validateSnapshot({ format: 'x' }).length).toBeGreaterThan(0);
    const bad = { format: 'spotify-transfer-backup', version: 1, playlists: [], saved_tracks: [{ uri: 'javascript:alert(1)' }], saved_albums: [], followed_artists: [], issues: [] };
    expect(() => importBackup(ctx.db, ctx.backupDir, JSON.stringify(bad))).toThrow(/URI inválida/);
  });
});

describe('Cifrado de tokens', () => {
  it('no guarda tokens en claro y detecta manipulación', () => {
    const c = new TokenCipher(Buffer.alloc(32, 1));
    const enc = c.encrypt('secreto-token');
    expect(enc).not.toContain('secreto');
    expect(c.decrypt(enc)).toBe('secreto-token');
    const parts = enc.split('.');
    parts[2] = Buffer.from('otro').toString('base64');
    expect(() => c.decrypt(parts.join('.'))).toThrow();
  });
});

describe('API HTTP local', () => {
  const app = () => {
    const ctx = setup();
    return { ctx, app: createApp({ db: ctx.db, accounts: ctx.accounts, engine: ctx.engine, backupDir: ctx.backupDir }) };
  };
  it('exige cabecera anti-CSRF en escrituras', async () => {
    const { app: a } = app();
    await request(a).put('/api/config').send({ client_id: 'x' }).expect(403);
    await request(a).get('/api/health').expect(200);
  });
  it('valida el Client ID y no lo expone completo', async () => {
    const { app: a } = app();
    await request(a).put('/api/config').set('X-Requested-With', 'spotify-transfer').send({ client_id: 'abc' }).expect(400);
    await request(a).put('/api/config').set('X-Requested-With', 'spotify-transfer').send({ client_id: 'ffffffffffffffffffffffffffffffff' }).expect(200);
    const r = await request(a).get('/api/config').expect(200);
    expect(r.body.client_id_hint).toBe('ffff…ffff');
    expect(JSON.stringify(r.body)).not.toContain('ffffffffffffffff');
  });
  it('flujo completo por HTTP: simulación de un trabajo', async () => {
    const { ctx, app: a } = app();
    ctx.fake.addUser('origen');
    ctx.fake.addUser('destino');
    connect(ctx, 'source', 'origen');
    connect(ctx, 'target', 'destino');
    ctx.fake.users.get('origen')!.savedTracks = uris('T', 60).map((uri) => ({ uri, added_at: '2024-01-01T00:00:00Z' }));
    const H = { 'X-Requested-With': 'spotify-transfer' };
    const acc = await request(a).get('/api/accounts').expect(200);
    expect(acc.body.source.user_id).toBe('origen');
    expect(JSON.stringify(acc.body)).not.toMatch(/tok_|ref_/); // los tokens nunca salen del backend
    await request(a).post('/api/inventory').set(H).expect(202);
    let inv: any;
    for (let i = 0; i < 50; i++) {
      inv = (await request(a).get('/api/inventory')).body;
      if (!inv.running) break;
      await new Promise((r) => setTimeout(r, 20));
    }
    expect(inv.error).toBeUndefined();
    const job = await request(a).post('/api/jobs').set(H).send({ backupId: inv.backupId, options: { dryRun: true, savedAlbums: false, followedArtists: false } }).expect(200);
    await request(a).post(`/api/jobs/${job.body.id}/start`).set(H).expect(202);
    await ctx.engine.wait(job.body.id);
    const st = await request(a).get(`/api/jobs/${job.body.id}`).expect(200);
    expect(st.body.status).toBe('completed');
    expect(st.body.counters.done).toBe(60);
    const rep = await request(a).get(`/api/jobs/${job.body.id}/report`).expect(200);
    expect(rep.text).toContain('SIMULACIÓN');
  });
});
