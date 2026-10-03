/**
 * Terminal output sized for a screen recording: one idea per line, details
 * dimmed, no protocol internals.
 */
const color = process.stdout.isTTY && !Bun.env.NO_COLOR;
const paint = (code: number) => (text: string) => (color ? `\x1b[${code}m${text}\x1b[0m` : text);

export const bold = paint(1);
export const dim = paint(2);
export const green = paint(32);
export const red = paint(31);
export const yellow = paint(33);

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export function banner(): void {
  console.log();
  console.log("╭──────────────────────────────╮");
  console.log(`│   🤖  ${bold("AGENTIC PAYMENT DEMO")}   │`);
  console.log("╰──────────────────────────────╯");
  console.log(dim("  Quirna · x402 · Base Sepolia"));
}

/** A beat between lines so a viewer can read along; the work itself isn't slowed. */
export async function step(icon: string, text: string): Promise<void> {
  await pause(400);
  console.log();
  console.log(`${icon} ${text}`);
}

export function detail(text: string): void {
  console.log(`   ${dim(text)}`);
}

export function rows(pairs: [string, string][]): void {
  const width = Math.max(...pairs.map(([label]) => label.length));
  for (const [label, value] of pairs) {
    console.log(`   ${dim(label.padEnd(width))}  ${value}`);
  }
}

export function warn(text: string): void {
  console.error(`   ${yellow(text)}`);
}

let spinner: ReturnType<typeof setInterval> | undefined;
let waitingLine = "";

/** The line the video holds on while the phone is in frame. */
export function waiting(text: string): void {
  console.log();
  waitingLine = `⏸  ${yellow(text)}`;
  if (!process.stdout.isTTY) {
    console.log(waitingLine);
    return;
  }
  const frames = "⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏";
  let i = 0;
  const draw = () => process.stdout.write(`\r${waitingLine} ${dim(frames[i++ % frames.length]!)}`);
  draw();
  spinner = setInterval(draw, 80);
}

export function stopWaiting(): void {
  if (!spinner) return;
  clearInterval(spinner);
  spinner = undefined;
  process.stdout.write(`\r\x1b[2K${waitingLine}\n`);
}

export async function footer(): Promise<void> {
  await pause(600);
  console.log();
  console.log(bold("Agent → Approval → Execution → Audit"));
  console.log(dim("Nothing moves until someone says yes."));
  console.log();
}

export function shortAddress(address: string): string {
  return address.length > 14 ? `${address.slice(0, 6)}…${address.slice(-4)}` : address;
}
