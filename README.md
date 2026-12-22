# Mudanza Musical

Aplicación **local y privada** para copiar tu biblioteca de una cuenta de Spotify a otra cuenta tuya (por ejemplo, de una cuenta gratuita a una Premium).

![Pantalla para elegir qué transferir, con datos simulados](docs/capturas/04-transferir.png)

> Herramienta personal **no oficial**. No está afiliada a Spotify AB. Usa únicamente la Web API oficial. No descarga audio ni evade restricciones.

## Qué hace

| Contenido | Qué pasa |
|---|---|
| Playlists propias | Se crean en el destino con el mismo nombre, descripción, visibilidad y **mismo orden**, incluidos los duplicados intencionales. |
| Playlists colaborativas en las que participas | Igual que las propias (se crean como tuyas en el destino). |
| Playlists de otras personas que sigues | Spotify no deja leer su contenido; la cuenta destino puede **seguirlas**. |
| Canciones “Me gusta” | Se guardan en el destino; las que ya estén guardadas se omiten. |
| Álbumes guardados | Igual que “Me gusta”. |
| Artistas seguidos | Se intenta; ver [Limitaciones](docs/LIMITACIONES.md). |

Además:

- **Respaldo** local en JSON y CSV fechado. Se puede importar luego sin volver a conectar la cuenta de origen.
- **Vista previa (simulación)** que no escribe nada.
- **Pausa y reanudación**, y recuperación si se cierra la ventana o se corta Internet.
- **Verificación**: al final vuelve a leer Spotify y compara cantidades, identificadores y orden.
- **Sincronización incremental**: si lo vuelves a ejecutar, solo añade lo que falta.
- **Nunca borra ni modifica** nada de la cuenta de origen ni contenido existente del destino.

## Requisitos

- Windows 11.
- [Node.js](https://nodejs.org) **22.13 o superior** (instala la versión LTS).
- Una app gratuita en [Spotify Developer Dashboard](https://developer.spotify.com/dashboard), creada con tu cuenta **Premium**. Instrucciones paso a paso: [docs/SPOTIFY_DASHBOARD.md](docs/SPOTIFY_DASHBOARD.md).

## Descargar

- **Sin Git:** botón verde **Code** → **Download ZIP**, y descomprime la carpeta.
- **Con Git:** `git clone https://github.com/luxiaflow/mudanza-musical.git`

Cada persona crea su propia app en Spotify y usa su propio Client ID. No compartas el tuyo ni la carpeta `data/`.

## Uso rápido

1. Haz doble clic en **`INICIAR.bat`**. La primera vez instala dependencias y compila (1–2 minutos).
2. Se abre `http://127.0.0.1:8888` en tu navegador. Si no, ábrelo a mano.
3. Sigue el **asistente de configuración** (pegar el Client ID y autorizar tus cuentas).
4. **Cuentas** → conecta el origen y luego el destino (para el segundo, cierra sesión en Spotify o usa una ventana privada).
5. **Inventario** → “Leer ahora”. Se crea un respaldo.
6. **Transferir** → elige qué copiar → **Vista previa** → si todo se ve bien, **Transferir de verdad**.
7. Revisa la verificación y descarga el reporte.

Para detener la app, cierra la ventana negra (consola).

Para actualizar tras cambiar el código: `INICIAR.bat actualizar` (vuelve a compilar).

## Dónde se guardan tus datos

Todo queda en la carpeta `data/` del proyecto (excluida de Git):

- `data/spotify-transfer.db`: configuración, cuentas (tokens **cifrados**), historial.
- `data/.key`: clave de cifrado de los tokens. **No la compartas.**
- `data/backups/<fecha>/biblioteca.json` y `.csv`: respaldos.

La app solo escucha en `127.0.0.1`: otros equipos de tu red no pueden acceder. Nunca pide tu contraseña de Spotify; el inicio de sesión ocurre en la página oficial de Spotify (OAuth 2.0 con PKCE). No usa “Client secret”.

## Comandos para desarrolladores

```bash
npm install        # instala dependencias
npm test           # 40 pruebas automatizadas (Spotify simulado, sin red)
npm run build      # compila backend (dist/server) y frontend (dist/web)
npm start          # inicia en http://127.0.0.1:8888
npm run dev:server # backend con recarga (puerto 8888)
npm run dev:web    # frontend con recarga (puerto 5173, proxy a 8888)
npx tsx server/test/demo-server.ts   # demo con datos SIMULADOS en :8899 (nombres "PRUEBA ...")
```

## Estado

Probada con 40 pruebas automatizadas (Spotify simulado, hasta 10,000 canciones) y con tres transferencias reales de unas 340 canciones cada una. Se ofrece sin garantía.

## Licencia

[MIT](LICENSE).

## Documentación

- [ARCHITECTURE.md](ARCHITECTURE.md): cómo está construido.
- [ESTADO.md](ESTADO.md): fases completadas, parciales y pendientes.
- [TEST_REPORT.md](TEST_REPORT.md): resultados de pruebas.
- [docs/SPOTIFY_DASHBOARD.md](docs/SPOTIFY_DASHBOARD.md): configurar la app de Spotify.
- [docs/LIMITACIONES.md](docs/LIMITACIONES.md): límites conocidos.
- [docs/capturas/](docs/capturas/): capturas de la interfaz (con datos simulados de prueba).
