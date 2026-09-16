/**
 * Palette lifted verbatim from the Claude Design canvas (Approvals Dark New.dc.html):
 * its `[data-theme]` block is the light set, `[data-theme="dark"]` the dark one.
 * `ink(alpha)` reproduces the design's `rgba(var(--ink-rgb), a)` idiom.
 */
export type Scheme = "light" | "dark";

type Rgb = readonly [number, number, number];

const INK: Record<Scheme, Rgb> = {
  light: [22, 19, 15],
  dark: [232, 234, 240],
};

const PAPER: Record<Scheme, Rgb> = {
  light: [246, 244, 240],
  dark: [11, 13, 18],
};

function rgba([r, g, b]: Rgb, alpha: number): string {
  return `rgba(${r},${g},${b},${alpha})`;
}

export function buildTokens(scheme: Scheme) {
  const light = scheme === "light";
  return {
    scheme,
    paper: light ? "#F6F4F0" : "#0B0D12",
    card: light ? "#FFFFFF" : "#12151C",
    solid: light ? "#16130F" : "#E8EAF0",
    onSolid: light ? "#F6F4F0" : "#0B0D12",
    inkHex: light ? "#16130F" : "#E8EAF0",
    ok: light ? "#1F5C46" : "#7FBF9E",
    ok2: light ? "#2F6350" : "#7FBF9E",
    bad: light ? "#8E2B1C" : "#E08D7C",
    crit: light ? "#B4331F" : "#E88F7B",
    warn: light ? "#9A6816" : "#E0A33E",
    critBg: light ? "rgba(180,51,31,.07)" : "rgba(232,143,123,.12)",
    warnBg: light ? "rgba(154,104,22,.08)" : "rgba(224,163,62,.12)",
    okBg: light ? "rgba(47,99,80,.07)" : "rgba(127,191,158,.1)",
    okBg2: light ? "rgba(31,92,70,.12)" : "rgba(127,191,158,.16)",
    badBg: light ? "rgba(142,43,28,.1)" : "rgba(224,141,124,.14)",
    sheet: light ? "#16130F" : "#07080C",
    /** Sweep colors inside the hold buttons (`--ok-fill` / `--bad-fill`). */
    okFill: light ? "#1F5C46" : "#2C7A58",
    badFill: light ? "#8E2B1C" : "#A8402E",
    /** Glows behind the Launch mark and the receipt badge (`--halo-*`). */
    haloAmber: light ? "rgba(224,163,62,.55)" : "rgba(224,163,62,.22)",
    haloAmberSoft: light ? "rgba(224,163,62,.18)" : "rgba(224,163,62,.06)",
    haloOk: light ? "rgba(47,99,80,.4)" : "rgba(127,191,158,.24)",
    haloOkSoft: light ? "rgba(47,99,80,.14)" : "rgba(127,191,158,.07)",
    haloBad: light ? "rgba(142,43,28,.3)" : "rgba(224,141,124,.12)",
    /** Lock-screen backdrop is always dark in the design. */
    lockBackdrop: "#0B0D12",
    /** The "on solid" white used on colored buttons regardless of scheme. */
    onColor: "#F6F4F0",
    ink: (alpha = 1) => rgba(INK[scheme], alpha),
    paperAlpha: (alpha: number) => rgba(PAPER[scheme], alpha),
    /** Border used for cards everywhere: 1px ink at 8%. */
    line: rgba(INK[scheme], 0.08),
    lineSoft: rgba(INK[scheme], 0.06),
  } as const;
}

export type Tokens = ReturnType<typeof buildTokens>;

export type Tier = "routine" | "elevated" | "critical";

export function tierInk(t: Tokens, tier: Tier): string {
  return tier === "critical" ? t.crit : tier === "elevated" ? t.warn : t.ok2;
}

export function tierBg(t: Tokens, tier: Tier): string {
  return tier === "critical" ? t.critBg : tier === "elevated" ? t.warnBg : t.okBg;
}

/** Countdown color: red under 30 minutes, amber under 90, muted otherwise. */
export function clockInk(t: Tokens, msLeft: number): string {
  if (!Number.isFinite(msLeft)) return t.ink(0.45);
  const minutes = msLeft / 60_000;
  return minutes <= 30 ? t.crit : minutes <= 90 ? t.warn : t.ink(0.45);
}
