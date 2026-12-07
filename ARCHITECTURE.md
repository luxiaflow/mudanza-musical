# Arquitectura

Aplicación local de un solo proceso: un servidor Express en `127.0.0.1` que sirve la API y el frontend React compilado. Sin Docker, sin nube, sin base de datos externa.

```
Navegador (React)  ──HTTP 127.0.0.1──▶  Express (server/src/app.ts)
                                           │
        ┌──────────────────────────────────┼─────────────────────────────┐
        ▼                                  ▼                             ▼
 AccountStore (OAuth PKCE,         Inventario + Respaldos          TransferEngine
 tokens cifrados AES-GCM)          (lectura, JSON/CSV)          (plan, checkpoints,
        │                                  │                    reconciliación, verificación)
        └──────────── SpotifyClient (reintentos, 401, 429, 5xx) ─────────┘
                                   │
                         api.spotify.com / accounts.spotify.com
                                   │
                    SQLite local (node:sqlite) en data/
```

## Stack y por qué

| Pieza | Elección | Motivo |
|---|---|---|
| Runtime | Node.js ≥ 22.13 + TypeScript | Pedido; `node:sqlite` viene incluido. |
| SQLite | `node:sqlite` (integrado) | Evita módulos nativos que fallan al compilar en Windows. |
| HTTP | Express 5 | Pedido; ligero. |
| UI | React 19 + Vite 7 | Pedido. Sin librerías de UI: CSS propio. |
| Pruebas | Vitest + supertest | Pedido. |
| Dependencias de producción | **1** (`express`) | Menos superficie de ataque y menos mantenimiento. |

## Carpetas

```
server/src/
  config.ts          puertos, rutas, scopes y límites oficiales
  db.ts              esquema SQLite y utilidades
  crypto.ts          cifrado de tokens (AES-256-GCM)
  auth/accounts.ts   OAuth PKCE, renovación de tokens, origen/destino, misma cuenta
  spotify/http.ts    cliente HTTP con reintentos y clasificación de errores
  spotify/api.ts     endpoints vigentes (feb-2026) y paginación robusta
  spotify/types.ts   formato normalizado del respaldo
  inventory.ts       lectura completa de la biblioteca de origen
  backup.ts          guardar/validar/importar respaldos JSON + CSV
  transfer/plan.ts   crea trabajos y unidades (sin llamar a Spotify)
  transfer/engine.ts ejecuta, pausa, reanuda, reconcilia
  transfer/verify.ts compara el destino real con el respaldo
  report.ts          reporte HTML/JSON
  app.ts             rutas HTTP y seguridad
  index.ts           arranque
server/test/         pruebas + Spotify simulado (fakeSpotify.ts) + servidor demo
web/src/             interfaz (App.tsx, views/*, styles.css)
```

## Endpoints de Spotify usados (verificados)

| Uso | Endpoint | Límite |
|---|---|---|
| Perfil | `GET /me` | — |
| Playlists | `GET /me/playlists` | 50 por página |
| Contenido playlist | `GET /playlists/{id}/items` (campo `item`; `track` obsoleto) | 50; solo dueño/colaborador |
| Datos playlist | `GET /playlists/{id}` | — |
| Me gusta | `GET /me/tracks` | 50 |
| Álbumes | `GET /me/albums` | 50 |
| Artistas | `GET /me/following?type=artist` (cursor) | 50 |
| Crear playlist | `POST /me/playlists` | — |
| Añadir a playlist | `POST /playlists/{id}/items` (body `uris`) | 100 por petición |
| Guardar/seguir | `PUT /me/library?uris=` | 40 URIs |
| Comprobar guardado | `GET /me/library/contains?uris=` | 40 URIs |
| Tokens | `POST accounts.spotify.com/api/token` (PKCE, sin secret) | — |

No se usan los endpoints retirados: `PUT /me/tracks`, `/me/albums`, `/me/following`, `/playlists/{id}/tracks`, `/users/{id}/playlists`, etc.

## Modelo de transferencia

1. **Todo parte de un respaldo** (`LibrarySnapshot`). El origen solo se lee durante el inventario. Así se puede transferir con el origen desconectado o desde un respaldo importado.
2. **Trabajo → unidades.** Cada playlist es una unidad; “Me gusta”, álbumes, artistas y playlists a seguir son una unidad cada uno. El estado de cada unidad (`state_json`) es el **checkpoint** y se guarda tras cada lote.
3. **Playlists**
   - Antes de crear: se marca `createState=pending`. Si la creación queda incierta (timeout/5xx), se busca en el destino una playlist con ese nombre que no existiera antes del trabajo (`preExisting`) y que no esté ya mapeada. Una → se adopta; ninguna → se reintenta; varias → conflicto.
   - Al empezar o reanudar se **lee la playlist destino** y se toma su longitud como progreso real (cubre un corte entre la escritura y el checkpoint).
   - Se añade por posición en lotes de 100. Si un lote queda incierto se vuelve a leer: longitud = anterior + lote → se aplicó; = anterior → se reintenta; otro valor → conflicto.
   - `playlist_map` recuerda qué playlist del destino corresponde a cada una del origen, para no recrearlas y para la sincronización incremental.
4. **Biblioteca** (`PUT /me/library`) es idempotente: primero se filtra con `contains` lo que ya existe y luego se guarda en lotes de 40 (o 1 en modo orden exacto).
5. **Errores HTTP** (`spotify/http.ts`):
   - 401 → renueva el token una vez y repite (no se había aplicado).
   - 429 → espera `Retry-After`; si pide más de 300 s, pausa el trabajo.
   - 5xx/red en **lecturas** → backoff exponencial con jitter.
   - 5xx/red en **escrituras no idempotentes** → `UncertainWriteError` → reconciliación (nunca reintento ciego).
   - 403 → mensaje claro (User Management / permisos).
6. **Verificación**: tras transferir se vuelve a leer todo y se compara por multiconjunto y posición: faltantes, duplicados involuntarios, inesperados y primer desajuste de orden.
7. **Pausa**: el motor revisa una bandera entre lotes. Al reiniciar la app, los trabajos “en curso” pasan a “interrumpido” y se pueden reanudar.

## Seguridad

- Escucha solo en `127.0.0.1`. Se rechaza cualquier cabecera `Host` distinta (protección contra DNS rebinding).
- Las escrituras de la API exigen `X-Requested-With: spotify-transfer` (un sitio web externo no puede enviarla sin permiso CORS) → protección CSRF.
- Tokens cifrados con AES-256-GCM; nunca se envían al navegador. El Client ID se muestra enmascarado.
- PKCE con `state` de un solo uso y caducidad de 15 minutos. Sin Client secret.
- El CSV neutraliza fórmulas (`=`, `+`, `-`, `@`) para evitar inyección en Excel. Los respaldos importados se validan (formato y URIs).
- El reporte HTML escapa todo el texto.
