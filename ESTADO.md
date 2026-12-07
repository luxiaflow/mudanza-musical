# Estado del proyecto

Actualizado: 7-dic-2026.

**Resumen:** desarrollo terminado y probado con un Spotify simulado. **La transferencia real está pendiente de validación** porque requiere que inicies sesión con tus cuentas.

## Completadas ✅

| Fase | Detalle |
|---|---|
| Investigación | Endpoints, scopes, límites y modo desarrollo verificados en la documentación oficial (ver ARCHITECTURE.md). |
| Autenticación | OAuth 2.0 + PKCE, dos cuentas, detección de misma cuenta, intercambio origen/destino, renovación de tokens, tokens cifrados, cambio de Client ID. |
| Inventario | Paginación completa con detección de páginas incompletas; playlists propias, colaborativas y seguidas; Me gusta; álbumes; artistas; orden; URIs; fechas; elementos no accesibles con motivo. |
| Respaldo | JSON + CSV fechados; importación validada; transferencia sin el origen conectado. |
| Motor | Lotes oficiales (100 / 40), 401/403/429/5xx, Retry-After, backoff, checkpoints, pausa/reanudación, recuperación tras cierre, sin duplicados accidentales, duplicados intencionales conservados, orden conservado, reconciliación de escrituras inciertas, no recrea playlists, no borra nada. |
| Simulación | Modo vista previa sin escrituras. |
| Incremental | Solo añade faltantes; no asume que nombres iguales sean la misma playlist; conflicto si el destino fue editado. |
| Verificación | Relectura real: cantidades, identificadores, orden, faltantes, duplicados, errores pendientes. |
| Interfaz | Español, oscura, responsive, accesible (teclado, etiquetas, aria-live): asistente, cuentas, inventario, selección, vista previa, progreso, contadores, pausa/reanudar, historial, respaldos, reportes HTML/JSON. |
| Pruebas | 40 pruebas automatizadas (todas las pedidas) + prueba de mutación. |
| Entregables | README, ARCHITECTURE, ESTADO, TEST_REPORT, .env.example, .gitignore, INICIAR.bat, guía de Dashboard, limitaciones, capturas, repositorio Git local. |

## Parciales 🟡

| Elemento | Motivo |
|---|---|
| Artistas seguidos | Implementado e intentado, pero la documentación actual no lista URIs de artista para `PUT /me/library`. Se confirma con tu primera transferencia real. |
| Orden de “Me gusta” | Exacto solo en modo “Orden exacto” (más lento). En modo rápido, aproximado por bloques de 40. |
| INICIAR.bat | Escrito para Windows 11 pero no ejecutado en Windows (el desarrollo se hizo en Linux). |

## Pendientes ⏳

- Primera transferencia real con tus cuentas (sigue “Uso rápido” en el README).

## Bloqueadas ⛔

- Ninguna técnica. La validación real depende solo de tu inicio de sesión en Spotify (no se puede automatizar ni se debe).

## Ideas para después (no pedidas)

- Botón para borrar respaldos antiguos desde la interfaz.
- Asociar manualmente una playlist existente del destino a una del origen.
- Copiar la imagen de portada de las playlists (requiere el scope `ugc-image-upload`).
