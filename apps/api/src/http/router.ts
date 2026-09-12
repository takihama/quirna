/**
 * The API's router: method + path pattern → handler. Deliberately tiny
 * (see docs/adr/0010-bun-native-http.md for why there is no framework).
 *
 * Patterns are literal paths with `:name` segments, e.g.
 * `/v1/approvals/:id/decide`. A segment value is the raw, undecoded path
 * segment, exactly as the previous regex-based matching treated it.
 *
 * `mount(prefix, handler)` attaches an older-style dispatcher that owns a
 * whole prefix (`/v1/dashboard/`, `/v1/admin/`); it runs before the pattern
 * routes. New endpoints should be pattern routes, not mounts.
 */

export type RouteContext = {
  req: Request;
  url: URL;
  params: Record<string, string>;
};

export type RouteHandler = (ctx: RouteContext) => Response | Promise<Response>;

/** A dispatcher owning a path prefix. Returns null when the path is not its own. */
export type MountHandler = (req: Request, url: URL) => Response | Promise<Response> | null;

type Method = "GET" | "POST" | "PATCH" | "PUT" | "DELETE";

type Route = {
  method: Method;
  segments: string[];
  handler: RouteHandler;
};

type Mount = { prefix: string; handler: MountHandler };

function splitPath(pathname: string): string[] {
  // "/v1/approvals/abc" → ["v1", "approvals", "abc"]; a trailing slash is
  // not tolerated, matching the previous exact-string comparisons.
  return pathname.split("/").slice(1);
}

function matchSegments(pattern: string[], actual: string[]): Record<string, string> | null {
  if (pattern.length !== actual.length) return null;
  const params: Record<string, string> = {};
  for (let i = 0; i < pattern.length; i++) {
    const expected = pattern[i]!;
    const value = actual[i]!;
    if (expected.startsWith(":")) {
      if (!value) return null;
      params[expected.slice(1)] = value;
    } else if (expected !== value) {
      return null;
    }
  }
  return params;
}

export class Router {
  private readonly routes: Route[] = [];
  private readonly mounts: Mount[] = [];

  on(method: Method, path: string, handler: RouteHandler): this {
    this.routes.push({ method, segments: splitPath(path), handler });
    return this;
  }

  get(path: string, handler: RouteHandler): this {
    return this.on("GET", path, handler);
  }

  post(path: string, handler: RouteHandler): this {
    return this.on("POST", path, handler);
  }

  patch(path: string, handler: RouteHandler): this {
    return this.on("PATCH", path, handler);
  }

  delete(path: string, handler: RouteHandler): this {
    return this.on("DELETE", path, handler);
  }

  mount(prefix: string, handler: MountHandler): this {
    this.mounts.push({ prefix, handler });
    return this;
  }

  /** Resolve a request to a response, or null when nothing matched. */
  async dispatch(req: Request, url: URL): Promise<Response | null> {
    for (const mount of this.mounts) {
      if (!url.pathname.startsWith(mount.prefix)) continue;
      const response = mount.handler(req, url);
      if (response) return await response;
    }
    const actual = splitPath(url.pathname);
    for (const route of this.routes) {
      if (route.method !== req.method) continue;
      const params = matchSegments(route.segments, actual);
      if (!params) continue;
      return await route.handler({ req, url, params });
    }
    return null;
  }
}
