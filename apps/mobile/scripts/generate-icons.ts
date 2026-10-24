/**
 * Draws every store and launcher asset from one source of truth: the app mark
 * in `src/components/logo.tsx` — a solid rounded square with an outlined
 * square inside it. Run `bun run scripts/generate-icons.ts` from `apps/mobile`
 * after changing the mark, and commit what it writes. Pass
 * `--icon-composer-only` to skip the Chrome renders.
 *
 * It also writes `assets/expo.icon`, the Icon Composer package iOS builds use
 * (`ios.icon` in app.json): a solid #16130F fill and one SVG layer with the
 * same glyph. That part is plain text — no Chrome — and runs first.
 *
 * Rendering is headless Chrome rather than a native image library on purpose:
 * the repo has no image toolchain, and Chrome is already on every machine that
 * runs the Playwright screenshots (see docs/adr/0022-dark-redesign.md).
 */
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const CHROME =
  process.env.CHROME_PATH ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";

const ROOT = join(import.meta.dir, "..");
const IMAGES = join(ROOT, "assets/images");
const STORE = join(ROOT, "assets/store");
const WORK = mkdtempSync(join(tmpdir(), "quirna-icons-"));

/** Palette from src/theme/tokens.ts. The icon is fixed, so it takes one scheme. */
const INK_DARK = "#16130F"; // light scheme `solid`
const CREAM = "#F6F4F0"; // light scheme `onSolid`
const PAPER_DARK = "#0B0D12"; // dark scheme `paper`
const INK_LIGHT = "#E8EAF0"; // dark scheme `solid`

/**
 * `Logo` draws the inner square at 32.7% of the tile with a 2.5% stroke, which
 * is right for a 104pt mark on a screen and vanishes at the 36-48px a launcher
 * actually renders. The icon keeps the drawing and opens it up so it survives
 * that size. See docs/adr/0024-app-icon.md.
 */
const GLYPH = 0.46; // inner square, share of the tile
const GLYPH_RADIUS = 0.3; // corner radius, share of the inner square
const STROKE = 0.03; // outline width, share of the tile

const FONT_600 = Bun.resolveSync(
  "@expo-google-fonts/instrument-sans/600SemiBold/InstrumentSans_600SemiBold.ttf",
  ROOT,
);
const FONT_400 = Bun.resolveSync(
  "@expo-google-fonts/instrument-sans/400Regular/InstrumentSans_400Regular.ttf",
  ROOT,
);

/**
 * The outlined square, centered in a `size` box. `tileShare` shrinks it to a
 * tile smaller than the canvas, which is what the Android adaptive safe zone
 * needs: the mask may crop everything outside the middle two thirds.
 */
function glyph(size: number, tileShare: number, color: string): string {
  const tile = size * tileShare;
  const side = tile * GLYPH;
  const stroke = tile * STROKE;
  const origin = (size - side) / 2;
  return `<rect x="${origin + stroke / 2}" y="${origin + stroke / 2}" width="${side - stroke}" height="${side - stroke}" rx="${side * GLYPH_RADIUS}" fill="none" stroke="${color}" stroke-width="${stroke}"/>`;
}

/** A whole tile: the rounded ground with the glyph on it. */
function tile(size: number, ground: string, mark: string, rounded = true): string {
  const rx = rounded ? size * 0.2 : 0;
  return `<rect width="${size}" height="${size}" rx="${rx}" fill="${ground}"/>${glyph(size, 1, mark)}`;
}

function svg(body: string, width: number, height = width): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">${body}</svg>`;
}

type Asset = {
  dir: string;
  name: string;
  width: number;
  height?: number;
  body: string;
  /** Store art must be opaque; launcher layers and splash art must not be. */
  transparent?: boolean;
};

function render({ dir, name, width, height = width, body, transparent }: Asset) {
  const page = join(WORK, `${name}.html`);
  writeFileSync(
    page,
    `<!doctype html><meta charset="utf-8"><style>
@font-face{font-family:"Instrument Sans";src:url("file://${FONT_600}") format("truetype");font-weight:600}
@font-face{font-family:"Instrument Sans";src:url("file://${FONT_400}") format("truetype");font-weight:400}
html,body{margin:0;padding:0;width:${width}px;height:${height}px;overflow:hidden;background:transparent}
</style>${body}`,
  );

  mkdirSync(dir, { recursive: true });
  const out = join(dir, `${name}.png`);
  const args = [
    "--headless=new",
    "--disable-gpu",
    "--hide-scrollbars",
    "--force-device-scale-factor=1",
    "--allow-file-access-from-files",
    `--window-size=${width},${height}`,
    `--screenshot=${out}`,
    ...(transparent ? ["--default-background-color=00000000"] : []),
    `file://${page}`,
  ];
  const result = spawnSync(CHROME, args, { encoding: "utf8" });
  if (result.status !== 0) {
    throw new Error(`${name}: Chrome exited ${result.status}\n${result.stderr}`);
  }
  console.log(`${name}.png  ${width}x${height}`);
}

/** Android gives the foreground a 108dp canvas and only promises the middle 72dp. */
const ANDROID_SAFE_ZONE = 2 / 3;

const ASSETS: Asset[] = [
  // Full bleed: iOS and Play apply their own corner mask, so shipping rounded
  // corners here would only round them twice.
  { dir: IMAGES, name: "icon", width: 1024, body: svg(tile(1024, INK_DARK, CREAM, false), 1024) },

  {
    dir: IMAGES,
    name: "android-icon-foreground",
    width: 1024,
    body: svg(glyph(1024, ANDROID_SAFE_ZONE, CREAM), 1024),
    transparent: true,
  },
  {
    dir: IMAGES,
    name: "android-icon-background",
    width: 1024,
    body: svg(`<rect width="1024" height="1024" fill="${INK_DARK}"/>`, 1024),
  },
  // Themed icons keep only the alpha channel; the fill is a placeholder.
  {
    dir: IMAGES,
    name: "android-icon-monochrome",
    width: 1024,
    body: svg(glyph(1024, ANDROID_SAFE_ZONE, "#FFFFFF"), 1024),
    transparent: true,
  },

  // The splash shows a whole tile, inverted for the dark background, because a
  // #16130F tile on #0B0D12 paper would be a rectangle nobody can see.
  {
    dir: IMAGES,
    name: "splash-icon",
    width: 512,
    body: svg(tile(512, INK_DARK, CREAM), 512),
    transparent: true,
  },
  {
    dir: IMAGES,
    name: "splash-icon-dark",
    width: 512,
    body: svg(tile(512, INK_LIGHT, PAPER_DARK), 512),
    transparent: true,
  },

  {
    dir: IMAGES,
    name: "favicon",
    width: 128,
    body: svg(tile(128, INK_DARK, CREAM), 128),
    transparent: true,
  },

  // Play listing art. 512x512 icon and a 1024x500 feature graphic, both opaque,
  // no rounded corners and no store badges — Play rejects those.
  { dir: STORE, name: "icon-512", width: 512, body: svg(tile(512, INK_DARK, CREAM, false), 512) },
  {
    dir: STORE,
    name: "feature-graphic-1024x500",
    width: 1024,
    height: 500,
    body: svg(
      `<rect width="1024" height="500" fill="${PAPER_DARK}"/>
       <g transform="translate(96,186)">${svg(tile(128, INK_LIGHT, PAPER_DARK), 128)}</g>
       <text x="256" y="238" font-family="Instrument Sans" font-weight="600" font-size="72" letter-spacing="-1.4" fill="${INK_LIGHT}">Quirna</text>
       <text x="258" y="292" font-family="Instrument Sans" font-weight="400" font-size="28" fill="rgba(232,234,240,.6)">Put a person in front of anything that matters.</text>`,
      1024,
      500,
    ),
  },
];

/** Icon Composer colors are 0-1 floats in extended sRGB. */
function extendedSrgb(hex: string): string {
  const channels = [1, 3, 5].map((i) =>
    (Number.parseInt(hex.slice(i, i + 2), 16) / 255).toFixed(5),
  );
  return `extended-srgb:${channels.join(",")},1.00000`;
}

/**
 * The Icon Composer package. Opaque dark fill, the cream glyph as the only
 * layer, no translucency: the mark is meant to read flat, not as glass.
 */
function writeIconComposer() {
  const dir = join(ROOT, "assets/expo.icon");
  rmSync(join(dir, "Assets"), { recursive: true, force: true });
  mkdirSync(join(dir, "Assets"), { recursive: true });
  writeFileSync(join(dir, "Assets/mark.svg"), `${svg(glyph(1024, 1, CREAM), 1024)}\n`);
  const icon = {
    fill: { solid: extendedSrgb(INK_DARK) },
    groups: [{ layers: [{ "image-name": "mark.svg", name: "mark" }] }],
    "supported-platforms": { circles: ["watchOS"], squares: "shared" },
  };
  writeFileSync(join(dir, "icon.json"), `${JSON.stringify(icon, null, 2)}\n`);
  // JSON.stringify breaks every array; let Biome lay it out the way `bun run check` expects.
  spawnSync("bunx", ["biome", "format", "--write", join(dir, "icon.json")], { cwd: ROOT });
  console.log("expo.icon  mark.svg + icon.json");
}

writeIconComposer();
if (!process.argv.includes("--icon-composer-only")) for (const asset of ASSETS) render(asset);
