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
if (env.TERM === "dumb" || !env.TERM) {
  env.TERM = "xterm-256color";
}

const expo = Bun.spawn(["bunx", "expo", "start", "--lan", "--go"], {
  cwd: `${import.meta.dir}/..`,
  stdin: "inherit",
  stdout: "inherit",
  stderr: "inherit",
  env,
});

process.exit(await expo.exited);
