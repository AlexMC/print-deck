#!/bin/sh
# Zips profiles/Print Deck+.streamDeckProfile.contents into the profile the plugin installs on first load.
set -eu
root=$(CDPATH= cd "$(dirname "$0")/.." && pwd)
source="$root/profiles/Print Deck+.streamDeckProfile.contents"
target="$root/me.alexcarvalho.printdeck.sdPlugin/profiles/Print Deck+.streamDeckProfile"
page=$(find "$source" -path '*/Profiles/*/manifest.json' | head -n 1)

# Keys and dials take their role from their position, so every slot must hold this plugin's action.
keys=$(jq '[.Controllers[] | select(.Type == "Keypad") | .Actions[] | select(.UUID == "me.alexcarvalho.printdeck.key")] | length' "$page")
dials=$(jq '[.Controllers[] | select(.Type == "Encoder") | .Actions[] | select(.UUID == "me.alexcarvalho.printdeck.dial")] | length' "$page")
if [ "$keys" != 8 ] || [ "$dials" != 4 ]; then
  echo "Profile needs 8 Print Deck keys and 4 dials; has $keys keys and $dials dials" >&2
  exit 1
fi

mkdir -p "$(dirname "$target")"
rm -f "$target"
(cd "$source" && zip -qrX "$target" . -x '.*')
echo "Wrote $target"
