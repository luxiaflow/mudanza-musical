# Reporte de pruebas

- **Fecha:** 7-dic-2026
- **Comando:** `npm test` (Vitest 3, Node 22.23 en Linux; las pruebas no dependen del sistema operativo)
- **Resultado:** 40 de 40 pruebas pasan, 3 archivos, ~6 s.
- **Cómo se prueba:** contra `server/test/fakeSpotify.ts`, un Spotify simulado en memoria que implementa los endpoints vigentes (feb-2026) y permite inyectar fallos. **No se hace ninguna petición real.**

## Cobertura de los escenarios pedidos

| Escenario pedido | Prueba(s) |
|---|---|
| Biblioteca vacía | Volumen › 0 canciones; Biblioteca vacía |
| 1,200 / 3,000 / 10,000 canciones | Volumen › 1200 / 3000 / 10000 (incluye playlists y verificación) |
| Paginación incompleta | Paginación incompleta (2 pruebas) |
| Tokens caducados | Tokens caducados (renovación y refresh inválido) |
| Límites de peticiones | 429 con Retry-After corto, largo (pausa + reanudación) y 5xx en lecturas |
| Interrupciones inesperadas | Corte tras escribir; corte tras crear la playlist |
| Reanudación | Las anteriores + pausa del usuario |
| Playlists con nombres iguales | Orden y duplicados › nombres iguales |
| Duplicados intencionales | Orden y duplicados › conserva duplicados |
| Canciones no disponibles | Omite locales y no disponibles |
| Sesiones invertidas | Sesiones invertidas (3 pruebas) + misma cuenta en OAuth |
| Respuestas ambiguas tras escribir | Respuestas ambiguas (3 pruebas) |
| Importación y exportación de respaldos | Respaldos (2 pruebas) + respaldo importado sin origen |
| Modo simulación | Simulación › no realiza ninguna escritura |
| Sincronización incremental | 2 pruebas (añade faltantes; conflicto si se editó) |

## Prueba de mutación

Para comprobar que las pruebas detectan errores reales, se reemplazó temporalmente la reconciliación de escrituras ambiguas por un reintento ciego. La prueba “se aplicó pero se perdió la respuesta → no duplica” **falló** como se esperaba. Después se restauró el código y volvió a pasar.

## Comprobaciones manuales

- `npm run build` compila backend y frontend sin errores de TypeScript.
- `npm start`: `/api/health` responde; el frontend carga; una cabecera `Host` ajena recibe 403; `/api/auth/login` redirige a `accounts.spotify.com/authorize` con PKCE S256, la Redirect URI `http://127.0.0.1:8888/callback` y los 9 scopes.
- Capturas con Chrome sin interfaz sobre el servidor demo (datos simulados “PRUEBA …”): sin errores en la consola. Están en `docs/capturas/`.

## Salida de Vitest

```
✓ server/test/transfer.test.ts > Volumen > transfiere y verifica 0 canciones guardadas + playlists 28ms
✓ server/test/transfer.test.ts > Volumen > transfiere y verifica 1200 canciones guardadas + playlists 181ms
✓ server/test/transfer.test.ts > Volumen > transfiere y verifica 3000 canciones guardadas + playlists 588ms
✓ server/test/transfer.test.ts > Volumen > transfiere y verifica 10000 canciones guardadas + playlists 3718ms
✓ server/test/transfer.test.ts > Biblioteca vacía > sin nada seleccionado no crea trabajo 8ms
✓ server/test/transfer.test.ts > Orden y duplicados > conserva el orden y los duplicados intencionales de una playlist 14ms
✓ server/test/transfer.test.ts > Orden y duplicados > modo "exact" preserva el orden exacto de Me gusta 70ms
✓ server/test/transfer.test.ts > Orden y duplicados > playlists con nombres iguales se tratan como distintas y no toca las del destino 24ms
✓ server/test/transfer.test.ts > Orden y duplicados > omite canciones locales y no disponibles explicando el motivo 15ms
✓ server/test/transfer.test.ts > Simulación > no realiza ninguna escritura 21ms
✓ server/test/transfer.test.ts > Sincronización incremental > solo añade lo que falta y no recrea playlists 43ms
✓ server/test/transfer.test.ts > Sincronización incremental > si la playlist destino fue modificada, la marca en conflicto y no la toca 23ms
✓ server/test/transfer.test.ts > Respaldo importado sin cuenta de origen > transfiere desde un respaldo importado con el origen desconectado 26ms
✓ server/test/transfer.test.ts > Artistas y playlists de terceros > reporta claramente si Spotify no admite seguir artistas 19ms
✓ server/test/transfer.test.ts > Artistas y playlists de terceros > sigue artistas y álbumes cuando la API lo admite 34ms
✓ server/test/transfer.test.ts > Artistas y playlists de terceros > las playlists de terceros se siguen en lugar de copiarse 15ms
✓ server/test/transfer.test.ts > Artistas y playlists de terceros > playlists colaborativas accesibles se copian 14ms
✓ server/test/resilience.test.ts > Paginación incompleta > reintenta una página vacía inesperada y completa el inventario 19ms
✓ server/test/resilience.test.ts > Paginación incompleta > si la página sigue vacía, marca el inventario como incompleto 10ms
✓ server/test/resilience.test.ts > Tokens caducados > renueva el token a mitad de la transferencia y continúa 38ms
✓ server/test/resilience.test.ts > Tokens caducados > si el refresh token es inválido, pausa y pide reconectar 13ms
✓ server/test/resilience.test.ts > Límites de peticiones (429) > respeta Retry-After y continúa 29ms
✓ server/test/resilience.test.ts > Límites de peticiones (429) > si Spotify pide esperar demasiado, pausa y luego se reanuda sin duplicar 23ms
✓ server/test/resilience.test.ts > Límites de peticiones (429) > reintenta errores 5xx en lecturas con backoff 6ms
✓ server/test/resilience.test.ts > Respuestas ambiguas tras una escritura > añadir: se aplicó pero se perdió la respuesta -> no duplica 23ms
✓ server/test/resilience.test.ts > Respuestas ambiguas tras una escritura > añadir: no llegó al servidor -> reintenta tras reconciliar 17ms
✓ server/test/resilience.test.ts > Respuestas ambiguas tras una escritura > crear playlist: respuesta perdida -> adopta la creada, no crea otra 13ms
✓ server/test/resilience.test.ts > Interrupciones y reanudación > corte del proceso justo después de escribir: al reanudar no duplica 67ms
✓ server/test/resilience.test.ts > Interrupciones y reanudación > corte entre crear la playlist y guardar el checkpoint: no la recrea 19ms
✓ server/test/resilience.test.ts > Interrupciones y reanudación > pausa a petición del usuario y reanuda 73ms
✓ server/test/resilience.test.ts > Sesiones invertidas y misma cuenta > si se invierten las cuentas después de planificar, no escribe nada 9ms
✓ server/test/resilience.test.ts > Sesiones invertidas y misma cuenta > rechaza un trabajo cuyo destino es la cuenta del respaldo 7ms
✓ server/test/resilience.test.ts > Sesiones invertidas y misma cuenta > detecta la misma cuenta al conectar por OAuth (PKCE) 8ms
✓ server/test/resilience.test.ts > Sesiones invertidas y misma cuenta > rechaza un state OAuth desconocido 4ms
✓ server/test/backup-api.test.ts > Respaldos > exporta JSON y CSV y se puede importar en otra instalación 21ms
✓ server/test/backup-api.test.ts > Respaldos > rechaza respaldos inválidos o manipulados 6ms
✓ server/test/backup-api.test.ts > Cifrado de tokens > no guarda tokens en claro y detecta manipulación 1ms
✓ server/test/backup-api.test.ts > API HTTP local > exige cabecera anti-CSRF en escrituras 34ms
✓ server/test/backup-api.test.ts > API HTTP local > valida el Client ID y no lo expone completo 20ms
✓ server/test/backup-api.test.ts > API HTTP local > flujo completo por HTTP: simulación de un trabajo 36ms
Test Files  3 passed (3)
Tests  40 passed (40)
Duration  6.29s (transform 236ms, setup 0ms, collect 447ms, tests 5.35s, environment 0ms, prepare 158ms)
```

## No probado (requiere tus cuentas)

- Transferencia real contra `api.spotify.com`.
- Si `PUT /me/library` acepta URIs de artista en la práctica.
- Comportamiento de `INICIAR.bat` en Windows 11 (escrito y revisado, pero ejecutado solo en Linux).
