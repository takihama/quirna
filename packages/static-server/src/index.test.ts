import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { configScript, resolveUnderRoot, staticSite } from "./index";

let root: string;
let handler: (req: Request) => Promise<Response>;

beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), "quirna-static-"));
  writeFileSync(join(root, "index.html"), "<html><head></head><body>hi</body></html>");
  writeFileSync(join(root, "app.js"), "console.log(1);");
  writeFileSync(join(root, "terms.html"), "<html><head></head><body>terms</body></html>");
  // A file next to (not under) the served directory: must never be reachable.
  writeFileSync(join(root, "..", "quirna-static-secret.txt"), "secret");
  handler = staticSite({
    root,
    injectHead: configScript({ QUIRNA_API_URL: "http://api.test" }),
    cacheAssetsSeconds: 300,
  });
});

afterAll(() => {
  rmSync(root, { recursive: true, force: true });
  rmSync(join(root, "..", "quirna-static-secret.txt"), { force: true });
});

const get = (path: string) => handler(new Request(`http://site.test${path}`));

test("serves index.html with the injected head on / and unknown paths", async () => {
  for (const path of ["/", "/index.html", "/policies", "/nested/route", "/terms.js"]) {
    const res = await get(path);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/html");
    expect(res.headers.get("cache-control")).toBe("no-cache");
    const html = await res.text();
    expect(html).toContain('window.QUIRNA_API_URL = "http://api.test";');
    expect(html).toContain("</head>");
  }
});

test("serves files under root with the asset cache header", async () => {
  const res = await get("/app.js");
  expect(res.status).toBe(200);
  expect(await res.text()).toBe("console.log(1);");
  expect(res.headers.get("cache-control")).toBe("public, max-age=300");
});

test("without cacheAssetsSeconds an asset is no-cache, never header-less", async () => {
  // A missing header lets whatever CDN sits in front invent a TTL — Cloudflare
  // picks four hours, which hid a correct Console deploy for an afternoon
  // (ZUR-44). The default has to be an explicit answer.
  const bare = staticSite({ root });
  const res = await bare(new Request("http://site.test/app.js"));
  expect(res.headers.get("cache-control")).toBe("no-cache");
});

test("a path that escapes root falls back to index instead of the file", async () => {
  for (const path of [
    "/../quirna-static-secret.txt",
    "/..%2Fquirna-static-secret.txt",
    "/%2e%2e/quirna-static-secret.txt",
    "/a/../../quirna-static-secret.txt",
  ]) {
    const res = await get(path);
    expect(await res.text()).not.toContain("secret");
    expect(res.headers.get("content-type")).toContain("text/html");
  }
});

test("resolveUnderRoot keeps paths inside root", () => {
  expect(resolveUnderRoot("/srv/public", "/app.js")).toBe("/srv/public/app.js");
  expect(resolveUnderRoot("/srv/public", "/a/../b.css")).toBe("/srv/public/b.css");
  expect(resolveUnderRoot("/srv/public", "/../etc/passwd")).toBeNull();
  expect(resolveUnderRoot("/srv/public", "/%zz")).toBeNull();
});

test("a clean URL serves the matching .html page as-is, without the injected head", async () => {
  for (const path of ["/terms", "/terms/"]) {
    const res = await get(path);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/html");
    const html = await res.text();
    expect(html).toContain("terms");
    expect(html).not.toContain("QUIRNA_API_URL");
  }
});
