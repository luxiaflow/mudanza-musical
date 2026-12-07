/**
 * Servidor de DEMOSTRACIÓN para capturas y pruebas manuales de la interfaz.
 * Usa el Spotify SIMULADO de las pruebas: los nombres llevan el prefijo "PRUEBA".
 * No forma parte de la app ni se usa con cuentas reales.
 *   npx tsx server/test/demo-server.ts
 */
import path from 'node:path';
import { createApp } from '../src/app.js';
import { createJob, DEFAULT_OPTIONS } from '../src/transfer/plan.js';
import { uris } from './fakeSpotify.js';
import { connect, inventoryAndBackup, setup } from './helpers.js';

const ctx = setup();
const f = ctx.fake;
f.addUser('origen', 'PRUEBA Origen (gratis)');
f.addUser('destino', 'PRUEBA Destino (Premium)');
f.addUser('amigo', 'PRUEBA Amigo');
connect(ctx, 'source', 'origen');
connect(ctx, 'target', 'destino');
f.users.get('origen')!.savedTracks = uris('L', 1240).map((uri, i) => ({ uri, added_at: new Date(Date.UTC(2025, 0, 1) - i * 3600e3).toISOString() }));
f.users.get('origen')!.savedAlbums = uris('A', 37, 'album').map((uri) => ({ uri, added_at: '2025-01-01T00:00:00Z' }));
f.users.get('origen')!.following = uris('R', 58, 'artist');
const p1 = f.addPlaylist('origen', 'PRUEBA Para correr', uris('C', 212));
f.addPlaylist('origen', 'PRUEBA Estudio', uris('E', 88));
const p3 = f.addPlaylist('origen', 'PRUEBA Viaje', ['spotify:track:V1', 'spotify:local:x', 'spotify:track:V2']);
p3.items[1].is_local = true;
f.addPlaylist('amigo', 'PRUEBA Colaborativa', uris('Q', 30), { collaborative: true, public: false, collaborators: ['origen'] });
const ajena = f.addPlaylist('amigo', 'PRUEBA Éxitos de un amigo', uris('Z', 50));
f.users.get('origen')!.followedPlaylists.push(ajena.id);

const { snap, backupId } = await inventoryAndBackup(ctx);
const ids = snap.playlists.filter((p) => p.relation !== 'followed').map((p) => p.id);
const dry = createJob(ctx.db, { snap, backupId, sourceUserId: 'origen', targetUserId: 'destino', options: { ...DEFAULT_OPTIONS, playlistIds: ids, dryRun: true } });
await ctx.engine.start(dry);
const real = createJob(ctx.db, {
  snap, backupId, sourceUserId: 'origen', targetUserId: 'destino',
  options: { ...DEFAULT_OPTIONS, playlistIds: ids, followPlaylistIds: [ajena.id], dryRun: false },
});
await ctx.engine.start(real);
void p1;

process.env.NODE_ENV = 'test';
const port = 8899;
const app = createApp({ db: ctx.db, accounts: ctx.accounts, engine: ctx.engine, backupDir: ctx.backupDir, webDir: path.resolve('dist/web'), port });
app.listen(port, '127.0.0.1', () => console.log(`DEMO (datos simulados) en http://127.0.0.1:${port}  job=${real}`));
