# PUDOSKY: conexión Deriv DEMO (etapa 1)

Este módulo independiente permite **iniciar OAuth 2.0 con PKCE**, intercambiar el código en el servidor y **listar exclusivamente cuentas explícitamente DEMO**. No envía órdenes, no consulta saldos, no obtiene OTP y no automatiza trading. El bot existente de GitHub Pages no fue modificado.

## Despliegue
- Node.js 20+; ejecutar `node deriv-demo-server/server.mjs`.
- Configurar `DERIV_CLIENT_ID` con el ID de **PUDOSKY DEMO WEB**, `PUBLIC_BASE_URL` con la URL HTTPS real del servicio (sin barra final) y opcionalmente `PORT`.
- En Deriv Developers añadir como redirect URI **la URL HTTPS del servidor + `/callback`**, exactamente; la dirección antigua de GitHub Pages no sirve para este backend. Puede requerir nueva verificación de dominio.
- La aplicación OAuth debe tener habilitado `trade`, necesario para consultar las cuentas de Options; este permiso tiene capacidad de trading, por lo que debe autorizarse con cuidado.
- Abrir la URL HTTPS del servidor y pulsar Conectar; realizar el consentimiento solo en Deriv. **Nunca colocar tokens, Client Secrets o códigos en GitHub.**
- La lista mostrará únicamente cuentas explícitamente demo/virtual/practice. Si Deriv cambia el esquema, aparecerá vacía (bloqueo por defecto).

## Seguridad y límites
- Estado CSRF, PKCE, cookie HttpOnly/SameSite y Secure con HTTPS. Tokens tratados solo temporalmente en el servidor; nunca enviados al navegador ni guardados en repositorio.
- **Prueba individual, no producción**: almacenamiento de sesiones en memoria, se pierde al reiniciar el servicio. No hay balance ni órdenes.
- Un servicio gratuito puede suspenderse, y una web GitHub Pages no puede alojar un servidor Node.js.
- No conectar una cuenta con dinero real ni activar automatización en esta fase.

Documentación: https://developers.deriv.com/docs/intro/oauth/
