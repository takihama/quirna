import { join } from "node:path";
import { configScript, staticSite } from "@quirna/static-server";
import { config } from "./config";

// The console (console.quirna.com): static files from ./public. index.html
// gets the Google OAuth client id and the API origin injected as globals —
// the only server config the page needs. `js/config.js` still lets a devtools
// localStorage override win over this for dev/testing.
//
// No bundler, so the browser loads the module graph under js/ file by file,
// and a cached set could skew: new CSS against old JS, or two modules from
// different deploys, a combination that never shipped. Sending `no-cache`
// (the staticSite default) does not prevent that, because Cloudflare raises
// it to four hours. What does is that staticSite gives every reference, the
// HTML's and each `import`, one version for the whole deploy, so a page only
// ever loads files from one deploy (`buildVersion`).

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
