import { join } from "node:path";

import { config } from "./config";

// Public marketing site (quirna.com). Static files from ./public, same shape
// as apps/dashboard so Coolify can run both the same way. The console lives
// at console.quirna.com (apps/dashboard); this app never touches a session.

const port = config.port;
const root = join(import.meta.dir, "..", "public");
const indexPath = join(root, "index.html");

async function renderIndex(): Promise<Response> {
  const html = await Bun.file(indexPath).text();
  const injected = html.replace(
    "</head>",
    `  <script>window.QUIRNA_API_URL = ${JSON.stringify(config.apiUrl)};</script>\n  </head>`,
  );
  return new Response(injected, {
    headers: {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-cache",
    },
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
    if (path.includes("..") || !(await file.exists())) return renderIndex();
    return new Response(file, {
      headers: { "cache-control": "public, max-age=300" },
    });
  },
});

console.log(`quirna site on http://127.0.0.1:${port}`);
