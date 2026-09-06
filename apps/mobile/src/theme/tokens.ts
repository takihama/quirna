/**
 * Palette lifted verbatim from the Claude Design canvas (Approvals.dc.html).
 * `ink(alpha)` reproduces the design's `rgba(var(--ink-rgb), a)` idiom.
 */
export type Scheme = "light" | "dark";

type Rgb = readonly [number, number, number];

const INK: Record<Scheme, Rgb> = {
  light: [22, 19, 15],
  dark: [242, 239, 234],
};

const PAPER: Record<Scheme, Rgb> = {
  light: [246, 244, 240],
  dark: [20, 19, 18],
};

function rgba([r, g, b]: Rgb, alpha: number): string {
  return `rgba(${r},${g},${b},${alpha})`;
}

export function buildTokens(scheme: Scheme) {
  const light = scheme === "light";
  return {
    scheme,
    paper: light ? "#F6F4F0" : "#141312",
    card: light ? "#FFFFFF" : "#1D1B19",
    solid: light ? "#16130F" : "#F2EFEA",
    onSolid: light ? "#F6F4F0" : "#141312",
    inkHex: light ? "#16130F" : "#F2EFEA",
    ok: light ? "#1F5C46" : "#7FBF9E",
    ok2: light ? "#2F6350" : "#7FBF9E",
    bad: light ? "#8E2B1C" : "#E08D7C",
    crit: light ? "#B4331F" : "#E88F7B",
    warn: light ? "#9A6816" : "#D9AC63",
    critBg: light ? "rgba(180,51,31,.07)" : "rgba(232,143,123,.12)",
    warnBg: light ? "rgba(154,104,22,.08)" : "rgba(217,172,99,.12)",
    okBg: light ? "rgba(47,99,80,.07)" : "rgba(127,191,158,.1)",
    okBg2: light ? "rgba(31,92,70,.12)" : "rgba(127,191,158,.16)",
    badBg: light ? "rgba(142,43,28,.1)" : "rgba(224,141,124,.14)",
    sheet: light ? "#16130F" : "#0D0C0B",
    /** Lock-screen backdrop is always dark in the design. */
    lockBackdrop: "#191614",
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
