import { useEffect, useState } from 'react';
import type { Shared } from '../App';
import { api, type BackupDetail, type BackupListItem } from '../api';
import { Card, fmtDate, Notice, Stat, usePoll } from '../ui';

interface InvState { running: boolean; log: string[]; backupId?: string; error?: string }

export function InventoryView({ s }: { s: Shared }) {
  const [inv, setInv] = useState<InvState | null>(null);
  const [backups, setBackups] = useState<BackupListItem[]>([]);
  const [detail, setDetail] = useState<BackupDetail | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const loadBackups = () => api.get<BackupListItem[]>('/api/backups').then(setBackups);
  useEffect(() => {
    loadBackups();
    api.get<InvState>('/api/inventory').then(setInv);
  }, []);
  useEffect(() => {
    const id = s.selectedBackup ?? backups[0]?.id;
    if (id) api.get<BackupDetail>(`/api/backups/${id}`).then(setDetail).catch((e) => setErr(e.message));
  }, [s.selectedBackup, backups]);

  usePoll(async () => {
    const st = await api.get<InvState>('/api/inventory');
    setInv(st);
    if (!st.running) {
      await loadBackups();
      if (st.backupId) s.setSelectedBackup(st.backupId);
    }
  }, 800, !!inv?.running);

  const start = async () => {
    setErr(null);
    try {
      await api.post('/api/inventory');
      setInv({ running: true, log: ['Iniciando…'] });
    } catch (e) {
      setErr((e as Error).message);
    }
  };

  return (
    <>
      <h1>Inventario</h1>
      <p className="lead">Lee toda la biblioteca de la cuenta de origen (solo lectura) y la guarda como respaldo local fechado.</p>
      {err && <Notice kind="error">{err}</Notice>}
      <Card title="Leer biblioteca de origen" actions={
        <button className="btn primary" onClick={start} disabled={!s.accounts?.source.connected || inv?.running}>
          {inv?.running ? 'Leyendo…' : 'Leer ahora'}
        </button>}>
        {!s.accounts?.source.connected && <Notice kind="warn">Conecta la cuenta de origen para leerla. También puedes importar un respaldo en “Respaldos”.</Notice>}
        {inv && (inv.running || inv.log.length > 0) && (
          <pre className="log" aria-live="polite">{inv.log.slice(-8).join('\n')}</pre>
        )}
        {inv?.error && <Notice kind="error">{inv.error}</Notice>}
      </Card>

      {backups.length > 0 && (
        <Card title="Respaldo a revisar">
          <label htmlFor="bk" className="muted">Respaldo</label>
          <select id="bk" className="input" value={detail?.id ?? ''} onChange={(e) => s.setSelectedBackup(e.target.value)}>
            {backups.map((b) => (
              <option key={b.id} value={b.id}>{fmtDate(b.created_at)} · {b.source_name} · {b.origin === 'import' ? 'importado' : 'inventario'}</option>
            ))}
          </select>
        </Card>
      )}

      {detail && (
        <>
          <div className="stats">
            <Stat label="Playlists copiables" value={detail.counts.playlists_copiables} />
            <Stat label="Canciones en playlists" value={detail.counts.playlist_items} />
            <Stat label="Me gusta" value={detail.counts.saved_tracks} />
            <Stat label="Álbumes" value={detail.counts.saved_albums} />
            <Stat label="Artistas" value={detail.counts.followed_artists} />
            <Stat label="Playlists de terceros" value={detail.counts.playlists_seguidas} />
          </div>
          <Completeness d={detail} />
          <Card title={`Playlists (${detail.playlists.length})`}>
            <div className="table-wrap">
              <table>
                <thead><tr><th>Nombre</th><th>Tipo</th><th className="num">Elementos</th><th className="num">Transferibles</th></tr></thead>
                <tbody>
                  {detail.playlists.map((p) => (
                    <tr key={p.id}>
                      <td>{p.name || <i className="muted">(sin nombre)</i>}</td>
                      <td>{p.relation === 'owned' ? 'Propia' : p.relation === 'collaborative' ? `Colaborativa (${p.owner_name})` : `De ${p.owner_name} (solo seguir)`}</td>
                      <td className="num">{p.total}</td>
                      <td className="num">{p.relation === 'followed' ? '—' : p.transferable}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
          {detail.issues.length > 0 && (
            <Card title={`Elementos no accesibles o no transferibles (${detail.issues.length})`}>
              <ul className="issues">
                {detail.issues.slice(0, 200).map((i, k) => <li key={k}><b>{i.name ?? i.scope}</b> — {i.reason}</li>)}
              </ul>
              {detail.issues.length > 200 && <p className="muted">Y {detail.issues.length - 200} más (ver CSV del respaldo).</p>}
            </Card>
          )}
          <button className="btn primary" onClick={() => { s.setSelectedBackup(detail.id); s.go('transfer'); }}>Planificar transferencia →</button>
        </>
      )}
    </>
  );
}

function Completeness({ d }: { d: BackupDetail }) {
  const bad = Object.entries(d.completeness).filter(([, v]) => v.got < v.expected);
  if (bad.length === 0) return <Notice kind="ok">Lectura completa: se obtuvieron todos los elementos que Spotify reportó.</Notice>;
  return (
    <Notice kind="warn">
      Lectura incompleta en: {bad.map(([k, v]) => `${k} (${v.got} de ${v.expected})`).join(', ')}. Vuelve a leer el inventario antes de transferir.
    </Notice>
  );
}
