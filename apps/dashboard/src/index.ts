import { join } from "node:path";

import { config } from "./config";

const port = config.port;
const root = join(import.meta.dir, "..", "public");

Bun.serve({
  port,
  hostname: "0.0.0.0",
  async fetch(req) {
    const url = new URL(req.url);
    const path = url.pathname === "/" ? "/index.html" : url.pathname;
    const file = Bun.file(join(root, path));
    if (await file.exists()) {
      return new Response(file);
    }
    const fallback = Bun.file(join(root, "index.html"));
    return new Response(fallback, {
      headers: { "content-type": "text/html; charset=utf-8" },
    });
  },
});

console.log(`checkpoint dashboard on http://127.0.0.1:${port}`);
