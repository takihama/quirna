import { config } from "./config";

export function json(data: unknown, status = 200): Response {
  return Response.json(data, { status });
}

export function error(
  message: string,
  status: number,
  headers?: Record<string, string>,
): Response {
  const res = json({ error: message }, status);
  if (!headers) return res;
  for (const [key, value] of Object.entries(headers)) res.headers.set(key, value);
  return res;
}

export function withCors(response: Response, req: Request): Response {
  const origin = req.headers.get("origin");
  const allowed = config.corsOrigins;
  if (!origin || !allowed.includes(origin)) return response;
  const headers = new Headers(response.headers);
  headers.set("access-control-allow-origin", origin);
  headers.set("access-control-allow-credentials", "true");
  headers.set("access-control-allow-headers", "authorization, content-type");
  headers.set("access-control-allow-methods", "GET, POST, PATCH, DELETE, OPTIONS");
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

export async function readJson(req: Request): Promise<unknown> {
  try {
    return await req.json();
  } catch {
    return null;
  }
}

/**
 * Best-effort caller address, for rate limiting only (not authentication —
 * headers are attacker-controlled unless something in front, like Coolify's
 * proxy, sets them honestly). Falls back to a single shared bucket when
 * neither header is present, e.g. in local dev with no proxy.
 */
export function clientIp(req: Request): string {
  return (
    req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    req.headers.get("x-real-ip") ||
    "anonymous"
  );
}
