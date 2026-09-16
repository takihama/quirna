import { join } from "node:path";
import { configScript, staticSite } from "@quirna/static-server";
import { config } from "./config";

// Public marketing site (quirna.com). Static files from ./public, same shape
// as apps/dashboard so Coolify can run both the same way. The console lives
// at console.quirna.com (apps/dashboard); this app never touches a session.

const port = config.port;

Bun.serve({
  port,
  hostname: "0.0.0.0",
  fetch: staticSite({
    root: join(import.meta.dir, "..", "public"),
    injectHead: configScript({
      QUIRNA_API_URL: config.apiUrl,
      QUIRNA_CONSOLE_URL: config.consoleUrl,
    }),
    cacheAssetsSeconds: 300,
  }),
});

console.log(`quirna site on http://127.0.0.1:${port}`);
