import { useState } from 'react';
import type { Shared } from '../App';
import { api, type Job } from '../api';
import { Badge, Card, fmtDate, Notice, Progress, Stat, usePoll } from '../ui';
import { launchJob, type Opts } from './Transfer';

const ACTIVE = ['running', 'verifying'];

export function JobView({ s, jobId }: { s: Shared; jobId: string }) {
  const [job, setJob] = useState<Job | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const load = () => api.get<Job & { options: Opts }>(`/api/jobs/${jobId}`).then(setJob).catch((e) => setErr(e.message));
  usePoll(load, 1000, !job || job.running || ACTIVE.includes(job.status));

  if (!job) return <p>Cargando…</p>;
  const c = job.counters;
  const processed = c.done + c.skipped + c.errors;
  const canResume = ['paused', 'interrupted', 'planned'].includes(job.status) && !job.running;
  const act = async (fn: () => Promise<unknown>) => {
    setErr(null);
    try {
      await fn();
      setTimeout(load, 300);
    } catch (e) {
      setErr((e as Error).message);
    }
  };
  const realFromDry = async () => {
    if (!confirm('Se escribirá en la cuenta DESTINO con las mismas opciones. ¿Continuar?')) return;
    act(async () => s.go('job', await launchJob(job.backup_id, (job as any).options, false)));
  };

  return (
    <>
      <div className="title-row">
        <h1>{job.dry_run ? 'Vista previa (simulación)' : 'Transferencia'}</h1>
        <Badge status={job.status} />
      </div>
      <p className="muted small">Trabajo {job.id} · creado {fmtDate(job.created_at)}</p>
      {job.dry_run ? <Notice kind="info">Simulación: no se ha escrito nada en Spotify. Los números indican lo que se haría.</Notice> : null}
      {err && <Notice kind="error">{err}</Notice>}
      {job.error && <Notice kind="warn">{job.error}</Notice>}

      <Card>
        <Progress value={processed} total={c.total} label="Progreso de la transferencia" />
        <div className="stats" aria-live="polite">
          <Stat label={job.dry_run ? 'Se transferirían' : 'Transferidos'} value={c.done} tone="ok" />
          <Stat label="Omitidos (ya existían / no transferibles)" value={c.skipped} />
          <Stat label="Errores" value={c.errors} tone={c.errors ? 'bad' : undefined} />
          <Stat label="Total" value={c.total} />
        </div>
        <div className="row">
          {(job.running || ACTIVE.includes(job.status)) && <button className="btn" onClick={() => act(() => api.post(`/api/jobs/${jobId}/pause`))}>⏸ Pausar</button>}
          {canResume && <button className="btn primary" onClick={() => act(() => api.post(`/api/jobs/${jobId}/start`))}>▶ {job.status === 'planned' ? 'Iniciar' : 'Reanudar'}</button>}
          {job.dry_run && job.status === 'completed' ? <button className="btn primary" onClick={realFromDry}>Transferir de verdad</button> : null}
          <a className="btn ghost" href={`/api/jobs/${jobId}/report`}>⬇ Reporte (HTML)</a>
          <a className="btn ghost" href={`/api/jobs/${jobId}/report?format=json`}>⬇ Reporte (JSON)</a>
        </div>
      </Card>

      <Card title="Detalle">
        <div className="table-wrap">
          <table>
            <thead><tr><th>Elemento</th><th>Estado</th><th className="num">Hechos</th><th className="num">Omitidos</th><th className="num">Errores</th><th className="num">Total</th><th>Nota</th></tr></thead>
            <tbody>
              {job.units.map((u) => (
                <tr key={u.unit_key}>
                  <td>{u.title}</td><td><Badge status={u.status} /></td>
                  <td className="num">{u.done}</td><td className="num">{u.skipped}</td><td className="num">{u.errors}</td><td className="num">{u.total}</td>
                  <td className="small">{u.detail}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      {job.verification && <Verification v={job.verification} />}

      <Card title="Registro">
        <ul className="events">
          {job.events.map((e, i) => <li key={i} className={`ev-${e.level}`}><span className="muted mono small">{new Date(e.ts).toLocaleTimeString('es-MX')}</span> {e.message}</li>)}
        </ul>
      </Card>
    </>
  );
}

function Verification({ v }: { v: any }) {
  return (
    <Card title="Verificación contra Spotify">
      <Notice kind={v.ok ? 'ok' : 'warn'}>
        {v.ok ? 'Se volvió a consultar Spotify: todo coincide (cantidades, identificadores y orden).' : 'Se encontraron diferencias. Revisa la tabla y el reporte.'}
      </Notice>
      <div className="table-wrap">
        <table>
          <thead><tr><th>Playlist</th><th className="num">Esperados</th><th className="num">En destino</th><th>Orden</th><th className="num">Faltan</th><th className="num">Duplicados</th><th className="num">No transferibles</th></tr></thead>
          <tbody>
            {v.playlists.map((p: any) => (
              <tr key={p.source_id}>
                <td>{p.name}</td><td className="num">{p.expected}</td><td className="num">{p.actual}</td>
                <td>{p.order_ok ? '✓' : `✗ (pos. ${(p.first_mismatch_position ?? 0) + 1})`}</td>
                <td className="num">{p.missing.length}</td><td className="num">{p.unintended_duplicates.length}</td><td className="num">{p.not_transferable}</td>
              </tr>
            ))}
            {v.library.map((l: any) => (
              <tr key={l.kind}>
                <td>{{ tracks: 'Me gusta', albums: 'Álbumes', artists: 'Artistas', follow_playlists: 'Playlists seguidas' }[l.kind as string]}</td>
                <td className="num">{l.expected}</td><td className="num">{l.present}</td><td>—</td><td className="num">{l.missing.length}</td><td className="num">—</td><td className="num">—</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  );
}
