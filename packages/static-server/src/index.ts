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

/** A URL whose last segment carries an extension: it asks for a file, not a page. */
const LOOKS_LIKE_A_FILE = /\.[a-z0-9]+$/i;

/** Short content hash of a file, or null when it does not exist. */
async function versionOf(path: string): Promise<string | null> {
  const file = Bun.file(path);
  if (!(await file.exists())) return null;
  return Bun.hash(await file.arrayBuffer())
    .toString(36)
    .slice(0, 8);
}

/**
 * Appends `?v=<content hash>` to every root-relative .css/.js reference, so a
 * deploy changes the URL the browser asks for. Cloudflare rewrites any asset
 * TTL below four hours up to four hours — `no-cache` and `max-age=300`
 * included, measured on quirna.com and console.quirna.com 2026-09-19 — so a
 * header alone cannot make a deploy show up. A new URL can.
 */
export async function versionAssetRefs(html: string, root: string): Promise<string> {
  const versions = new Map<string, string | null>();
  for (const [, , ref] of html.matchAll(ASSET_REF)) {
    if (!ref || versions.has(ref)) continue;
    const path = resolveUnderRoot(root, ref);
    versions.set(ref, path ? await versionOf(path) : null);
  }
  return html.replace(ASSET_REF, (match, attr, ref) => {
    const v = versions.get(ref);
    return v ? `${attr}="${ref}?v=${v}"` : match;
  });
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
      // Only the URL the page currently points at is safe to cache forever;
      // a stale or made-up ?v= gets the ordinary header.
      const v = url.searchParams.get("v");
      if (v && v === (await versionOf(target))) {
        return new Response(file, { headers: { "cache-control": IMMUTABLE } });
      }
      return new Response(file, { headers: assetHeaders });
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
