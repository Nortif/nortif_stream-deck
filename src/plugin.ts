import streamDeck from '@elgato/streamdeck';

import { Bearing } from './actions/bearing.ts';
import { Keypad } from './actions/keypad.ts';
import { Parking } from './actions/parking.ts';
import { Position } from './actions/position.ts';
import { Preset } from './actions/preset.ts';
import { Stop } from './actions/stop.ts';
import { Turn } from './actions/turn.ts';
import { Hub } from './hub.ts';
import type { GlobalSettings } from './settings.ts';

// Never "debug" or "trace": the SDK then logs every message, settings included, and the global settings hold the token.
streamDeck.logger.setLevel('info');

const hub = new Hub({ log: { warn: (m) => streamDeck.logger.warn(m) } });
const actions = [
  new Preset(hub),
  new Bearing(hub),
  new Turn(hub),
  new Stop(hub),
  new Parking(hub),
  new Keypad(hub),
  new Position(hub),
];
for (const a of actions) streamDeck.actions.registerAction(a);

// The account changed (a new token, or its check answered): the open property inspector shows it.
hub.onChange(() => {
  for (const a of actions) void a.refreshInspector();
});

// The token is entered in any key's property inspector and kept in the global settings. The field saves on every
// keystroke: the token is taken once typing or pasting has stopped, so a half-typed token is never sent.
const TOKEN_SETTLE_MS = 800;
let tokenTimer: ReturnType<typeof setTimeout> | undefined;
streamDeck.settings.onDidReceiveGlobalSettings<GlobalSettings>((ev) => {
  clearTimeout(tokenTimer);
  tokenTimer = setTimeout(() => void hub.setToken(ev.settings.token), TOKEN_SETTLE_MS);
});

await streamDeck.connect();
const settings = await streamDeck.settings.getGlobalSettings<GlobalSettings>();
await hub.setToken(settings.token);
