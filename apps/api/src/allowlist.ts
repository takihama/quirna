const PRIVATE_HOSTS = new Set(["localhost", "0.0.0.0"]);

function isPrivateIpv4(host: string): boolean {
  const parts = host.split(".").map((p) => Number(p));
  if (parts.length !== 4 || parts.some((n) => Number.isNaN(n))) return false;
  const [a, b] = parts as [number, number];
  if (a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 192 && b === 168) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  return false;
}

export function isPrivateHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (PRIVATE_HOSTS.has(host) || host === "::1") return true;
  return isPrivateIpv4(host);
}

export function validateCallbackUrl(
  url: string,
  prefixes: string[],
  allowInsecure: boolean,
): { ok: true; href: string } | { ok: false; error: string } {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return { ok: false, error: "callback_url is not a valid URL" };
  }

  if (parsed.protocol !== "https:") {
    if (!(allowInsecure && parsed.protocol === "http:")) {
      return { ok: false, error: "callback_url must be https" };
    }
  }

  if (isPrivateHost(parsed.hostname) && !allowInsecure) {
    return { ok: false, error: "callback_url must not target a private host" };
  }

  const href = parsed.href;
  const matched = prefixes.some((prefix) => href.startsWith(prefix));
  if (!matched) {
    return { ok: false, error: "callback_url is not on the org allowlist" };
  }

  return { ok: true, href };
}
