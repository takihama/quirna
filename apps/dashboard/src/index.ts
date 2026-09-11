import { join } from "node:path";

import { config } from "./config";

const port = config.port;
const root = join(import.meta.dir, "..", "public");
const indexPath = join(root, "index.html");

/**
 * Serves index.html with the Google OAuth client id and API origin injected
 * as globals — the server config the static page needs. app.js still lets a
 * devtools localStorage override win over this for dev/testing.
 */
async function renderIndex(): Promise<Response> {
  const html = await Bun.file(indexPath).text();
  const injected = html.replace(
    "</head>",
    `  <script>window.QUIRNA_GOOGLE_CLIENT_ID = ${JSON.stringify(config.googleClientId)};` +
      `window.QUIRNA_API_URL = ${JSON.stringify(config.apiUrl)};</script>\n  </head>`,
  );
  return new Response(injected, {
    headers: { "content-type": "text/html; charset=utf-8" },
  });
}

Bun.serve({
  port,
  hostname: "0.0.0.0",
  async fetch(req) {
    const url = new URL(req.url);
    const path = url.pathname === "/" ? "/index.html" : url.pathname;
    if (path === "/index.html") return renderIndex();
    const file = Bun.file(join(root, path));
    if (await file.exists()) {
      return new Response(file);
    }
    return renderIndex();
  },
});

console.log(`quirna dashboard on http://127.0.0.1:${port}`);
