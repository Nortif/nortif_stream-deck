# Nortif for Stream Deck

Move your antenna from an Elgato Stream Deck. The **Antenna Rotator** plugin talks to your Nortif Drive through Nortif Control:

- **Preset**: sends the antenna to one of the Drive's presets.
- **Bearing**: sends it to an azimuth and elevation you choose.
- **Stop**: stops it.

Each key shows where the antenna points, live.

> **In development.** Releases and the Elgato Marketplace listing will follow.

## Requirements

- Stream Deck 7.1 or later, on Windows 10 or later or macOS 12 or later. A Stream Deck device, Stream Deck Mobile or the Stream Deck app's virtual Stream Deck.
- A Nortif Drive on a station in Nortif Control, and a personal API token from Nortif Control.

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

To try the keys without a real Drive, run the fake Nortif Control (`node tools/demo-control.ts`, a made-up station with an az/el Drive whose rotators turn), start Stream Deck with the environment variable `NORTIF_API_URL=http://127.0.0.1:8787`, and paste the test token it prints into a key's settings.

## Layout

| Path                           | What                                                                                                                    |
| ------------------------------ | ----------------------------------------------------------------------------------------------------------------------- |
| `src/plugin.ts`                | Entry point: registers the actions and connects to Stream Deck                                                          |
| `src/actions/`                 | One class per action (Preset, Bearing, Stop) and what they share                                                        |
| `src/key.ts`, `src/draw.ts`    | What a key shows and does: live state, key images (144 px SVG)                                                          |
| `src/hub.ts`, `src/drive.ts`   | The account, cached lists, a Drive's rotators and presets                                                               |
| `src/inspector.ts`             | Lists and messages for the key settings (property inspectors)                                                           |
| `src/control/`                 | Nortif Control client: API, live stream, command shaping, moves                                                         |
| `com.nortif.rotator.sdPlugin/` | The plugin folder Stream Deck loads: `manifest.json`, texts (`<lang>.json`), images, `ui/` (key settings), built `bin/` |
| `build.mjs`                    | Bundles `src/` with esbuild for Stream Deck's Node.js 24; writes `ui/i18n.js` from the `<lang>.json` files              |
| `tools/icons.mjs`              | Makes the plugin icon from the Nortif brand files                                                                       |
| `tools/demo-control.ts`        | A fake Nortif Control to try the keys by hand                                                                           |
| `test/`                        | Tests (`node:test`)                                                                                                     |

The key settings use [sdpi-components](https://sdpi-components.dev) 4.0.1 (MIT, Corsair Memory Inc.), shipped in `ui/` with its licence.

## License

[Apache-2.0](LICENSE)
