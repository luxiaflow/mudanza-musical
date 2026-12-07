import express, { type NextFunction, type Request, type Response } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { AccountStore, ROLES, SameAccountError, type Role } from './auth/accounts.js';
import { importBackup, listBackups, loadBackup, saveBackup } from './backup.js';
import { PORT, REDIRECT_URI } from './config.js';
import { getSetting, setSetting, type DB } from './db.js';
import { snapshotCounts, takeInventory } from './inventory.js';
import { buildReport, jobCounters, reportHtml } from './report.js';
import { createJob, DEFAULT_OPTIONS, type TransferOptions } from './transfer/plan.js';
import type { TransferEngine } from './transfer/engine.js';

export interface AppDeps {
  db: DB;
  accounts: AccountStore;
  engine: TransferEngine;
  backupDir: string;
  webDir?: string;
  port?: number;
}

type InvTask = { running: boolean; log: string[]; backupId?: string; error?: string; started_at?: string };

export function createApp(d: AppDeps) {
  const app = express();
  const port = d.port ?? PORT;
  const allowedHosts = new Set([`127.0.0.1:${port}`, `localhost:${port}`, '127.0.0.1:5173', 'localhost:5173']);
  const inventory: InvTask = { running: false, log: [] };

  app.disable('x-powered-by');

  // Seguridad: solo peticiones dirigidas a esta máquina (evita DNS rebinding)
  app.use((req, res, next) => {
    if (process.env.NODE_ENV !== 'test' && !allowedHosts.has(req.headers.host ?? '')) {
      res.status(403).send('Host no permitido');
      return;
    }
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Frame-Options', 'DENY');
    next();
  });

  // Anti-CSRF: las escrituras exigen una cabecera que un sitio externo no puede enviar sin preflight
  app.use('/api', (req, res, next) => {
    if (req.method !== 'GET' && req.headers['x-requested-with'] !== 'spotify-transfer') {
      res.status(403).json({ error: 'Petición rechazada (falta cabecera de seguridad)' });
      return;
    }
    next();
  });
  app.use(express.json({ limit: '80mb' }));

  const wrap = (fn: (req: Request, res: Response) => unknown) => (req: Request, res: Response, next: NextFunction) =>
    Promise.resolve(fn(req, res)).catch(next);
  const role = (r: string): Role => {
    if (!ROLES.includes(r as Role)) throw Object.assign(new Error('Rol inválido'), { status: 400 });
    return r as Role;
  };

  app.get('/api/health', (_req, res) => res.json({ ok: true }));

  // ---- Configuración ----
  app.get('/api/config', (_req, res) => {
    const id = getSetting(d.db, 'client_id');
    res.json({ client_id_set: !!id, client_id_hint: id ? `${id.slice(0, 4)}…${id.slice(-4)}` : null, redirect_uri: REDIRECT_URI });
  });
  app.put('/api/config', (req, res) => {
    const id = String(req.body?.client_id ?? '').trim();
    if (!/^[a-f0-9]{32}$/i.test(id)) {
      res.status(400).json({ error: 'El Client ID debe tener 32 caracteres hexadecimales (cópialo de Spotify Developer Dashboard).' });
      return;
    }
    const changed = getSetting(d.db, 'client_id') !== id;
    setSetting(d.db, 'client_id', id);
    // Los tokens de otra app no sirven con la nueva: se desconectan las cuentas
    if (changed) for (const r of ROLES) d.accounts.disconnect(r);
    res.json({ ok: true, accounts_reset: changed });
  });

  // ---- Cuentas ----
  app.get('/api/accounts', (_req, res) => res.json(d.accounts.status()));
  app.get('/api/auth/login', (req, res) => {
    try {
      res.redirect(d.accounts.startLogin(role(String(req.query.role))));
    } catch (e) {
      res.redirect('/?auth_error=' + encodeURIComponent((e as Error).message));
    }
  });
  app.get('/callback', wrap(async (req, res) => {
    const { code, state, error } = req.query as Record<string, string>;
    if (error) return res.redirect('/?auth_error=' + encodeURIComponent(error === 'access_denied' ? 'Cancelaste el permiso en Spotify.' : error));
    try {
      const r = await d.accounts.handleCallback(code, state);
      res.redirect('/?connected=' + r.role);
    } catch (e) {
      const msg = e instanceof SameAccountError ? e.message : `No se pudo conectar: ${(e as Error).message}`;
      res.redirect('/?auth_error=' + encodeURIComponent(msg));
    }
  }));
  app.post('/api/accounts/:role/disconnect', (req, res) => {
    d.accounts.disconnect(role(String(req.params.role)));
    res.json({ ok: true });
  });
  app.post('/api/accounts/swap', (_req, res) => {
    d.accounts.swapRoles();
    res.json(d.accounts.status());
  });

  // ---- Inventario (solo lectura de la cuenta origen) ----
  app.post('/api/inventory', (_req, res) => {
    if (inventory.running) return res.status(409).json({ error: 'Ya hay un inventario en curso' });
    const api = d.accounts.api('source');
    Object.assign(inventory, { running: true, log: [], backupId: undefined, error: undefined, started_at: new Date().toISOString() });
    takeInventory(api, (m) => inventory.log.push(m))
      .then((snap) => {
        inventory.backupId = saveBackup(d.db, d.backupDir, snap, 'inventory').id;
        inventory.log.push('Inventario guardado como respaldo');
      })
      .catch((e) => (inventory.error = (e as Error).message))
      .finally(() => (inventory.running = false));
    res.status(202).json({ ok: true });
  });
  app.get('/api/inventory', (_req, res) => res.json({ ...inventory, log: inventory.log.slice(-30) }));

  // ---- Respaldos ----
  app.get('/api/backups', (_req, res) =>
    res.json(listBackups(d.db).map((b) => ({ ...b, counts: JSON.parse(b.counts_json), json_path: undefined, csv_path: undefined, counts_json: undefined }))));
  app.get('/api/backups/:id', (req, res) => {
    const s = loadBackup(d.db, req.params.id);
    res.json({
      id: req.params.id, created_at: s.created_at, source: s.source, counts: snapshotCounts(s), completeness: s.completeness, issues: s.issues,
      playlists: s.playlists.map((p) => ({
        id: p.id, name: p.name, relation: p.relation, owner_name: p.owner_name, public: p.public, collaborative: p.collaborative,
        total: p.items?.length ?? p.total_reported, transferable: p.items ? p.items.filter((e) => e.uri).length : 0, items_complete: p.items_complete,
      })),
    });
  });
  app.get('/api/backups/:id/download', (req, res) => {
    const row = listBackups(d.db).find((b) => b.id === req.params.id);
    if (!row) return res.status(404).json({ error: 'No encontrado' });
    const csv = req.query.format === 'csv';
    const file = csv ? row.csv_path! : row.json_path;
    res.download(file, `spotify-respaldo-${row.id}.${csv ? 'csv' : 'json'}`);
  });
  app.post('/api/backups/import', express.text({ type: '*/*', limit: '80mb' }), (req, res) => {
    const raw = typeof req.body === 'string' ? req.body : JSON.stringify(req.body);
    const row = importBackup(d.db, d.backupDir, raw);
    res.json({ id: row.id, counts: JSON.parse(row.counts_json) });
  });

  // ---- Trabajos de transferencia ----
  app.post('/api/jobs', (req, res) => {
    const target = d.accounts.get('target');
    if (!target) return res.status(400).json({ error: 'Conecta primero la cuenta DESTINO' });
    const source = d.accounts.get('source');
    const snap = loadBackup(d.db, String(req.body?.backupId));
    const options: TransferOptions = { ...DEFAULT_OPTIONS, ...(req.body?.options ?? {}) };
    const id = createJob(d.db, { snap, backupId: String(req.body.backupId), sourceUserId: source?.user_id ?? null, targetUserId: target.user_id, options });
    res.json({ id });
  });
  app.get('/api/jobs', (_req, res) => {
    const jobs = d.db.prepare('SELECT id, created_at, updated_at, status, dry_run, backup_id, error FROM jobs ORDER BY created_at DESC LIMIT 100').all() as any[];
    res.json(jobs.map((j) => ({ ...j, counters: jobCounters(d.engine.units(j.id)) })));
  });
  app.get('/api/jobs/:id', (req, res) => {
    const job = d.engine.getJob(req.params.id);
    if (!job) return res.status(404).json({ error: 'No encontrado' });
    const units = d.engine.units(job.id).map((u) => ({ ...u, state_json: undefined }));
    const events = d.db.prepare('SELECT ts, level, message FROM events WHERE job_id=? ORDER BY id DESC LIMIT 40').all(job.id);
    res.json({
      ...job, options: JSON.parse(job.options_json), options_json: undefined, state_json: undefined,
      verification: job.verification_json ? JSON.parse(job.verification_json) : null, verification_json: undefined,
      units, counters: jobCounters(d.engine.units(job.id)), events, running: d.engine.isRunning(job.id),
    });
  });
  app.post('/api/jobs/:id/start', (req, res) => {
    d.engine.start(req.params.id).catch(() => {});
    res.status(202).json({ ok: true });
  });
  app.post('/api/jobs/:id/pause', (req, res) => {
    d.engine.requestPause(req.params.id);
    res.json({ ok: true });
  });
  app.get('/api/jobs/:id/report', (req, res) => {
    const job = d.engine.getJob(req.params.id);
    if (!job) return res.status(404).json({ error: 'No encontrado' });
    const r = buildReport(d.db, job, d.engine.units(job.id));
    if (req.query.format === 'json') {
      res.setHeader('Content-Disposition', `attachment; filename="reporte-${job.id}.json"`);
      return res.json(r);
    }
    res.setHeader('Content-Disposition', `attachment; filename="reporte-${job.id}.html"`);
    res.type('html').send(reportHtml(r));
  });

  // ---- Frontend compilado ----
  if (d.webDir && fs.existsSync(d.webDir)) {
    app.use(express.static(d.webDir));
    app.get(/^\/(?!api\/).*/, (_req, res) => res.sendFile(path.join(d.webDir!, 'index.html')));
  }

  // Errores: mensaje claro, sin trazas internas
  app.use((err: any, _req: Request, res: Response, _next: NextFunction) => {
    res.status(err.status && err.status < 600 ? err.status : 400).json({ error: err.message ?? 'Error inesperado' });
  });
  return app;
}
