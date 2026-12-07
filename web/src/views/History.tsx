import { useEffect, useState } from 'react';
import type { Shared } from '../App';
import { api, type JobListItem } from '../api';
import { Badge, Card, fmtDate } from '../ui';

export function HistoryView({ s }: { s: Shared }) {
  const [jobs, setJobs] = useState<JobListItem[] | null>(null);
  useEffect(() => {
    api.get<JobListItem[]>('/api/jobs').then(setJobs);
  }, []);
  return (
    <>
      <h1>Historial</h1>
      <Card>
        {!jobs ? <p>Cargando…</p> : jobs.length === 0 ? <p className="muted">Todavía no hay transferencias ni simulaciones.</p> : (
          <div className="table-wrap">
            <table>
              <thead><tr><th>Fecha</th><th>Tipo</th><th>Estado</th><th className="num">Hechos</th><th className="num">Omitidos</th><th className="num">Errores</th><th /></tr></thead>
              <tbody>
                {jobs.map((j) => (
                  <tr key={j.id}>
                    <td>{fmtDate(j.created_at)}</td>
                    <td>{j.dry_run ? 'Simulación' : 'Real'}</td>
                    <td><Badge status={j.status} /></td>
                    <td className="num">{j.counters.done}</td><td className="num">{j.counters.skipped}</td><td className="num">{j.counters.errors}</td>
                    <td><button className="btn sm" onClick={() => s.go('job', j.id)}>Abrir</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </>
  );
}
