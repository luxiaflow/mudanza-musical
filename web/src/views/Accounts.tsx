import { useState } from 'react';
import type { Shared } from '../App';
import { api, type AccountInfo } from '../api';
import { Card, fmtDate, Notice } from '../ui';

export function AccountsView({ s }: { s: Shared }) {
  const [err, setErr] = useState<string | null>(null);
  const a = s.accounts;
  if (!s.config?.client_id_set) {
    return (
      <>
        <h1>Cuentas</h1>
        <Notice kind="warn">Primero configura el Client ID en el asistente.</Notice>
        <button className="btn primary" onClick={() => s.go('setup')}>Ir a Configuración</button>
      </>
    );
  }
  const act = async (fn: () => Promise<unknown>) => {
    setErr(null);
    try {
      await fn();
      await s.refresh();
    } catch (e) {
      setErr((e as Error).message);
    }
  };

  return (
    <>
      <h1>Cuentas</h1>
      <p className="lead">El <b>origen</b> solo se lee. El <b>destino</b> recibe la música; nunca se borra nada en ninguna de las dos.</p>
      {err && <Notice kind="error">{err}</Notice>}
      <div className="grid2">
        <AccountCard title="Origen (se lee)" role="source" info={a?.source} onDisconnect={() => act(() => api.post('/api/accounts/source/disconnect'))} />
        <AccountCard title="Destino (recibe)" role="target" info={a?.target} onDisconnect={() => act(() => api.post('/api/accounts/target/disconnect'))} />
      </div>
      {(a?.source.connected || a?.target.connected) && (
        <Card title="¿Las conectaste al revés?">
          <p className="muted">Intercambia origen y destino sin volver a iniciar sesión. Los trabajos ya planificados comprueban la cuenta destino antes de escribir.</p>
          <button className="btn" onClick={() => act(() => api.post('/api/accounts/swap'))}>⇅ Intercambiar origen y destino</button>
        </Card>
      )}
      <Card title="Consejo para conectar dos cuentas">
        <p>Spotify recuerda la última sesión del navegador. Antes de conectar la segunda cuenta, abre{' '}
          <a href="https://accounts.spotify.com/logout" target="_blank" rel="noreferrer">accounts.spotify.com/logout</a>{' '}
          o copia la dirección de esta página en una <b>ventana privada</b>. La pantalla de Spotify muestra “¿No eres tú?” para cambiar de cuenta.</p>
      </Card>
      {a?.source.connected && a?.target.connected && (
        <button className="btn primary" onClick={() => s.go('inventory')}>Continuar al inventario →</button>
      )}
    </>
  );
}

function AccountCard({ title, role, info, onDisconnect }: { title: string; role: 'source' | 'target'; info?: AccountInfo; onDisconnect: () => void }) {
  return (
    <Card title={title}>
      {info?.connected ? (
        <>
          <div className="account">
            <div className="avatar" aria-hidden>{(info.display_name ?? info.user_id ?? '?').slice(0, 1).toUpperCase()}</div>
            <div>
              <div className="big">{info.display_name ?? info.user_id}</div>
              <div className="muted mono small">ID: {info.user_id}</div>
              <div className="muted small">Conectada: {info.connected_at ? fmtDate(info.connected_at) : '—'}</div>
            </div>
          </div>
          {info.missing_scopes && info.missing_scopes.length > 0 && (
            <Notice kind="warn">Faltan permisos ({info.missing_scopes.join(', ')}). Vuelve a conectar y acepta todos.</Notice>
          )}
          <div className="row">
            <a className="btn" href={`/api/auth/login?role=${role}`}>Reconectar</a>
            <button className="btn ghost" onClick={onDisconnect}>Desconectar</button>
          </div>
        </>
      ) : (
        <>
          <p className="muted">Sin conectar.</p>
          <a className="btn primary" href={`/api/auth/login?role=${role}`}>Conectar con Spotify</a>
        </>
      )}
    </Card>
  );
}
