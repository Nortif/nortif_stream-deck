<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/logo-on-dark.svg">
    <img src="docs/images/logo-on-light.svg" alt="Nortif" width="260">
  </picture>
</p>

<h1 align="center">Nortif for Stream Deck</h1>

<p align="center">
  Move your antenna from an Elgato Stream Deck: presets, bearings, Turn, Stop, Parking and a keypad,<br>
  with big numbers you can read from across the room.
</p>

<p align="center">
  <a href="https://github.com/Nortif/nortif_stream-deck/releases"><img src="https://img.shields.io/github/v/release/Nortif/nortif_stream-deck?style=for-the-badge&color=01A0E9" alt="Release"></a>
  <img src="https://img.shields.io/badge/Stream%20Deck-7.1%2B-042143?style=for-the-badge" alt="Stream Deck 7.1 or later">
  <img src="https://img.shields.io/badge/Windows%20%7C%20macOS-042143?style=for-the-badge" alt="Windows and macOS">
  <br>
  <a href="https://github.com/Nortif/nortif_stream-deck/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/Nortif/nortif_stream-deck/ci.yml?branch=main&label=tests&style=for-the-badge" alt="Tests"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-Apache--2.0-042143?style=for-the-badge" alt="License Apache-2.0"></a>
</p>

<p align="center">
  <img src="docs/images/keys-target.webp" alt="Fifteen keys: the presets Europe, Japan and USA, Parking and Stop; the bearings 0° to 315°, the position 45° and 10°, and Turn right. The antenna is at Europe and 45°: those two keys are lighter, with a blue outline." width="473">
</p>

## What you get

- **Preset** keys. Send the antenna to one of your Drive's presets with one press. The key shows the preset's icon, name and targets, and the rotators it moves.
- **Bearing** keys. Send it to 0, 45, 90, 135, 180, 225, 270 or 315°, or to an azimuth and an elevation you type.
- **Turn** keys. Left, right, up or down: a press turns one step, holding the key turns until you let go.
- **A Stop key.** Stops every rotator of the Drive at once, and shows a white outline while one turns.
- **A Parking key.** Sends the antenna to the Drive's parking position.
- **A keypad.** Digit, decimal and Delete keys type a bearing; the Go key shows it and sends it. While the antenna turns there, Go is a red Stop key: press it again to stop. With Stream Deck's own Next Page and Previous Page keys at the same place on both pages, one key switches between the main page and the keypad.
- **A Position key.** Shows where the antenna points, in big numbers.
- **Readable from a distance.** Big numbers and words, no gauges: a key lights up while its move runs and once the antenna is there.
- **Your token stays on your computer.** It is kept in Stream Deck's secure plugin storage, never in the key settings, so it is not in the profiles you export or share.

<p align="center">
  <img src="docs/images/overview.webp" alt="The Stream Deck app with fifteen Antenna Rotator keys, the settings of the Preset key Europe (API token, account, station Home, Drive Tower, preset Europe) and the seven Antenna Rotator actions" width="860">
</p>

## Requirements

- The Stream Deck app 7.1 or later, on Windows 10 or later or macOS 12 or later, and a Stream Deck with keys connected to the computer.
- A Nortif Drive on a station in your Nortif Control account.
- A personal API token from Nortif Control (avatar menu › **Settings** › **API**) with **Read and control** access.

## Install

- **From the Elgato Marketplace** (recommended): in Stream Deck, open **Marketplace**, search for **Antenna Rotator** and install it.
- **From a release**: download `com.nortif.rotator.streamDeckPlugin` from the latest [release](https://github.com/Nortif/nortif_stream-deck/releases) and double-click it.

## Set up

1. In Stream Deck, open **Actions**, type `Rotator` in the search field and drag an action (**Preset**, **Bearing**, **Turn**, **Stop**, **Parking**, **Keypad** or **Position**) onto a key.
2. Paste your API token in the key's settings. **Account** shows the name and callsign it belongs to. You paste it once: every key uses it.
3. Choose the **Station** and the **Drive**, then what the key does: the **Preset**, the **Bearing**, the **Direction** and **Step** of Turn, or the **Key** of a keypad.

<p align="center">
  <img src="docs/images/keys-keypad.webp" alt="A keypad page: the digits 0 to 9, the decimal key, Delete, Stream Deck's Previous Page key, the Go key for the azimuth and the position" width="473">
</p>

The full guide, with what each key text means and troubleshooting, is at [docs.nortif.com](https://docs.nortif.com/en/interfaces/integrations/stream-deck).

The pictures show a made-up station (Home, N0CALL) on the test Nortif Control of this repository.

## Build from source

You need Node.js 24 and pnpm (through Corepack).

```sh
corepack enable pnpm
pnpm install
pnpm build          # bundles the plugin into com.nortif.rotator.sdPlugin/bin
pnpm run package    # writes dist/com.nortif.rotator.streamDeckPlugin: double-click it to install
```

Checks: `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm validate`.

To work on the plugin in a running Stream Deck app, link the folder once with `pnpm exec streamdeck link com.nortif.rotator.sdPlugin`, then run `pnpm build` and `pnpm exec streamdeck restart com.nortif.rotator` after each change.

Keys draw their texts as outlines, so they look the same on every computer. `src/glyphs.json` and `src/icons.json` hold them; `python tools/keyart.py <fonts folder> <icons folder>` writes them again when a font or an icon changes, and `node tools/key-images.mjs` the actions' default key images.

To try the keys without a real Drive, run the fake Nortif Control (`node tools/demo-control.ts`, a made-up station with an az/el Drive whose rotators turn), start Stream Deck with the environment variable `NORTIF_API_URL=http://127.0.0.1:8787`, and paste the test token it prints into a key's settings.

### Guide pictures

The pictures of the guide and of this file come from the real Stream Deck app in a Windows test machine (VMware Workstation), signed in to the fake Nortif Control. The machine needs Stream Deck, Node.js 24 and this repository, built, in its shared folders (`guest/setup.ps1` installs them), and a Stream Deck profile signed in with the fake's test token: `capture.sh` lays out its keys (`guest/profile.ps1`, a page of presets and bearings and a keypad page). Then, from this repository, with `VMX`, `VM_USER` and `VM_PASSWORD` set (see `tools/screenshots/vm.sh`):

```sh
bash tools/screenshots/capture.sh en de es fr ja          # raw pictures in tools/screenshots/pictures/raw (git-ignored)
python tools/screenshots/pictures.py <docs>/public/images/stream-deck   # crops them into WebP at 1.5x and sizes.json
```

## Layout

| Path                                | What                                                                                                                    |
| ----------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| `src/plugin.ts`                     | Entry point: registers the actions and connects to Stream Deck                                                          |
| `src/actions/`                      | One class per action (Preset, Bearing, Turn, Stop, Parking, Keypad, Position) and what they share                       |
| `src/key.ts`, `src/draw.ts`         | What a key shows and does: live state, key images (144 px SVG)                                                          |
| `src/keypad.ts`                     | The value a Stream Deck's keypad keys type                                                                              |
| `src/glyphs.json`, `src/icons.json` | Glyph outlines of the key fonts and the preset icons, written by `tools/keyart.py`                                      |
| `src/hub.ts`, `src/drive.ts`        | The account, cached lists, a Drive's rotators and presets                                                               |
| `src/inspector.ts`                  | Lists and messages for the key settings (property inspectors)                                                           |
| `src/control/`                      | Nortif Control client: API, live stream, command shaping, moves                                                         |
| `com.nortif.rotator.sdPlugin/`      | The plugin folder Stream Deck loads: `manifest.json`, texts (`<lang>.json`), images, `ui/` (key settings), built `bin/` |
| `build.mjs`                         | Bundles `src/` with esbuild for Stream Deck's Node.js 24; writes `ui/i18n.js` from the `<lang>.json` files              |
| `tools/icons.mjs`                   | Makes the plugin icon from the Nortif brand files                                                                       |
| `tools/key-images.mjs`              | Writes the actions' default key images (`imgs/keys/`) with `src/draw.ts`                                                |
| `tools/demo-control.ts`             | A fake Nortif Control to try the keys by hand                                                                           |
| `tools/screenshots/`                | Takes the guide's pictures in a Windows test machine (VMware) on the fake Nortif Control                                |
| `tools/marketplace.mjs`             | Makes the Elgato Marketplace icon, thumbnail and gallery images into `dist/marketplace/`                                |
| `.github/workflows/`                | CI on every push; on a published release, builds the plugin file and attaches it with its SHA-256                       |
| `test/`                             | Tests (`node:test`)                                                                                                     |

The key settings use [sdpi-components](https://sdpi-components.dev) 4.0.1 (MIT, Corsair Memory Inc.), shipped in `ui/` with its licence. Key texts are drawn from glyph outlines of [JetBrains Mono](https://www.jetbrains.com/lp/mono/), [Montserrat](https://github.com/JulietaUla/Montserrat) and [Inter](https://rsms.me/inter/) (SIL Open Font License 1.1, `fonts.LICENSE.txt`), and preset icons come from [Lucide](https://lucide.dev) (ISC, `icons.LICENSE.txt`).

## License

[Apache-2.0](LICENSE)
