/** Cliente HTTP del frontend. Todas las escrituras llevan la cabecera anti-CSRF. */
async function call<T>(method: string, url: string, body?: unknown, raw = false): Promise<T> {
  const res = await fetch(url, {
    method,
    headers: {
      'X-Requested-With': 'spotify-transfer',
      ...(body !== undefined ? { 'Content-Type': raw ? 'text/plain' : 'application/json' } : {}),
    },
    body: body === undefined ? undefined : raw ? (body as string) : JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error ?? `Error ${res.status}`);
  return data as T;
}

export const api = {
  get: <T>(u: string) => call<T>('GET', u),
  post: <T>(u: string, b?: unknown) => call<T>('POST', u, b ?? {}),
  put: <T>(u: string, b?: unknown) => call<T>('PUT', u, b),
  postRaw: <T>(u: string, text: string) => call<T>('POST', u, text, true),
};

export interface AccountInfo {
  connected: boolean;
  user_id?: string;
  display_name?: string | null;
  connected_at?: string;
  missing_scopes?: string[];
}
export type Accounts = { source: AccountInfo; target: AccountInfo };
export interface Config {
  client_id_set: boolean;
  client_id_hint: string | null;
  redirect_uri: string;
}
export interface Counts {
  playlists: number; playlists_copiables: number; playlists_seguidas: number; playlist_items: number;
  saved_tracks: number; saved_albums: number; followed_artists: number; issues: number;
}
export interface BackupListItem {
  id: string; created_at: string; source_user_id: string; source_name: string; origin: string; counts: Counts;
}
export interface BackupDetail {
  id: string; created_at: string; source: { id: string; display_name: string }; counts: Counts;
  completeness: Record<string, { expected: number; got: number }>;
  issues: { scope: string; id?: string; name?: string; reason: string }[];
  playlists: { id: string; name: string; relation: 'owned' | 'collaborative' | 'followed'; owner_name: string; public: boolean | null; collaborative: boolean; total: number; transferable: number; items_complete: boolean }[];
}
export interface Unit {
  unit_key: string; kind: string; title: string; total: number; done: number; skipped: number; errors: number; status: string; detail: string | null;
}
export interface Job {
  id: string; created_at: string; updated_at: string; status: string; dry_run: number; backup_id: string; error: string | null;
  units: Unit[]; counters: { total: number; done: number; skipped: number; errors: number };
  events: { ts: string; level: string; message: string }[]; running: boolean; verification: any;
}
export interface JobListItem {
  id: string; created_at: string; status: string; dry_run: number; error: string | null; counters: Job['counters'];
}

export const STATUS: Record<string, string> = {
  planned: 'Planificado', running: 'En curso', paused: 'Pausado', interrupted: 'Interrumpido', verifying: 'Verificando',
  completed: 'Completado', completed_with_errors: 'Con diferencias', failed: 'Fallido', done: 'Hecho', pending: 'Pendiente',
  error: 'Error', conflict: 'Conflicto',
};
