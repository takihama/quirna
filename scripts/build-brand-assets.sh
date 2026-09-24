#!/bin/bash
#
# Re-render the site's image assets from their sources in apps/site/brand and
# apps/site/public/favicon.svg. Run it on the Mac when the mark, the palette
# or the card's copy changes; the outputs are committed, so a deploy never
# runs this.
#
#   scripts/build-brand-assets.sh
#
# Produces, in apps/site/public/:
#   og.png              1200x630, the card Google/Slack/WhatsApp show
#   favicon.ico         16+32+48, what a crawler fetches from the root
#   favicon-96.png      the raster Google prefers for search results
#   apple-touch-icon.png 180x180, iOS home screen
#
# Needs: Google Chrome (headless renderer, so the card uses the same engine
# and webfonts the site does), macOS `sips`, and Bun for the .ico container.

set -euo pipefail

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
public="$root/apps/site/public"
brand="$root/apps/site/brand"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

chrome="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
[ -x "$chrome" ] || { echo "Google Chrome not found at $chrome" >&2; exit 1; }

shoot() { # shoot <url> <width> <height> <out>
  "$chrome" --headless --disable-gpu --hide-scrollbars \
    --force-device-scale-factor=2 --window-size="$2,$3" \
    --default-background-color=00000000 --virtual-time-budget=6000 \
    --screenshot="$4" "$1" 2>/dev/null
}

# The share card, rendered at 2x and resampled so the type stays crisp.
shoot "file://$brand/og.html" 1200 630 "$work/og.png"
sips -z 630 1200 "$work/og.png" --out "$public/og.png" >/dev/null
echo "og.png            $(sips -g pixelWidth -g pixelHeight "$public/og.png" | tail -2 | tr -d ' \n')"

# The mark, rasterized from the same SVG the browsers get.
icon_page() { # icon_page <size>
  printf '<html><body style="margin:0"><img src="%s/favicon.svg" width="%s" height="%s"></body></html>' \
    "file://$public" "$1" "$1" > "$work/icon.html"
}
for size in 16 32 48 96 180; do
  icon_page "$size"
  shoot "file://$work/icon.html" "$size" "$size" "$work/raw-$size.png"
  sips -z "$size" "$size" "$work/raw-$size.png" --out "$work/icon-$size.png" >/dev/null
done
cp "$work/icon-96.png" "$public/favicon-96.png"
cp "$work/icon-180.png" "$public/apple-touch-icon.png"

# An .ico is a directory of images; since Vista each entry may be a whole PNG,
# so the three sizes go in untouched.
bun --eval '
  const sizes = [16, 32, 48];
  const pngs = sizes.map((s) => Buffer.from(require("node:fs").readFileSync(`'"$work"'/icon-${s}.png`)));
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0); // reserved
  header.writeUInt16LE(1, 2); // 1 = icon
  header.writeUInt16LE(sizes.length, 4);
  let offset = 6 + sizes.length * 16;
  const entries = sizes.map((size, i) => {
    const e = Buffer.alloc(16);
    e.writeUInt8(size === 256 ? 0 : size, 0);
    e.writeUInt8(size === 256 ? 0 : size, 1);
    e.writeUInt8(0, 2); // colours in palette: 0 = truecolour
    e.writeUInt8(0, 3); // reserved
    e.writeUInt16LE(1, 4); // colour planes
    e.writeUInt16LE(32, 6); // bits per pixel
    e.writeUInt32LE(pngs[i].length, 8);
    e.writeUInt32LE(offset, 12);
    offset += pngs[i].length;
    return e;
  });
  require("node:fs").writeFileSync("'"$public"'/favicon.ico", Buffer.concat([header, ...entries, ...pngs]));
'

for f in favicon.ico favicon-96.png apple-touch-icon.png; do
  echo "$f $(wc -c < "$public/$f" | tr -d ' ') bytes"
done
