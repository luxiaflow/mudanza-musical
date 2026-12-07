import type { DB } from './db.js';
import type { JobRow, UnitRow } from './transfer/engine.js';
import type { Verification } from './transfer/verify.js';

const esc = (s: unknown) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

export function jobCounters(units: UnitRow[]) {
  return units.reduce(
    (a, u) => ({ total: a.total + u.total, done: a.done + u.done, skipped: a.skipped + u.skipped, errors: a.errors + u.errors }),
    { total: 0, done: 0, skipped: 0, errors: 0 },
  );
}

export function buildReport(db: DB, job: JobRow, units: UnitRow[]) {
  const events = db.prepare('SELECT ts, level, message FROM events WHERE job_id=? ORDER BY id').all(job.id) as any[];
  return {
    generated_at: new Date().toISOString(),
    job: { ...job, options: JSON.parse(job.options_json), options_json: undefined, state_json: undefined, verification_json: undefined },
    counters: jobCounters(units),
    units: units.map((u) => ({ ...u, state_json: undefined })),
    verification: job.verification_json ? (JSON.parse(job.verification_json) as Verification) : null,
    events,
  };
}

const STATUS_ES: Record<string, string> = {
  planned: 'Planificado', running: 'En curso', paused: 'Pausado', interrupted: 'Interrumpido', verifying: 'Verificando',
  completed: 'Completado', completed_with_errors: 'Completado con diferencias', failed: 'Fallido', done: 'Hecho',
  pending: 'Pendiente', error: 'Error', conflict: 'Conflicto',
};

export function reportHtml(r: ReturnType<typeof buildReport>) {
  const v = r.verification;
  const rows = r.units
    .map((u) => `<tr><td>${esc(u.title)}</td><td>${esc(STATUS_ES[u.status] ?? u.status)}</td><td>${u.total}</td><td>${u.done}</td><td>${u.skipped}</td><td>${u.errors}</td><td>${esc(u.detail)}</td></tr>`)
    .join('');
  const vpl = (v?.playlists ?? [])
    .map((p) => `<tr><td>${esc(p.name)}</td><td>${p.expected}</td><td>${p.actual}</td><td>${p.order_ok ? 'Sí' : 'No'}</td><td>${p.missing.length}</td><td>${p.unintended_duplicates.length}</td><td>${p.not_transferable}</td></tr>`)
    .join('');
  const vlib = (v?.library ?? []).map((l) => `<tr><td>${esc(l.kind)}</td><td>${l.expected}</td><td>${l.present}</td><td>${l.missing.length}</td></tr>`).join('');
  return `<!doctype html><html lang="es"><meta charset="utf-8"><title>Reporte ${esc(r.job.id)}</title>
<style>body{font-family:system-ui,sans-serif;background:#121212;color:#eee;padding:24px;max-width:1100px;margin:auto}
table{border-collapse:collapse;width:100%;margin:12px 0}td,th{border:1px solid #333;padding:6px 8px;text-align:left;font-size:14px}
th{background:#1f1f1f}.ok{color:#1ed760}.bad{color:#f3727f}small{color:#aaa}</style>
<h1>Reporte de transferencia</h1>
<p><small>Spotify Transfer (no oficial) · generado ${esc(r.generated_at)}</small></p>
<p>Trabajo <b>${esc(r.job.id)}</b> · ${r.job.dry_run ? 'SIMULACIÓN (sin escrituras)' : 'Transferencia real'} · Estado: <b>${esc(STATUS_ES[r.job.status] ?? r.job.status)}</b></p>
${r.job.error ? `<p class="bad">${esc(r.job.error)}</p>` : ''}
<p>Total: ${r.counters.total} · Hechos: ${r.counters.done} · Omitidos: ${r.counters.skipped} · Errores: ${r.counters.errors}</p>
<h2>Unidades</h2><table><tr><th>Elemento</th><th>Estado</th><th>Total</th><th>Hechos</th><th>Omitidos</th><th>Errores</th><th>Detalle</th></tr>${rows}</table>
${v ? `<h2>Verificación contra Spotify <span class="${v.ok ? 'ok' : 'bad'}">${v.ok ? '✔ sin diferencias' : '✖ con diferencias'}</span></h2>
<table><tr><th>Playlist</th><th>Esperados</th><th>En destino</th><th>Orden correcto</th><th>Faltan</th><th>Duplicados involuntarios</th><th>No transferibles</th></tr>${vpl}</table>
<table><tr><th>Biblioteca</th><th>Esperados</th><th>Presentes</th><th>Faltan</th></tr>${vlib}</table>` : '<p>Sin verificación (simulación o trabajo no terminado).</p>'}
<h2>Registro</h2><table>${r.events.map((e: any) => `<tr><td>${esc(e.ts)}</td><td>${esc(e.level)}</td><td>${esc(e.message)}</td></tr>`).join('')}</table>
</html>`;
}
