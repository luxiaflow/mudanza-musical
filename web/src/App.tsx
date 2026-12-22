import { useCallback, useEffect, useState } from 'react';
import { api, type Accounts, type Config } from './api';
import { Notice } from './ui';
import { SetupView } from './views/Setup';
import { AccountsView } from './views/Accounts';
import { InventoryView } from './views/Inventory';
import { TransferView } from './views/Transfer';
import { JobView } from './views/Job';
import { HistoryView } from './views/History';
import { BackupsView } from './views/Backups';

export type View = 'setup' | 'accounts' | 'inventory' | 'transfer' | 'job' | 'history' | 'backups';

const NAV: { id: View; label: string; icon: string }[] = [
  { id: 'setup', label: 'Configuración', icon: '⚙' },
  { id: 'accounts', label: 'Cuentas', icon: '◎' },
  { id: 'inventory', label: 'Inventario', icon: '♫' },
  { id: 'transfer', label: 'Transferir', icon: '⇄' },
  { id: 'history', label: 'Historial', icon: '◷' },
  { id: 'backups', label: 'Respaldos', icon: '⛁' },
];

export interface Shared {
  config: Config | null;
  accounts: Accounts | null;
  refresh: () => Promise<void>;
  go: (v: View, arg?: string) => void;
  selectedBackup: string | null;
  setSelectedBackup: (id: string | null) => void;
}

export function App() {
  const [view, setView] = useState<View>('setup');
  const [jobId, setJobId] = useState<string | null>(null);
  const [config, setConfig] = useState<Config | null>(null);
  const [accounts, setAccounts] = useState<Accounts | null>(null);
  const [selectedBackup, setSelectedBackup] = useState<string | null>(null);
  const [flash, setFlash] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);

  const refresh = useCallback(async () => {
    const [c, a] = await Promise.all([api.get<Config>('/api/config'), api.get<Accounts>('/api/accounts')]);
    setConfig(c);
    setAccounts(a);
  }, []);

  useEffect(() => {
    // Mensajes que devuelve el flujo OAuth en la URL
    const q = new URLSearchParams(location.search);
    const connected = q.get('connected');
    const err = q.get('auth_error');
    if (connected) setFlash({ kind: 'ok', text: `Cuenta de ${connected === 'source' ? 'ORIGEN' : 'DESTINO'} conectada.` });
    if (err) setFlash({ kind: 'error', text: err });
    if (connected || err) {
      history.replaceState(null, '', '/');
      setView('accounts');
    }
    // Al abrir: si todo está configurado, ir directo al inventario
    Promise.all([api.get<Config>('/api/config'), api.get<Accounts>('/api/accounts')])
      .then(([c, a]) => {
        setConfig(c);
        setAccounts(a);
        if (!connected && !err && c.client_id_set && a.source.connected && a.target.connected) setView('inventory');
      })
      .catch((e) => setFlash({ kind: 'error', text: `No se pudo contactar con el servidor local: ${e.message}` }));
  }, [refresh]);

  const go = (v: View, arg?: string) => {
    if (v === 'job' && arg) setJobId(arg);
    setView(v);
    setFlash(null);
    window.scrollTo(0, 0);
  };
  const shared: Shared = { config, accounts, refresh, go, selectedBackup, setSelectedBackup };

  return (
    <div className="layout">
      <a href="#main" className="skip">Saltar al contenido</a>
      <aside className="side">
        <div className="brand">
          <span className="logo" aria-hidden>⇄</span>
          <div>
            <strong>Mudanza Musical</strong>
            <small>Para cuentas de Spotify · no oficial</small>
          </div>
        </div>
        <nav aria-label="Secciones">
          {NAV.map((n) => (
            <button key={n.id} className={`nav ${view === n.id || (view === 'job' && n.id === 'history') ? 'active' : ''}`}
              aria-current={view === n.id ? 'page' : undefined} onClick={() => go(n.id)}>
              <span aria-hidden>{n.icon}</span> {n.label}
            </button>
          ))}
        </nav>
        <div className="side-accounts">
          <MiniAccount label="Origen" a={accounts?.source} />
          <MiniAccount label="Destino" a={accounts?.target} />
        </div>
        <p className="disclaimer">No afiliado a Spotify AB. Usa la API oficial con tus propias cuentas.</p>
      </aside>
      <main id="main" tabIndex={-1}>
        {flash && <Notice kind={flash.kind}>{flash.text}</Notice>}
        {view === 'setup' && <SetupView s={shared} />}
        {view === 'accounts' && <AccountsView s={shared} />}
        {view === 'inventory' && <InventoryView s={shared} />}
        {view === 'transfer' && <TransferView s={shared} />}
        {view === 'job' && jobId && <JobView s={shared} jobId={jobId} />}
        {view === 'history' && <HistoryView s={shared} />}
        {view === 'backups' && <BackupsView s={shared} />}
      </main>
    </div>
  );
}

function MiniAccount({ label, a }: { label: string; a?: { connected: boolean; display_name?: string | null; user_id?: string } }) {
  return (
    <div className="mini">
      <span className={`dot ${a?.connected ? 'on' : ''}`} aria-hidden />
      <span className="muted">{label}:</span> <span className="ellipsis">{a?.connected ? a.display_name ?? a.user_id : 'sin conectar'}</span>
    </div>
  );
}
