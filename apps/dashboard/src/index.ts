import { join } from "node:path";
import { configScript, staticSite } from "@quirna/static-server";
import { config } from "./config";

// The console (console.quirna.com): static files from ./public. index.html
// gets the Google OAuth client id and the API origin injected as globals —
// the only server config the page needs. app.js still lets a devtools
// localStorage override win over this for dev/testing.
//
// Assets go out `no-cache` (the staticSite default): app.js and styles.css
// carry no content hash, so a cached pair can skew — new CSS against old JS,
// a combination that never shipped. The Console has few users and changes
// often, so revalidating every load is the cheap side of that trade.

const port = config.port;

Bun.serve({
  port,
  hostname: "0.0.0.0",
  fetch: staticSite({
    root: join(import.meta.dir, "..", "public"),
    injectHead: configScript({
      QUIRNA_GOOGLE_CLIENT_ID: config.googleClientId,
      QUIRNA_API_URL: config.apiUrl,
    }),
  }),
});

console.log(`quirna dashboard on http://127.0.0.1:${port}`);
