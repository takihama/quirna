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
  // IPv6 unique-local (fc00::/7) and link-local (fe80::/10).
  if (host.includes(":") && /^(f[cd]|fe[89ab])/.test(host)) return true;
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
  const matched = prefixes.some((prefix) => matchesPrefix(parsed, prefix));
  if (!matched) {
    return {
      ok: false,
      error: "callback_url is not on the org allowlist (Console → Webhooks)",
    };
  }

  return { ok: true, href };
}

/**
 * Normalize an allowlist entry as it is saved (ZUR-66): a valid https URL
 * (http only where insecure callbacks are allowed), not a private host, no
 * credentials, query or fragment. Stored as origin + path with no trailing
 * slash, so `https://hooks.acme.com/` and `https://hooks.acme.com` are the
 * same entry and the duplicate check can compare strings.
 */
export function normalizePrefix(
  raw: string,
  allowInsecure: boolean,
): { ok: true; prefix: string } | { ok: false; error: string } {
  let parsed: URL;
  try {
    parsed = new URL(raw.trim());
  } catch {
    return { ok: false, error: "enter a full URL, like https://hooks.example.com/quirna" };
  }
  if (parsed.protocol !== "https:" && !(allowInsecure && parsed.protocol === "http:")) {
    return { ok: false, error: "webhook URLs must be https" };
  }
  if (isPrivateHost(parsed.hostname) && !allowInsecure) {
    return { ok: false, error: "webhook URLs must not target a private host" };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, error: "webhook URLs must not carry credentials" };
  }
  if (parsed.search || parsed.hash) {
    return { ok: false, error: "an allowlist entry is a host and path, without ? or #" };
  }
  const path = parsed.pathname.replace(/\/+$/, "");
  return { ok: true, prefix: `${parsed.origin}${path}` };
}

/**
 * Does `url` fall under an allowlist entry? The same scheme and the exact
 * host and port, and a path that is the entry's path or below it at a `/`
 * boundary. Comparing text would let `https://hooks.acme.com` admit
 * `https://hooks.acme.com.attacker.net/…` — exactly what the allowlist is
 * there to stop a leaked API key from doing. Entries saved before prefixes
 * were normalized are parsed the same way; one that does not parse matches
 * nothing.
 */
export function matchesPrefix(url: URL, prefix: string): boolean {
  let entry: URL;
  try {
    entry = new URL(prefix);
  } catch {
    return false;
  }
  if (url.protocol !== entry.protocol || url.host !== entry.host) return false;
  const base = entry.pathname.replace(/\/+$/, "");
  return base === "" || url.pathname === base || url.pathname.startsWith(`${base}/`);
}
