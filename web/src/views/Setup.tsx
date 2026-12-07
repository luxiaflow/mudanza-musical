import { useState } from 'react';
import type { Shared } from '../App';
import { api } from '../api';
import { Card, Notice } from '../ui';

export function SetupView({ s }: { s: Shared }) {
  const [clientId, setClientId] = useState('');
  const [msg, setMsg] = useState<{ kind: 'ok' | 'error' | 'warn'; text: string } | null>(null);
  const [copied, setCopied] = useState(false);
  const redirect = s.config?.redirect_uri ?? 'http://127.0.0.1:8888/callback';

  const save = async () => {
    try {
      const r = await api.put<{ accounts_reset: boolean }>('/api/config', { client_id: clientId });
      setMsg({ kind: r.accounts_reset ? 'warn' : 'ok', text: r.accounts_reset ? 'Client ID guardado. Como cambió la app, vuelve a conectar ambas cuentas.' : 'Client ID guardado.' });
      setClientId('');
      await s.refresh();
    } catch (e) {
      setMsg({ kind: 'error', text: (e as Error).message });
    }
  };
  const copy = async () => {
    await navigator.clipboard.writeText(redirect);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  const step2Done = !!s.config?.client_id_set;
  const step4Done = !!(s.accounts?.source.connected && s.accounts?.target.connected);

  return (
    <>
      <h1>Asistente de configuración</h1>
      <p className="lead">Sigue estos pasos una sola vez. Tardan unos 5 minutos.</p>

      <Card title="1 · Crea tu app en Spotify Developer Dashboard">
        <ol className="steps">
          <li>Inicia sesión en <a href="https://developer.spotify.com/dashboard" target="_blank" rel="noreferrer">developer.spotify.com/dashboard</a> con tu cuenta <b>Premium (destino)</b>. Spotify exige que el dueño de la app tenga Premium.</li>
          <li>Pulsa <b>Create app</b>. Nombre y descripción: lo que quieras (p. ej. “Mi transferencia”).</li>
          <li>
            En <b>Redirect URIs</b> pega exactamente:
            <div className="copy">
              <code>{redirect}</code>
              <button className="btn sm" onClick={copy}>{copied ? 'Copiado ✓' : 'Copiar'}</button>
            </div>
            <small className="muted">Debe ser 127.0.0.1 (no “localhost”), tal como pide Spotify.</small>
          </li>
          <li>En <b>Which API/SDKs</b> marca <b>Web API</b>, acepta los términos y guarda.</li>
        </ol>
      </Card>

      <Card title={`2 · Pega el Client ID ${step2Done ? '✓' : ''}`}>
        {step2Done && <p>Configurado: <code>{s.config?.client_id_hint}</code>. Puedes reemplazarlo si cambias de app.</p>}
        <p className="muted">Está en la página de tu app → <b>Settings</b> → <b>Client ID</b>. No necesitas el “Client secret”: esta app usa PKCE y nunca lo pide.</p>
        <div className="row">
          <label className="sr-only" htmlFor="cid">Client ID</label>
          <input id="cid" className="input mono" placeholder="32 caracteres, p. ej. 1a2b3c…" value={clientId}
            onChange={(e) => setClientId(e.target.value.trim())} maxLength={32} autoComplete="off" spellCheck={false} />
          <button className="btn primary" disabled={clientId.length !== 32} onClick={save}>Guardar</button>
        </div>
        {msg && <Notice kind={msg.kind}>{msg.text}</Notice>}
      </Card>

      <Card title="3 · Autoriza tus dos cuentas en la app">
        <p>Las apps nuevas funcionan en <b>modo desarrollo</b>: solo pueden usarlas las cuentas que agregues (máximo 5).</p>
        <ol className="steps">
          <li>En tu app → <b>Settings</b> → <b>User Management</b>.</li>
          <li>Agrega el <b>correo y nombre</b> de tu cuenta gratuita (origen) y de tu cuenta Premium (destino).</li>
        </ol>
        <Notice kind="warn">Si omites este paso, Spotify responderá “403 Forbidden” al leer o escribir.</Notice>
      </Card>

      <Card title={`4 · Conecta origen y destino ${step4Done ? '✓' : ''}`}>
        <p>Ve a <b>Cuentas</b>. Conecta primero el origen; para el destino usa “Cerrar sesión en Spotify” o una ventana privada, así Spotify te deja elegir la otra cuenta.</p>
        <button className="btn primary" disabled={!step2Done} onClick={() => s.go('accounts')}>Ir a Cuentas →</button>
      </Card>
    </>
  );
}
