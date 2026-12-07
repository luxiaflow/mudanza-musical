import { useEffect, useState } from 'react';
import type { Shared } from '../App';
import { api, type BackupListItem } from '../api';
import { Card, fmtDate, Notice } from '../ui';

export function BackupsView({ s }: { s: Shared }) {
  const [list, setList] = useState<BackupListItem[]>([]);
  const [msg, setMsg] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const load = () => api.get<BackupListItem[]>('/api/backups').then(setList);
  useEffect(() => {
    load();
  }, []);

  const onFile = async (f: File | undefined) => {
    if (!f) return;
    setMsg(null);
    try {
      const r = await api.postRaw<{ id: string; counts: { saved_tracks: number; playlists: number } }>('/api/backups/import', await f.text());
      setMsg({ kind: 'ok', text: `Respaldo importado: ${r.counts.playlists} playlists y ${r.counts.saved_tracks} canciones Me gusta.` });
      s.setSelectedBackup(r.id);
      load();
    } catch (e) {
      setMsg({ kind: 'error', text: (e as Error).message });
    }
  };

  return (
    <>
      <h1>Respaldos</h1>
      <p className="lead">Cada inventario crea un respaldo fechado en la carpeta <code>data/backups</code>. Contiene solo metadatos (nombres, identificadores, orden y fechas), nunca audio.</p>
      {msg && <Notice kind={msg.kind}>{msg.text}</Notice>}
      <Card title="Importar respaldo">
        <p className="muted">Selecciona un archivo <code>biblioteca.json</code> creado por esta app. Se valida antes de aceptarlo. Después podrás transferirlo sin conectar la cuenta de origen.</p>
        <label className="btn" htmlFor="imp">Elegir archivo JSON…</label>
        <input id="imp" type="file" accept="application/json,.json" className="sr-only" onChange={(e) => onFile(e.target.files?.[0])} />
      </Card>
      <Card title={`Respaldos guardados (${list.length})`}>
        {list.length === 0 ? <p className="muted">Ninguno todavía.</p> : (
          <div className="table-wrap">
            <table>
              <thead><tr><th>Fecha</th><th>Cuenta</th><th>Origen</th><th className="num">Playlists</th><th className="num">Me gusta</th><th className="num">Álbumes</th><th>Descargar</th></tr></thead>
              <tbody>
                {list.map((b) => (
                  <tr key={b.id}>
                    <td>{fmtDate(b.created_at)}</td><td>{b.source_name}</td><td>{b.origin === 'import' ? 'Importado' : 'Inventario'}</td>
                    <td className="num">{b.counts.playlists}</td><td className="num">{b.counts.saved_tracks}</td><td className="num">{b.counts.saved_albums}</td>
                    <td className="row">
                      <a className="btn sm" href={`/api/backups/${b.id}/download?format=json`}>JSON</a>
                      <a className="btn sm ghost" href={`/api/backups/${b.id}/download?format=csv`}>CSV</a>
                    </td>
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
