# ADR-0033: El pedido de la beta móvil sale de la Console

accepted — 2026-09-27. Toca [ADR-0022](./0022-dark-redesign.md) §2 ("no waitlist")
y aplica [ADR-0031](./0031-primeros-usuarios-beta-cerrada.md) §4 (beta cerrada).

## Contexto

Aprobar se hace solo en el teléfono, pero la app no está en ninguna tienda:
se distribuye por TestFlight (iOS) y closed testing (Play). Ningún lugar decía
cómo conseguirla. Los botones "Download on the App Store / Play Store" del
menú lateral de la Console estaban apagados.

Publicar el link público de TestFlight no es opción: la Console es de alta
libre (ADR-0022 §2), así que un link ahí es un link público, y la beta es
cerrada con onboarding concierge (ADR-0031 §4).

## Decisión

1. Los dos botones pasan a ser **"Request beta access"** (iOS · TestFlight,
   Android · Play). Tocarlo llama a `POST /v1/dashboard/beta-access` con
   `{ platform: "ios" | "android" }` y el botón queda en "Beta requested ✓".
2. **Misma tabla `waitlist`**, sin migración. El mail, el nombre y la
   Organization salen de la sesión, nunca del cuerpo del pedido, así que
   nadie puede anotar a otro. `source` acumula las plataformas
   (`console:ios+android`) para que pedir la segunda app no borre la primera.
3. Cada pedido nuevo (o de una plataforma nueva) avisa por mail a
   `hello@quirna.com`: es el default de `QUIRNA_WAITLIST_NOTIFY_TO`, para que
   una variable sin setear no pierda pedidos en silencio. Como las alertas de
   operador caen a esa misma dirección, también llegan ahí por defecto. La lista
   completa sigue en la ruta de admin.
4. **La invitación es manual y por email**: se agrega el mail al grupo externo
   de TestFlight / a la lista de testers de Play. No existe link público.
   El pedido también es la señal para arrancar el onboarding concierge.
5. Cuando las apps estén en las tiendas, los botones vuelven a ser links y
   este flujo se retira.

## Consecuencias

- `privacy.html` suma qué se guarda y que el mail se le pasa a Apple/Google
  para la invitación (ADR-0019).
- `POST /v1/waitlist` sigue público y sin formulario; ADR-0022 §2 sigue
  valiendo para el sitio.
