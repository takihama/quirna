const ip = (await Bun.$`ipconfig getifaddr en0`.text()).trim();
const url = `exp://${ip}:8081`;

console.log("");
console.log("  Expo Go");
console.log(`  Type this URL in the app, or scan the QR if it appears:`);
console.log(`  ${url}`);
console.log("");

await Bun.$`bunx --yes qrcode-terminal ${url}`.nothrow();

const env = { ...process.env };
delete env.CI;

/*
 * A phone on the Wi-Fi reaches the local API at this Mac's LAN address,
 * which the router changes from time to time — and a stale IP in
 * apps/mobile/.env leaves Expo Go on "Loading…" with no error. So when the
 * configured URL is a local one (a private IP, localhost, the emulator's
 * 10.0.2.2), point it at this run's IP; a real API (https://api.quirna.com)
 * is left alone. Expo reads process env before .env, so this wins.
 */
const apiPort = Number(process.env.PORT ?? 3000);
const configured = process.env.EXPO_PUBLIC_API_URL ?? (await mobileEnv("EXPO_PUBLIC_API_URL"));
if (ip && (!configured || isLocal(configured))) {
  env.EXPO_PUBLIC_API_URL = `http://${ip}:${apiPort}`;
  if (configured && configured !== env.EXPO_PUBLIC_API_URL) {
    console.log(`  API: ${env.EXPO_PUBLIC_API_URL} (apps/mobile/.env says ${configured})`);
  } else {
    console.log(`  API: ${env.EXPO_PUBLIC_API_URL}`);
  }
  console.log("");
}

async function mobileEnv(key: string): Promise<string | undefined> {
  const file = Bun.file(`${import.meta.dir}/../.env`);
  if (!(await file.exists())) return undefined;
  const line = (await file.text()).split("\n").find((l) => l.trim().startsWith(`${key}=`));
  return line?.slice(line.indexOf("=") + 1).trim() || undefined;
}

function isLocal(url: string): boolean {
  try {
    const host = new URL(url).hostname;
    return (
      host === "localhost" ||
      /^127\./.test(host) ||
      /^10\./.test(host) ||
      /^192\.168\./.test(host) ||
      /^172\.(1[6-9]|2\d|3[01])\./.test(host)
    );
  } catch {
    return false;
  }
}
if (env.TERM === "dumb" || !env.TERM) {
  env.TERM = "xterm-256color";
}

// --clear: EXPO_PUBLIC_* is inlined into the bundle, and a cached bundle
// would keep yesterday's IP.
const expo = Bun.spawn(["bunx", "expo", "start", "--lan", "--go", "--clear"], {
  cwd: `${import.meta.dir}/..`,
  stdin: "inherit",
  stdout: "inherit",
  stderr: "inherit",
  env,
});

process.exit(await expo.exited);
