#!/bin/sh
# Regenerates the fonts compiled into both images (docs/design-display-drawing.md, decision 11).
# Montserrat at 1 or 2 bits per pixel with strong hinting: hard-edged glyphs that stay on the pixel
# grid of a 128 px panel (the 4-bit built-ins blur one-pixel stems into two grey columns).
# UNSCII 8/16 and Montserrat 24 are LVGL built-ins switched on in lv_conf.h (patches/0002-*).
# Needs Node (source .tools/env.sh); the converter is pinned by version through npx.
set -e
HERE=$(cd "$(dirname "$0")" && pwd)
OUT=$HERE/../cmodules/spotpear_fonts
TTF=$HERE/../../.tools/lv_micropython/user_modules/lv_binding_micropython/lvgl/scripts/built_in_font/Montserrat-Medium.ttf
CONV="npx --yes lv_font_conv@1.5.3"
gen() { # name size bpp
  $CONV --font "$TTF" -r 0x20-0x7F --size "$2" --bpp "$3" --autohint-strong \
        --format lvgl --no-compress --no-prefilter -o "$OUT/$1.c"
  # The converter writes an absolute font path into the header comment; keep the file reproducible.
  sed -i "s|--font [^ ]*Montserrat-Medium.ttf|--font Montserrat-Medium.ttf|" "$OUT/$1.c"
  echo "$1: size $2, $3 bpp, $(wc -c < "$OUT/$1.c") bytes"
}
gen spotpear_montserrat_12 12 1
gen spotpear_montserrat_14 14 2
gen spotpear_montserrat_16 16 1
