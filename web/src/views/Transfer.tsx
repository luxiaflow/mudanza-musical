import { useEffect, useMemo, useState } from 'react';
import type { Shared } from '../App';
import { api, type BackupDetail, type BackupListItem } from '../api';
import { Card, fmtDate, Notice } from '../ui';

export interface Opts {
  playlistIds: string[];
  followPlaylistIds: string[];
  savedTracks: boolean;
  savedAlbums: boolean;
  followedArtists: boolean;
  likedOrder: 'batch' | 'exact';
  visibility: 'keep' | 'private';
}

export async function launchJob(backupId: string, options: Opts, dryRun: boolean) {
  const { id } = await api.post<{ id: string }>('/api/jobs', { backupId, options: { ...options, dryRun } });
  await api.post(`/api/jobs/${id}/start`);
  return id;
}

export function TransferView({ s }: { s: Shared }) {
  const [backups, setBackups] = useState<BackupListItem[]>([]);
  const [detail, setDetail] = useState<BackupDetail | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [filter, setFilter] = useState('');
  const [o, setO] = useState<Opts>({
    playlistIds: [], followPlaylistIds: [], savedTracks: true, savedAlbums: true, followedArtists: true, likedOrder: 'batch', visibility: 'keep',
  });

  useEffect(() => {
    api.get<BackupListItem[]>('/api/backups').then((b) => {
      setBackups(b);
      if (!s.selectedBackup && b[0]) s.setSelectedBackup(b[0].id);
    });
  }, []);
  useEffect(() => {
    if (!s.selectedBackup) return;
    api.get<BackupDetail>(`/api/backups/${s.selectedBackup}`).then((d) => {
      setDetail(d);
      setO((x) => ({ ...x, playlistIds: d.playlists.filter((p) => p.relation !== 'followed').map((p) => p.id), followPlaylistIds: [] }));
    }).catch((e) => setErr(e.message));
  }, [s.selectedBackup]);

  const copiables = useMemo(() => detail?.playlists.filter((p) => p.relation !== 'followed') ?? [], [detail]);
  const ajenas = useMemo(() => detail?.playlists.filter((p) => p.relation === 'followed') ?? [], [detail]);
  const shown = copiables.filter((p) => p.name.toLowerCase().includes(filter.toLowerCase()));
  const toggle = (key: 'playlistIds' | 'followPlaylistIds', id: string) =>
    setO((x) => ({ ...x, [key]: x[key].includes(id) ? x[key].filter((y) => y !== id) : [...x[key], id] }));

  const selectedItems = copiables.filter((p) => o.playlistIds.includes(p.id)).reduce((n, p) => n + p.transferable, 0);
  const nothing = !o.playlistIds.length && !o.followPlaylistIds.length && !o.savedTracks && !o.savedAlbums && !o.followedArtists;
  const sameAccount = detail && s.accounts?.target.user_id === detail.source.id;

  const go = async (dry: boolean) => {
    setErr(null);
    if (!dry && !confirm('Se escribirá en la cuenta DESTINO. No se borra ni modifica nada existente. ¿Continuar?')) return;
    try {
      const id = await launchJob(detail!.id, o, dry);
      s.go('job', id);
    } catch (e) {
      setErr((e as Error).message);
    }
  };

  if (!backups.length) {
    return (
      <>
        <h1>Transferir</h1>
        <Notice kind="info">Aún no hay respaldos. Lee el inventario de origen o importa un respaldo.</Notice>
        <button className="btn primary" onClick={() => s.go('inventory')}>Ir a Inventario</button>
      </>
    );
  }

  return (
    <>
      <h1>Transferir</h1>
      <p className="lead">La transferencia siempre parte de un <b>respaldo</b>, así que la cuenta de origen puede estar desconectada.</p>
      {err && <Notice kind="error">{err}</Notice>}
      {!s.accounts?.target.connected && <Notice kind="warn">Conecta la cuenta DESTINO para poder transferir.</Notice>}
      {sameAccount && <Notice kind="error">La cuenta destino es la misma de la que proviene el respaldo. ¿Están invertidas las cuentas?</Notice>}

      <Card title="1 · Respaldo de origen">
        <label htmlFor="bk2" className="sr-only">Respaldo</label>
        <select id="bk2" className="input" value={s.selectedBackup ?? ''} onChange={(e) => s.setSelectedBackup(e.target.value)}>
          {backups.map((b) => <option key={b.id} value={b.id}>{fmtDate(b.created_at)} · {b.source_name} · {b.counts.saved_tracks} Me gusta · {b.counts.playlists} playlists</option>)}
        </select>
        {detail && s.accounts?.target.connected && (
          <p className="flow">
            <b>{detail.source.display_name}</b> <span aria-hidden>→</span><span className="sr-only">hacia</span> <b>{s.accounts.target.display_name ?? s.accounts.target.user_id}</b>
          </p>
        )}
      </Card>

      {detail && (
        <>
          <Card title="2 · Tipos de contenido">
            <div className="checks">
              <Check label={`Canciones “Me gusta” (${detail.counts.saved_tracks})`} v={o.savedTracks} on={(v) => setO({ ...o, savedTracks: v })} />
              <Check label={`Álbumes guardados (${detail.counts.saved_albums})`} v={o.savedAlbums} on={(v) => setO({ ...o, savedAlbums: v })} />
              <Check label={`Artistas seguidos (${detail.counts.followed_artists}) — ver limitaciones`} v={o.followedArtists} on={(v) => setO({ ...o, followedArtists: v })} />
            </div>
            {o.savedTracks && (
              <fieldset className="radios">
                <legend>Orden de “Me gusta”</legend>
                <label><input type="radio" checked={o.likedOrder === 'batch'} onChange={() => setO({ ...o, likedOrder: 'batch' })} /> Rápido (40 por petición; el orden puede variar dentro de cada bloque)</label>
                <label><input type="radio" checked={o.likedOrder === 'exact'} onChange={() => setO({ ...o, likedOrder: 'exact' })} /> Orden exacto (1 por petición; más lento)</label>
              </fieldset>
            )}
          </Card>

          <Card title={`3 · Playlists a copiar (${o.playlistIds.length} de ${copiables.length} · ${selectedItems.toLocaleString('es-MX')} elementos)`}
            actions={<>
              <button className="btn sm" onClick={() => setO({ ...o, playlistIds: copiables.map((p) => p.id) })}>Todas</button>
              <button className="btn sm ghost" onClick={() => setO({ ...o, playlistIds: [] })}>Ninguna</button>
            </>}>
            <label htmlFor="flt" className="sr-only">Filtrar playlists</label>
            <input id="flt" className="input" placeholder="Buscar playlist…" value={filter} onChange={(e) => setFilter(e.target.value)} />
            <div className="pick-list">
              {shown.map((p) => (
                <label key={p.id} className="pick">
                  <input type="checkbox" checked={o.playlistIds.includes(p.id)} onChange={() => toggle('playlistIds', p.id)} />
                  <span className="ellipsis">{p.name || '(sin nombre)'}</span>
                  <span className="muted small">{p.relation === 'collaborative' ? 'colaborativa · ' : ''}{p.transferable} elem.{!p.items_complete ? ' · ⚠ incompleta' : ''}</span>
                </label>
              ))}
              {shown.length === 0 && <p className="muted">Sin resultados.</p>}
            </div>
            <fieldset className="radios">
              <legend>Visibilidad de las playlists nuevas</legend>
              <label><input type="radio" checked={o.visibility === 'keep'} onChange={() => setO({ ...o, visibility: 'keep' })} /> Igual que en origen</label>
              <label><input type="radio" checked={o.visibility === 'private'} onChange={() => setO({ ...o, visibility: 'private' })} /> Todas privadas</label>
            </fieldset>
            <p className="muted small">Nunca se reutiliza una playlist del destino solo porque tenga el mismo nombre: se crea una nueva. Si ya la transferiste con esta app, se añadirán solo los elementos faltantes.</p>
          </Card>

          {ajenas.length > 0 && (
            <Card title={`4 · Playlists de otras personas (${ajenas.length})`}>
              <p className="muted">Spotify no permite leer su contenido, pero la cuenta destino puede seguirlas.</p>
              <div className="pick-list">
                {ajenas.map((p) => (
                  <label key={p.id} className="pick">
                    <input type="checkbox" checked={o.followPlaylistIds.includes(p.id)} onChange={() => toggle('followPlaylistIds', p.id)} />
                    <span className="ellipsis">{p.name}</span><span className="muted small">de {p.owner_name}</span>
                  </label>
                ))}
              </div>
            </Card>
          )}

          <div className="actions sticky">
            <button className="btn" disabled={nothing || !s.accounts?.target.connected || !!sameAccount} onClick={() => go(true)}>Vista previa (simulación, sin escribir)</button>
            <button className="btn primary" disabled={nothing || !s.accounts?.target.connected || !!sameAccount} onClick={() => go(false)}>Transferir</button>
          </div>
        </>
      )}
    </>
  );
}

function Check({ label, v, on }: { label: string; v: boolean; on: (v: boolean) => void }) {
  return (
    <label className="check"><input type="checkbox" checked={v} onChange={(e) => on(e.target.checked)} /> {label}</label>
  );
}
