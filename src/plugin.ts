import streamDeck from '@elgato/streamdeck';

import { Bearing } from './actions/bearing.ts';
import { Keypad } from './actions/keypad.ts';
import { Page } from './actions/page.ts';
import { Parking } from './actions/parking.ts';
import { Position } from './actions/position.ts';
import { Preset } from './actions/preset.ts';
import { Stop } from './actions/stop.ts';
import { Turn } from './actions/turn.ts';
import { Hub } from './hub.ts';
import { driveRefText, type GlobalSettings } from './settings.ts';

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
  new Page(hub),
];
for (const a of actions) streamDeck.actions.registerAction(a);

// The account changed (a new token, or its check answered): the open property inspector shows it.
hub.onChange(() => {
  for (const a of actions) void a.refreshInspector();
});

/**
 * Takes the token. A Drive for all keys that this account cannot see (another account's token) is dropped; then the
 * account's only Drive is kept as the Drive for all keys when none is chosen, so keys need no setup.
 */
/** The global settings as Stream Deck last sent them. */
let globals: GlobalSettings = {};

async function useToken(token: string | undefined): Promise<void> {
  await hub.setToken(token);
  if (hub.status.state === 'ok' && !(await hub.chosenVisible())) {
    const { allKeys: _, ...rest } = globals;
    globals = rest;
    hub.setAllKeysDrive(undefined);
    await hub.findOnlyDrive();
    await streamDeck.settings.setGlobalSettings<GlobalSettings>(globals);
  }
  const only = hub.allKeysChosen ? undefined : hub.allKeysDrive();
  if (!only || globals.allKeys || globals.token?.trim() !== token?.trim()) return;
  const allKeys = driveRefText(only);
  globals = { ...globals, allKeys };
  await streamDeck.settings.setGlobalSettings<GlobalSettings>(globals);
  hub.setAllKeysDrive(allKeys);
}

// The token and the Drive for all keys are chosen in any key's property inspector and kept in the global settings.
// The token field saves on every keystroke: the token is taken once typing or pasting has stopped, so a half-typed
// token is never sent.
const TOKEN_SETTLE_MS = 800;
let tokenTimer: ReturnType<typeof setTimeout> | undefined;
streamDeck.settings.onDidReceiveGlobalSettings<GlobalSettings>((ev) => {
  globals = ev.settings;
  hub.setAllKeysDrive(ev.settings.allKeys);
  clearTimeout(tokenTimer);
  tokenTimer = setTimeout(() => void useToken(ev.settings.token), TOKEN_SETTLE_MS);
});

await streamDeck.connect();
globals = await streamDeck.settings.getGlobalSettings<GlobalSettings>();
hub.setAllKeysDrive(globals.allKeys);
await useToken(globals.token);
