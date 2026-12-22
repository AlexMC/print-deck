# Print Deck

A Stream Deck+ panel for Bambu Lab printers: both printers at a glance, the plate being printed, the AMS spools, nozzle, bed and chamber temperatures with their recent history, and alerts when a print finishes, fails, or needs you. In the same 8-bit Arcade look as [Rex Deck](https://github.com/AlexMC/rex-deck).

Everything runs on your network: no Bambu account, no cloud, no telemetry.

![Print Deck on a Stream Deck+: two printers, the plate, alerts, AMS spools, and the X1C's temperatures](artifacts/preview/home.png)

| Both printers on the screen | Controls for one printer |
| --- | --- |
| ![The touch strip showing both printers' progress](artifacts/preview/both.png) | ![Pause, stop, light, speed, preheat, cool down](artifacts/preview/controls.png) |

## Install

Needs macOS, the Stream Deck app 7.1+, a Stream Deck+, and `ffmpeg` for the camera (`brew install ffmpeg`).

1. Download `me.alexcarvalho.printdeck.streamDeckPlugin` from the [latest release](https://github.com/AlexMC/print-deck/releases/latest) and open it. Stream Deck installs the plugin and the **Print Deck+** profile.
2. Print Deck sets up the printers Bambu Studio has connected to over LAN by itself. For any other, select a Print Deck key in the Stream Deck app and type the printer's access code in the key's settings.

### From source

Also needs Node.js 20+, and `rsvg-convert` only to redraw icons or previews.

```sh
npm install
npm run setup            # find your printers and save their access codes
npm run install-plugin   # build, link into Stream Deck, offer the Print Deck+ profile
```

### Setup

While no printer is set up, the plugin looks for printers on your local network by their MQTT port, and identifies each one by the serial number in its TLS certificate, so it works while Bambu Studio is open. It takes access codes from Bambu Studio when Studio has connected to the printer over LAN. A printer it finds without a code waits in the settings of any Print Deck key, in the Stream Deck app, for its access code (on the printer: Settings › Network on the X1, Settings › WLAN on the P1 and A1); a code is saved as soon as it's complete. The same settings list the printers set up, say which are connected, look for printers again, and take a new code for one that doesn't connect. `npm run setup` does the same in Terminal, asking for missing codes there. The result goes to `~/.config/print-deck/printers.json`, readable only by you. Printers keep their place: the first is P1. Edit the file to rename a printer or swap P1 and P2; the plugin picks up the change by itself, and looks again for any printer it can't reach, for example after the router gives it a new address.

### Reading and controlling

Status works on any printer: progress, stage, time left, layers, job, temperatures, AMS spools, errors.

Pause, stop, temperatures, speed, fans and preheating need **Developer Mode** on the printer, because Bambu's firmware refuses control from other apps otherwise ([Bambu Lab wiki](https://wiki.bambulab.com/en/knowledge-sharing/enable-developer-mode)). Developer Mode needs LAN-only mode, which disconnects the printer from Bambu's cloud: Bambu Handy stops working, and Bambu Studio has to connect over LAN. Without it, a control key shows **DEV MODE OFF** and nothing changes. The light usually works either way.

## Use

```text
[P1 A1 MINI] [P2 X1C] [PLATE]  [ALERTS]
[AMS 1]      [AMS 2]  [AMS 3]  [AMS 4]
screen:  printer · nozzle · bed · chamber or speed
dials:   printer / view | nozzle °C | bed °C | speed and light
```

| Control | What it does |
| --- | --- |
| P1, P2 | Each printer as an arcade cabinet: the frame and a bar of pixel blocks fill up as the print progresses, with the percentage, what it's doing (HEATING BED, LEVELING, PRINTING), and the time it should finish. Finished reads CLEAR!, failed reads GAME OVER, and a printer that needs you blinks. A printer that's switched off goes dark with a power symbol and OFF, and says when it was last seen. Press to show that printer on the other keys and the screen; hold for its controls. |
| Plate | The plate being printed: the layer in the marquee, the slicer's picture of the plate, and the job's name. Press to see the printer's camera across all eight keys and the screen; press anything to go back. |
| Alerts | Counts what waits for you: failed prints, paused ones (filament runout, errors), fatal HMS errors, serious ones the printer stopped for or shows on its screen, and finished prints whose STAGE CLEAR you haven't seen, then what other decks report through [deck-attention](https://github.com/AlexMC/deck-attention), such as a Rex pane waiting on you. HMS messages the printer prints on through don't count, such as the X1's first-layer inspection or its warning that it couldn't meter dark or clear filament. An HMS error counts once the printer has kept it 10 seconds, so one it withdraws by itself never shows: the A1 mini raises "Studio / Suite is not compatible" for 2 seconds at a time while Bambu Studio is connected to it. Press to go through them; a finished print counts as seen once shown. Hold to open the one shown: another deck's item opens in that deck's own profile. Holding on a printer's HMS error dismisses it, since the printer keeps listing an error after you acknowledge it on its screen; a different error brings the alert back. |
| AMS 1–4 | The selected printer's spools in their own colour, with material, name, and how much is left when the AMS knows. The one feeding the print says FEEDING, with a thick pulsing frame and its spool turning. While a printer is off, its last-known spools stay, dimmed. Press for its details. |
| Dial 1 | Turn to choose the printer; press or tap the screen to switch between one printer with its temperatures and both printers side by side. Hold to go back to your previous profile. |
| Dial 2, 3 | Nozzle and bed: the reading, its target, and the last ten minutes. Turn to set a new target, sent once the dial rests; press to switch the heater off (not while printing). |
| Dial 4 | Chamber temperature on the X1C, speed and fan on the A1 mini. Turn to change the speed while printing (silent, standard, sport, ludicrous); press for the light. |

Holding a printer key opens its controls: pause or resume, stop (hold for two seconds), light, speed, preheat for PLA (220° / 60°), cool down, and back. They close after 30 seconds without a press.

When a print finishes, the screen shows **STAGE CLEAR**; when one fails, **GAME OVER**. A finished print waits for you only until you've seen it: once its STAGE CLEAR has played on the screen, on the deck or in Pocket Deck, it no longer counts, and its printer key in Pocket Deck's skins stops saying it waits for you (it still reads CLEAR PLATE until the next print). One that finished while Print Deck+ wasn't showing plays its STAGE CLEAR when you come back to it. Either copy of the plugin (the Stream Deck app's, or Pocket Deck's) seeing it counts for both.

**The plate picture** comes from the job's 3MF. Jobs sent over LAN or from the SD card leave it on the printer, where the deck reads it over the printer's FTPS. Jobs sent through Bambu's cloud don't, so for those the deck looks for a 3MF of the same name in `~/Projects/3dprinting` and `~/Downloads`; without one, the key shows the job's name.

**The camera** needs `ffmpeg`. The X1 streams over RTSPS when "LAN Mode Liveview" is on in its network settings; the P1 and A1 send JPEG frames, which the deck reads the same way (tested against a stand-in printer, not yet on a real A1). The deck cuts each frame into one piece per key and per dial, placed where they sit on the Stream Deck+, at two frames a second. It goes back by itself after five minutes.

**AMS amounts** show only when the AMS estimates them; on the X1 that needs "Update remaining capacity" on in the AMS settings, and it only works for Bambu spools with RFID tags.

To move between Print Deck+ and your other profiles, put the **Open Print Deck** key on them. When a printer waits on you, it shows the count, like the Alerts key; otherwise it shows the printer that matters most. Other decks' items don't count there (their own keys show them), so one item never lights up two keys. Pressing it opens Print Deck+; holding dial 1 there takes you back. Stream Deck only goes back from a profile the plugin opened, so entering another way leaves dial 1 saying NO WAY BACK.

## Other decks

Print Deck takes part in [deck-attention](https://github.com/AlexMC/deck-attention), a small local bus for what needs you. It publishes its printers' alerts, so other decks such as [Rex Deck](https://github.com/AlexMC/rex-deck) list them too, and opening one there switches your Stream Deck+ to Print Deck+ with that printer selected (holding dial 1 takes you back). Its Alerts key lists the other decks' items after its own.

Print Deck also runs in Pocket Deck, a floating Stream Deck+ window for when the hardware isn't connected. While no Stream Deck+ is connected, the copy Stream Deck runs lets go of the printers (MQTT, camera, plate pictures) and stops publishing on the bus, so Pocket Deck's copy can take over; it connects again when one does. Pocket Deck also serves remote panels on other Macs; its copy then runs alongside Stream Deck's, leaves the bus to it, and opens other decks' items in their Pocket Deck copies.

## How it talks to the printers

Each printer runs an MQTT broker on port 8883 (TLS, user `bblp`, the access code as password). The deck subscribes to `device/<serial>/report`, asks for a full report on connect, and merges the partial reports the printer sends after that. Commands go to `device/<serial>/request`. Plate pictures come over FTPS on port 990 with the same login.

## Develop

```sh
npm run check     # typecheck and tests
npm run preview   # render artifacts/preview/*.svg and .png from a recorded X1C report
npm run pack      # build dist/me.alexcarvalho.printdeck.streamDeckPlugin, as a release ships it
npm run marketplace  # render the Marketplace listing's pictures into artifacts/marketplace/
npm run icons     # redraw the plugin icons
npm run install-plugin
```

Logs are in `me.alexcarvalho.printdeck.sdPlugin/logs/`. `test/fixtures/x1c-printing.json` is a real X1C report mid-print, with its serial and identifiers removed.

## Credits

The stage names come from [ha-bambulab](https://github.com/greghesp/ha-bambulab) (MIT), the Home Assistant integration that mapped most of Bambu's report format. [bambu-deck](https://github.com/web-workers-com/bambu-deck) by web-workers was a reference for which controls a deck should have. The Arcade look and pixel font come from Rex Deck. See [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

Bambu Lab, X1, A1 and AMS are trademarks of Bambu Lab; this project isn't affiliated with Bambu Lab.

## License

MIT, see [LICENSE](LICENSE).
