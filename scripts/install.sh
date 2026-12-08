#!/bin/sh
# Builds Print Deck and links it into Stream Deck.
#   sh scripts/install.sh            build, link, reload
#   sh scripts/install.sh --profile  also offer the Stream Deck+ profile for import
set -eu
root=$(CDPATH= cd "$(dirname "$0")/.." && pwd)
plugin="$root/me.alexcarvalho.printdeck.sdPlugin"
uuid=me.alexcarvalho.printdeck
installed="$HOME/Library/Application Support/com.elgato.StreamDeck/Plugins/$uuid.sdPlugin"
streamdeck="$root/node_modules/.bin/streamdeck"
offer_profile=false
[ "${1:-}" = "--profile" ] && offer_profile=true

if [ "$(uname -s)" != Darwin ]; then
  echo "Print Deck runs on macOS." >&2
  exit 1
fi

cd "$root"
[ -d node_modules ] || npm install --no-audit --no-fund
npm run --silent build
sh scripts/package-profile.sh

# Developer mode lets the CLI restart a linked plugin after each build.
"$streamdeck" dev >/dev/null
if [ ! -e "$installed" ]; then
  "$streamdeck" link "$plugin"
  offer_profile=true
  # Stream Deck only discovers plugins when it starts.
  echo "Restarting Stream Deck to load the new plugin"
  old_pid=$(pgrep -x "Stream Deck" | head -n 1 || true)
  osascript -e 'quit app id "com.elgato.StreamDeck"' >/dev/null 2>&1 || true
  waited=0
  # Stream Deck may relaunch itself, so wait for the old process rather than for none.
  while [ -n "$old_pid" ] && kill -0 "$old_pid" 2>/dev/null; do
    if [ "$waited" -eq 40 ]; then
      echo "Stream Deck didn't quit; restart it yourself to load the plugin." >&2
      break
    fi
    sleep 0.5
    waited=$((waited + 1))
  done
  pgrep -xq "Stream Deck" || open -g -b com.elgato.StreamDeck
  sleep 5
else
  "$streamdeck" restart "$uuid" || echo "Restart Stream Deck to load the plugin." >&2
fi

if [ ! -s "${XDG_CONFIG_HOME:-$HOME/.config}/print-deck/printers.json" ]; then
  echo "No printers set up yet: run 'npm run setup'."
fi
if $offer_profile; then
  # Importing while the plugin is still reloading makes Stream Deck drop the plugin until it restarts.
  sleep 5
  open "$plugin/profiles/Print Deck+.streamDeckProfile"
  echo "Accept the profile import in Stream Deck, then pick 'Print Deck+' on your Stream Deck+."
fi
echo "Print Deck is installed."
