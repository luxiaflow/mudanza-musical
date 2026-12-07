import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { AccountStore, type Role } from '../src/auth/accounts.js';
import { saveBackup } from '../src/backup.js';
import { TokenCipher } from '../src/crypto.js';
import { openDb, setSetting, type DB } from '../src/db.js';
import { takeInventory } from '../src/inventory.js';
import { TransferEngine, type EngineHooks } from '../src/transfer/engine.js';
import { createJob, DEFAULT_OPTIONS, type TransferOptions } from '../src/transfer/plan.js';
import { FakeSpotify } from './fakeSpotify.js';

export const noSleep = async () => {};

export function setup(opts: { hooks?: EngineHooks; sleep?: (ms: number) => Promise<void> } = {}) {
  const fake = new FakeSpotify();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'st-test-'));
  const db = openDb(path.join(dir, 'test.db'));
  setSetting(db, 'client_id', '0123456789abcdef0123456789abcdef');
  const cipher = new TokenCipher(Buffer.alloc(32, 7));
  const accounts = new AccountStore(db, cipher, { transport: fake.transport, clientMinIntervalMs: 0, sleep: opts.sleep ?? noSleep });
  const engine = new TransferEngine(db, () => accounts.api('target'), () => accounts.get('source')?.user_id ?? null, opts.hooks);
  const backupDir = path.join(dir, 'backups');
  return { fake, db, cipher, accounts, engine, backupDir, dir };
}

export type Ctx = ReturnType<typeof setup>;

/** Conecta una cuenta simulada (equivalente a completar el OAuth). */
export function connect(ctx: Ctx, role: Role, userId: string) {
  const t = ctx.fake.issueToken(userId);
  ctx.db
    .prepare(
      `INSERT OR REPLACE INTO accounts(role,user_id,display_name,access_token_enc,refresh_token_enc,expires_at,scopes,connected_at)
       VALUES (?,?,?,?,?,?,?,?)`,
    )
    .run(role, userId, userId, ctx.cipher.encrypt(t.access), ctx.cipher.encrypt(t.refresh), Date.now() + 3600_000, '', new Date().toISOString());
}

export async function inventoryAndBackup(ctx: Ctx) {
  const snap = await takeInventory(ctx.accounts.api('source'));
  const row = saveBackup(ctx.db, ctx.backupDir, snap, 'inventory');
  return { snap, backupId: row.id };
}

export async function runTransfer(ctx: Ctx, backupId: string, options: Partial<TransferOptions>) {
  const snapSource = JSON.parse(fs.readFileSync((ctx.db.prepare('SELECT json_path FROM backups WHERE id=?').get(backupId) as any).json_path, 'utf8'));
  const jobId = createJob(ctx.db, {
    snap: snapSource, backupId, sourceUserId: ctx.accounts.get('source')?.user_id ?? null,
    targetUserId: ctx.accounts.get('target')!.user_id, options: { ...DEFAULT_OPTIONS, dryRun: false, ...options },
  });
  await ctx.engine.start(jobId);
  return jobId;
}

export function jobOf(db: DB, id: string) {
  const j = db.prepare('SELECT * FROM jobs WHERE id=?').get(id) as any;
  return { ...j, verification: j.verification_json ? JSON.parse(j.verification_json) : null };
}
