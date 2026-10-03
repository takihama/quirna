import { join, resolve, sep } from "node:path";

/**
 * The one static file server behind apps/dashboard and apps/site: files from
 * a `public/` directory, `index.html` for `/` and for any path that is not a
 * file (single-page fallback), and a hook to inject runtime config into the
 * page's <head> so a deployment needs env vars, not a build step.
 */
export type StaticSiteOptions = {
  /** Absolute path of the directory to serve. Nothing outside it is ever read. */
  root: string;
  /** HTML appended just before `</head>` of index.html (e.g. a config script). */
  injectHead?: string;
  /**
   * `Cache-Control: public, max-age=N` on non-HTML files. Omitted or 0 sends
   * `no-cache`, which is the safe answer, not the absent one: with no header
   * at all a CDN in front picks its own TTL. Cloudflare's default for static
   * extensions is four hours, which is how a correct Console deploy stayed
   * invisible and looked broken (ZUR-44). Cache deliberately or not at all.
   * Cloudflare's Browser Cache TTL still raises whatever this sends to four
   * hours, so what actually makes a deploy visible is the versioned URL
   * (`versionAssetRefs`); this header only matters without Cloudflare.
   */
  cacheAssetsSeconds?: number;
};

export type FetchHandler = (req: Request) => Promise<Response>;

/** A year: a versioned URL never changes content, so it never needs rechecking. */
const IMMUTABLE = "public, max-age=31536000, immutable";

// Root-relative stylesheet and script references in served HTML.
const ASSET_REF = /\b(href|src)="(\/[^"?#]+\.(?:css|js))"/g;

// Relative module specifiers in a served script: `from "./x.js"`,
// `import "./x.js"`, `import("./x.js")`. Bare specifiers are left alone; the
// site shows `from "@quirna/sdk"` inside a code sample.
const MODULE_REF = /\b(from|import)(\s*\(?\s*)(["'])(\.{1,2}\/[^"'?#\s]+\.js)\3/g;

/** Every stylesheet and script under root, whatever the directory. */
const ASSETS = new Bun.Glob("**/*.{css,js}");

/** A URL whose last segment carries an extension: it asks for a file, not a page. */
const LOOKS_LIKE_A_FILE = /\.[a-z0-9]+$/i;

const builds = new Map<string, { signature: string; version: string }>();

/**
 * One version for every stylesheet and script under root: a hash of all of
 * them together. A hash per file is not enough once scripts import each
 * other. The Console's app.js imports ./actions.js, which imports ./store.js;
 * if only store.js changes, actions.js keeps its URL, and the browser runs a
 * cached actions.js against whichever store.js it gets. One version for the
 * whole deploy moves every URL at once, so a page only ever loads files from a
 * single deploy.
 *
 * Rehashed only when a file's size or mtime moves. In production the files
 * are baked into the image, so that is once per process.
 */
export async function buildVersion(root: string): Promise<string> {
  const paths = (await Array.fromAsync(ASSETS.scan({ cwd: root }))).sort();
  const signature = paths
    .map((path) => {
      const file = Bun.file(join(root, path));
      return `${path}:${file.size}:${file.lastModified}`;
    })
    .join("|");
  const cached = builds.get(root);
  if (cached?.signature === signature) return cached.version;
  const hasher = new Bun.CryptoHasher("sha256");
  for (const path of paths) {
    hasher.update(path);
    hasher.update(await Bun.file(join(root, path)).arrayBuffer());
  }
  const version = hasher.digest("hex").slice(0, 8);
  builds.set(root, { signature, version });
  return version;
}

/**
 * Appends `?v=<build version>` to every root-relative .css/.js reference, so a
 * deploy changes the URL the browser asks for. Cloudflare rewrites any asset
 * TTL below four hours up to four hours — `no-cache` and `max-age=300`
 * included, measured on quirna.com and console.quirna.com 2026-09-19 — so a
 * header alone cannot make a deploy show up. A new URL can.
 */
export async function versionAssetRefs(html: string, root: string): Promise<string> {
  const version = await buildVersion(root);
  const exists = new Map<string, boolean>();
  for (const [, , ref] of html.matchAll(ASSET_REF)) {
    if (!ref || exists.has(ref)) continue;
    const path = resolveUnderRoot(root, ref);
    exists.set(ref, path ? await Bun.file(path).exists() : false);
  }
  return html.replace(ASSET_REF, (match, attr, ref) =>
    exists.get(ref) ? `${attr}="${ref}?v=${version}"` : match,
  );
}

/**
 * The same for a script's own imports. Versioning only the entry in the HTML
 * left every module it imports at a bare URL that Cloudflare had the browser
 * keep for four hours: a fix in actions.js was live and the Console still ran
 * the old one (2026-10-03). Every import of a module gets the same URL, so it
 * still loads once and is shared, as an ES module must be.
 */
export function versionModuleRefs(js: string, version: string): string {
  return js.replace(
    MODULE_REF,
    (_, keyword, gap, quote, spec) => `${keyword}${gap}${quote}${spec}?v=${version}${quote}`,
  );
}

/** Absolute path under `root` for a URL path, or null when it would escape root. */
export function resolveUnderRoot(root: string, pathname: string): string | null {
  let decoded: string;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return null;
  }
  const base = resolve(root);
  const target = resolve(base, `.${decoded}`);
  if (target !== base && !target.startsWith(base + sep)) return null;
  return target;
}

export function staticSite(options: StaticSiteOptions): FetchHandler {
  const root = resolve(options.root);
  const indexPath = join(root, "index.html");
  const injectHead = options.injectHead ?? "";
  const assetHeaders: Record<string, string> = {
    "cache-control":
      options.cacheAssetsSeconds && options.cacheAssetsSeconds > 0
        ? `public, max-age=${options.cacheAssetsSeconds}`
        : "no-cache",
  };

  async function renderIndex(): Promise<Response> {
    const html = await versionAssetRefs(await Bun.file(indexPath).text(), root);
    const injected = injectHead ? html.replace("</head>", `${injectHead}\n  </head>`) : html;
    return new Response(injected, {
      headers: {
        "content-type": "text/html; charset=utf-8",
        "cache-control": "no-cache",
      },
    });
  }

  return async (req: Request): Promise<Response> => {
    const url = new URL(req.url);
    if (url.pathname === "/" || url.pathname === "/index.html") return renderIndex();
    const target = resolveUnderRoot(root, url.pathname);
    if (!target || target === indexPath) return renderIndex();
    const file = Bun.file(target);
    if (await file.exists()) {
      const isScript = target.endsWith(".js");
      const v = url.searchParams.get("v");
      const version = v || isScript ? await buildVersion(root) : "";
      // Only the URL the page currently points at is safe to cache forever;
      // a stale or made-up ?v= gets the ordinary header.
      const headers = v && v === version ? { "cache-control": IMMUTABLE } : assetHeaders;
      if (isScript) {
        return new Response(versionModuleRefs(await file.text(), version), {
          headers: { ...headers, "content-type": "text/javascript; charset=utf-8" },
        });
      }
      return new Response(file, { headers });
    }
    if (LOOKS_LIKE_A_FILE.test(url.pathname)) {
      // A path that names a file and has none is a miss, not the home page.
      // Answering index.html to /favicon.ico is a broken image to every
      // crawler that asks for one, and to /robots.txt a robots file made of
      // HTML. Google drew a generic globe next to quirna.com for it.
      return new Response("Not found", {
        status: 404,
        headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-cache" },
      });
    }
    // Clean URLs for standalone pages: /terms serves terms.html. Served as-is,
    // without the injected head — those pages are plain documents.
    const page = Bun.file(`${target}.html`);
    if (await page.exists()) {
      return new Response(await versionAssetRefs(await page.text(), root), {
        headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-cache" },
      });
    }
    return renderIndex();
  };
}

/** `<script>` that sets `window.<name>` globals from server-side config. */
export function configScript(values: Record<string, unknown>): string {
  const assignments = Object.entries(values)
    .map(([name, value]) => `window.${name} = ${JSON.stringify(value)};`)
    .join("");
  return `  <script>${assignments}</script>`;
}
