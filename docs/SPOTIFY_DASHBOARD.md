# Configurar Spotify Developer Dashboard

Necesitas una “app de desarrollador” gratuita. Es solo un permiso para que este programa hable con la API oficial en tu nombre.

## 1. Crear la app (con la cuenta Premium)

Desde 2026, Spotify exige que **el dueño de la app tenga Premium** para que funcione en modo desarrollo. Por eso créala con tu cuenta **destino (Premium)**.

1. Abre <https://developer.spotify.com/dashboard> e inicia sesión con la cuenta Premium.
2. Acepta los términos de desarrollador si te los pide.
3. Pulsa **Create app** y rellena:
   - **App name**: cualquiera, p. ej. `Mi transferencia`.
   - **App description**: cualquiera.
   - **Redirect URIs**: escribe exactamente `http://127.0.0.1:8888/callback` y pulsa **Add**.
     - Debe ser `127.0.0.1`, no `localhost` (Spotify ya no acepta `localhost`).
     - Si cambiaste `PORT` en `.env`, usa ese puerto.
   - **Which API/SDKs are you planning to use?**: marca **Web API**.
4. Acepta y guarda.

## 2. Copiar el Client ID

En la app → **Settings** → copia el **Client ID** (32 caracteres) y pégalo en el asistente de Spotify Transfer.

No copies el **Client secret**: esta app usa PKCE y no lo necesita. Así no hay secretos guardados en tu equipo.

## 3. Autorizar tus dos cuentas (User Management)

Las apps en modo desarrollo solo funcionan con usuarios autorizados (máximo 5).

1. En la app → **Settings** → **User Management**.
2. Agrega **nombre y correo** de la cuenta **origen** (gratuita).
3. Agrega también la cuenta **destino** (Premium), aunque sea la dueña.

Si falta este paso, Spotify responde **403 Forbidden** y la app te lo indicará.

## 4. Conectar las cuentas en Spotify Transfer

1. En **Cuentas**, pulsa **Conectar con Spotify** en *Origen* e inicia sesión con la cuenta gratuita.
2. Antes de conectar el *Destino*, cierra la sesión de Spotify en el navegador (<https://accounts.spotify.com/logout>) o abre `http://127.0.0.1:8888` en una **ventana privada**.
3. Pulsa **Conectar con Spotify** en *Destino* e inicia sesión con la cuenta Premium.

Si te equivocas y conectas la misma cuenta dos veces, la app lo detecta y no la guarda. Si las conectaste al revés, usa **Intercambiar origen y destino**.

## Cambiar de app más adelante

Puedes pegar otro Client ID en **Configuración** en cualquier momento. Al cambiarlo, la app desconecta ambas cuentas (los tokens de una app no sirven en otra) y deberás reconectarlas. Tus respaldos e historial se conservan.
