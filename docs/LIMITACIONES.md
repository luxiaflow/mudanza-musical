# Limitaciones conocidas

Verificadas contra la documentación oficial de Spotify consultada el 7-dic-2026.

## Impuestas por Spotify

1. **Artistas seguidos.** La migración de febrero de 2026 eliminó `PUT /me/following`. Su reemplazo, `PUT /me/library`, documenta URIs de canción, álbum, episodio, show, audiolibro, usuario y playlist, pero **no de artista** (aunque un ejemplo de la guía de migración sí incluye uno). La app lo intenta y luego lo verifica con `GET /me/library/contains` (que sí admite artistas). Si Spotify lo rechaza, verás el error “Seguir artistas no está admitido” y podrás seguirlos a mano con el CSV del respaldo (filas `artista`).
2. **Playlists de otras personas.** `GET /playlists/{id}/items` solo funciona si eres dueño o colaborador. Las playlists ajenas que sigues no se pueden copiar; solo seguir.
3. **Fechas originales de guardado.** Se guardan en el respaldo, pero la API no permite fijar la fecha en el destino: todas las canciones quedan con la fecha de la transferencia.
4. **Orden de “Me gusta”.** Se guardan de la más antigua a la más reciente. En modo *Rápido* (40 por petición) el orden dentro de cada bloque de 40 depende de Spotify. Para el orden exacto, usa el modo *Orden exacto* (1 por petición, más lento: ~3,000 canciones ≈ 3,000 peticiones).
5. **Archivos locales** (`spotify:local:`) y canciones retiradas del catálogo no se pueden añadir. Se omiten y se listan con su motivo.
6. **Límites de peticiones.** Spotify no publica números. En modo desarrollo hay una cuota compartida por cuenta de desarrollador. Si Spotify pide esperar más de 5 minutos (`Retry-After`), la app **pausa** el trabajo; reanúdalo más tarde.
7. **Modo desarrollo.** Máximo 5 usuarios autorizados por app y el dueño debe tener Premium activo. Si el Premium vence, la app deja de funcionar.
8. **Reasignación de canciones (relinking).** En algunos países Spotify puede devolver un URI distinto para la misma canción. La verificación lo mostraría como “orden incorrecto” en esa posición; revísalo manualmente.
9. **Descripción de playlist**: máximo 300 caracteres. Las imágenes de portada personalizadas no se copian.
10. **Carpetas de playlists** no existen en la Web API y no se copian.

## Decisiones de diseño

- **No se reutilizan playlists por nombre.** Si el destino ya tiene una “Mix”, se crea otra “Mix”. Solo se reutilizan playlists que esta misma app creó (tabla `playlist_map`).
- **Si una playlist destino fue editada a mano** después de transferirla, se marca como *Conflicto* y no se toca (la app nunca borra elementos).
- La reconciliación tras una creación incierta compara nombre, dueño y que la playlist no existiera antes del trabajo. Si hay más de una candidata, se marca conflicto en lugar de adivinar.

## Almacenamiento y términos de Spotify

Las condiciones para desarrolladores de Spotify piden no crear bases de datos de contenido de Spotify más allá de lo estrictamente necesario para la app, y no guardarlo indefinidamente. Los respaldos de esta app contienen solo metadatos de **tu propia** biblioteca y existen para poder migrarla. Recomendación: cuando termines la migración y la verifiques, **borra los respaldos que ya no necesites** (carpeta `data/backups/`). Esto no es asesoría legal.

## De la implementación

- Una sola transferencia a la vez.
- Los tokens se cifran con una clave guardada en `data/.key`. Protege frente a compartir accidentalmente la base de datos, no frente a alguien con acceso total a tu usuario de Windows.
- La transferencia real con cuentas reales **no se ha validado todavía** (requiere tu inicio de sesión). Todo el comportamiento está probado contra un Spotify simulado que reproduce los endpoints documentados.
