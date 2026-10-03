import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildVersion, configScript, resolveUnderRoot, staticSite } from "./index";

let root: string;
let handler: (req: Request) => Promise<Response>;

beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), "quirna-static-"));
  writeFileSync(
    join(root, "index.html"),
    '<html><head><link rel="stylesheet" href="/styles.css" /></head><body>hi<script src="/app.js" type="module"></script><script src="/missing.js"></script></body></html>',
  );
  writeFileSync(join(root, "styles.css"), "body{}");
  writeFileSync(join(root, "app.js"), "console.log(1);");
  // A module graph the way the Console ships one: no bundler, relative imports.
  mkdirSync(join(root, "js"));
  writeFileSync(
    join(root, "js", "main.js"),
    'import { a } from "./a.js";\nimport {\n  b,\n} from \'./b.js\';\nimport "./side.js";\nconst lazy = () => import("./a.js");\nconst sample = `import { Quirna } from "@quirna/sdk";`;\n',
  );
  writeFileSync(join(root, "js", "a.js"), 'export { b as a } from "./b.js";');
  writeFileSync(join(root, "js", "b.js"), "export const b = 1;");
  writeFileSync(join(root, "js", "side.js"), "");
  writeFileSync(
    join(root, "terms.html"),
    '<html><head><link rel="stylesheet" href="/styles.css" /></head><body>terms</body></html>',
  );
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
  for (const path of ["/", "/index.html", "/policies", "/nested/route"]) {
    const res = await get(path);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/html");
    expect(res.headers.get("cache-control")).toBe("no-cache");
    const html = await res.text();
    expect(html).toContain('window.QUIRNA_API_URL = "http://api.test";');
    expect(html).toContain("</head>");
  }
});

test("a missing path that names a file is a 404, not the home page", async () => {
  // index.html answered here for a while. To a crawler that made /favicon.ico
  // a broken image and /robots.txt a robots file written in HTML, and Google
  // drew a generic globe next to quirna.com.
  for (const path of ["/favicon.ico", "/robots.txt", "/sitemap.xml", "/terms.js"]) {
    const res = await get(path);
    expect(res.status).toBe(404);
    expect(res.headers.get("content-type")).toContain("text/plain");
  }
  // A route without an extension is still the single-page fallback.
  expect((await get("/pricing")).status).toBe(200);
});

test("serves files under root with the asset cache header", async () => {
  const res = await get("/app.js");
  expect(res.status).toBe(200);
  expect(await res.text()).toBe("console.log(1);");
  expect(res.headers.get("content-type")).toContain("javascript");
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

test("a path that escapes root never reaches the file", async () => {
  // Some of these the URL itself normalizes back under root, where they are
  // an ordinary miss (404); the encoded ones never resolve at all and get the
  // index. What matters in both cases is that the file is not served.
  for (const path of [
    "/../quirna-static-secret.txt",
    "/..%2Fquirna-static-secret.txt",
    "/%2e%2e/quirna-static-secret.txt",
    "/a/../../quirna-static-secret.txt",
  ]) {
    const res = await get(path);
    expect(await res.text()).not.toContain("secret");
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

const versionIn = (html: string, ref: string) =>
  html.match(new RegExp(`"${ref}\\?v=([a-z0-9]+)"`))?.[1];

test("index and clean pages point at assets by content version", async () => {
  const index = await (await get("/")).text();
  const css = versionIn(index, "/styles.css");
  expect(css).toBeTruthy();
  expect(versionIn(index, "/app.js")).toBeTruthy();
  // A reference to a file that is not there is left alone, not given a fake version.
  expect(index).toContain('src="/missing.js"');
  expect(versionIn(await (await get("/terms")).text(), "/styles.css")).toBe(css);
});

test("changing a file changes its version", async () => {
  const before = versionIn(await (await get("/")).text(), "/styles.css");
  writeFileSync(join(root, "styles.css"), "body{color:red}");
  const after = versionIn(await (await get("/")).text(), "/styles.css");
  expect(after).toBeTruthy();
  expect(after).not.toBe(before);
});

test("only the current version is cached as immutable", async () => {
  const v = versionIn(await (await get("/")).text(), "/app.js");
  const current = await get(`/app.js?v=${v}`);
  expect(current.headers.get("cache-control")).toBe("public, max-age=31536000, immutable");
  const stale = await get("/app.js?v=stale");
  expect(stale.headers.get("cache-control")).toBe("public, max-age=300");
});

test("a script's relative imports carry the build version, bare ones do not", async () => {
  const v = await buildVersion(root);
  const res = await get("/js/main.js");
  expect(res.headers.get("content-type")).toContain("javascript");
  const js = await res.text();
  expect(js).toContain(`from "./a.js?v=${v}"`);
  expect(js).toContain(`from './b.js?v=${v}'`);
  expect(js).toContain(`import "./side.js?v=${v}"`);
  expect(js).toContain(`import("./a.js?v=${v}")`);
  expect(js).toContain('from "@quirna/sdk"');
  // a.js is reached from main.js and from itself the same way: one URL, so
  // the browser loads one instance of it.
  expect(await (await get("/js/a.js")).text()).toBe(`export { b as a } from "./b.js?v=${v}";`);
});

test("every page and import shares one version, and any change moves all of them", async () => {
  const before = await buildVersion(root);
  const index = await (await get("/")).text();
  expect(versionIn(index, "/app.js")).toBe(before);
  expect(versionIn(index, "/styles.css")).toBe(before);
  // Only a module deep in the graph changes; the entry the HTML names did not.
  // Its URL has to move anyway, or the browser keeps the cached graph.
  writeFileSync(join(root, "js", "b.js"), "export const b = 2;");
  const after = await buildVersion(root);
  expect(after).not.toBe(before);
  expect(versionIn(await (await get("/")).text(), "/app.js")).toBe(after);
  expect(await (await get("/js/main.js")).text()).toContain(`from "./a.js?v=${after}"`);
});

test("a versioned script at the current version is immutable", async () => {
  const v = await buildVersion(root);
  const res = await get(`/js/main.js?v=${v}`);
  expect(res.headers.get("cache-control")).toBe("public, max-age=31536000, immutable");
  expect(res.headers.get("content-type")).toContain("javascript");
});
