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
   */
  cacheAssetsSeconds?: number;
};

export type FetchHandler = (req: Request) => Promise<Response>;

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
    const html = await Bun.file(indexPath).text();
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
    if (await file.exists()) return new Response(file, { headers: assetHeaders });
    // Clean URLs for standalone pages: /terms serves terms.html. Served as-is,
    // without the injected head — those pages are plain documents.
    const page = Bun.file(`${target}.html`);
    if (!/\.[a-z0-9]+$/i.test(url.pathname) && (await page.exists())) {
      return new Response(page, {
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
