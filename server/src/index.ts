import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp } from './app.js';
import { AccountStore } from './auth/accounts.js';
import { BACKUP_DIR, DATA_DIR, ensureDirs, HOST, PORT } from './config.js';
import { TokenCipher } from './crypto.js';
import { openDb } from './db.js';
import { TransferEngine } from './transfer/engine.js';

ensureDirs();
const db = openDb();
const accounts = new AccountStore(db, new TokenCipher(DATA_DIR));
const engine = new TransferEngine(db, () => accounts.api('target'), () => accounts.get('source')?.user_id ?? null);
engine.recoverInterrupted();

const here = path.dirname(fileURLToPath(import.meta.url));
const app = createApp({ db, accounts, engine, backupDir: BACKUP_DIR, webDir: path.resolve(here, '../web') });

const server = app.listen(PORT, HOST, () => {
  console.log(`\n  Spotify Transfer listo en http://${HOST}:${PORT}\n  (Solo accesible desde este equipo. Cierra esta ventana para detenerlo.)\n`);
});
server.on('error', (e: NodeJS.ErrnoException) => {
  console.error(e.code === 'EADDRINUSE' ? `El puerto ${PORT} ya está en uso. Cierra la otra instancia o cambia PORT en .env.` : e.message);
  process.exit(1);
});

const shutdown = () => {
  server.close();
  db.close();
  process.exit(0);
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
