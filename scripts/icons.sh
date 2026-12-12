#!/bin/sh
# Draws the plugin's icons, and the Marketplace app icon: a pixel nozzle over a first layer. Needs rsvg-convert.
set -eu
root=$(CDPATH= cd "$(dirname "$0")/.." && pwd)
imgs="$root/me.alexcarvalho.printdeck.sdPlugin/imgs"
mkdir -p "$imgs"
glyph='<path d="M4 2h12v4h-12zM6 6h8v3h-8zM8 9h4v3h-4zM9 12h2v2h-2zM1 17h18v2h-18z"/>'
printf '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20" fill="#ffffff">%s</svg>\n' "$glyph" > "$imgs/action-icon.svg"
printf '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 144 144"><rect width="144" height="144" fill="#000000"/></svg>\n' > "$imgs/key.svg"
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT HUP INT TERM
cat > "$work/plugin.svg" <<SVG
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 144 144">
  <rect width="144" height="144" rx="30" fill="#11111b"/>
  <svg x="27" y="16" width="90" height="90" viewBox="0 0 20 20" fill="#89b4fa">$glyph</svg>
  <text x="72" y="130" font-family="Menlo" font-weight="700" font-size="22" fill="#cdd6f4" text-anchor="middle">print</text>
</svg>
SVG
printf '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20" fill="#ffffff">%s</svg>\n' "$glyph" > "$work/category.svg"
rsvg-convert -w 256 -h 256 "$work/plugin.svg" -o "$imgs/plugin-icon.png"
rsvg-convert -w 512 -h 512 "$work/plugin.svg" -o "$imgs/plugin-icon@2x.png"
mkdir -p "$root/artifacts/marketplace"
rsvg-convert -w 288 -h 288 "$work/plugin.svg" -o "$root/artifacts/marketplace/app-icon.png"
rsvg-convert -w 28 -h 28 "$work/category.svg" -o "$imgs/category-icon.png"
rsvg-convert -w 56 -h 56 "$work/category.svg" -o "$imgs/category-icon@2x.png"
echo "Wrote icons to $imgs"
