// The profiles the plugin brings, one per Stream Deck model, as designed (FigCraft page "Stream Deck", SD4). Every key
// uses the Drive for all keys; the top right key is the plugin's Next page key, which shows the icon of the page it
// goes to and wraps round. tools/profiles.mjs writes the .streamDeckProfile files from this table; the Next page key
// finds its profile here by the Stream Deck's device type.

import type { PageName } from './settings.ts';

/** An action of the plugin (com.nortif.rotator.<action>). */
export type ProfileAction = 'preset' | 'bearing' | 'turn' | 'stop' | 'parking' | 'keypad' | 'position' | 'page';

export interface ProfileKey {
  action: ProfileAction;
  settings: Record<string, string>;
}

export interface ProfilePage {
  name: PageName;
  /** Row by row, `columns` keys a row; null leaves the key free for the user's own actions. */
  keys: (ProfileKey | null)[];
}

export interface ProfileLayout {
  /** The name in the manifest's Profiles (its file without the extension); switchToProfile takes it. */
  name: string;
  /** Stream Deck's device types (manifest DeviceType) that get this profile. */
  deviceTypes: number[];
  /** The model code of the profile file (Stream Deck's own default profile of that model). */
  model: string;
  /** Controllers of a page besides Keypad (Stream Deck + dials, Neo's touch points), left empty. */
  extraControllers: string[];
  columns: number;
  rows: number;
  pages: ProfilePage[];
}

const key = (action: ProfileAction, settings: Record<string, string> = {}): ProfileKey => ({ action, settings });
const bearing = (deg: number) => key('bearing', { bearing: String(deg) });
const turn = (direction: 'left' | 'right' | 'up' | 'down') => key('turn', { direction, step: '10' });
const preset = (n: number) => key('preset', { preset: `slot${n}` });
const digit = (d: string) => key('keypad', { key: d });
const STOP = key('stop');
const POS = key('position');
const PARKING = key('parking');
const DEL = key('keypad', { key: 'delete' });
const DECIMAL = key('keypad', { key: 'decimal' });
const GO_AZ = key('keypad', { key: 'go', axis: 'azimuth' });
const GO_EL = key('keypad', { key: 'go', axis: 'elevation' });
const _ = null;
/** The Next page key; `page` is filled in from the page order. */
const NEXT = key('page');

/** 15 keys (5 x 3): Overview, Presets (with Parking), Keypad. */
const FIFTEEN: ProfilePage[] = [
  {
    name: 'overview',
    // biome-ignore format: one row of keys a line
    keys: [
      bearing(315), bearing(0), bearing(45), POS, NEXT,
      bearing(270), STOP, bearing(90), turn('up'), turn('down'),
      bearing(225), bearing(180), bearing(135), turn('left'), turn('right'),
    ],
  },
  {
    name: 'presets',
    // biome-ignore format: one row of keys a line
    keys: [
      STOP, PARKING, _, _, NEXT,
      turn('left'), turn('right'), POS, turn('up'), turn('down'),
      preset(1), preset(2), preset(3), preset(4), preset(5),
    ],
  },
  {
    name: 'keypad',
    // biome-ignore format: one row of keys a line
    keys: [
      digit('7'), digit('8'), digit('9'), DEL, NEXT,
      digit('4'), digit('5'), digit('6'), DECIMAL, GO_AZ,
      digit('1'), digit('2'), digit('3'), digit('0'), GO_EL,
    ],
  },
];

/** 32 keys (8 x 4): everything but the keypad on the first page, the keypad on the second. */
const XL: ProfilePage[] = [
  {
    name: 'overview',
    // biome-ignore format: one row of keys a line
    keys: [
      bearing(315), bearing(0), bearing(45), POS, _, _, _, NEXT,
      bearing(270), STOP, bearing(90), turn('up'), turn('down'), _, _, _,
      bearing(225), bearing(180), bearing(135), turn('left'), turn('right'), _, _, PARKING,
      preset(1), preset(2), preset(3), preset(4), preset(5), _, _, STOP,
    ],
  },
  {
    name: 'keypad',
    // biome-ignore format: one row of keys a line
    keys: [
      digit('7'), digit('8'), digit('9'), DEL, _, _, _, NEXT,
      digit('4'), digit('5'), digit('6'), DECIMAL, _, _, _, STOP,
      digit('1'), digit('2'), digit('3'), digit('0'), _, _, _, POS,
      _, _, _, _, _, _, GO_AZ, GO_EL,
    ],
  },
];

/** 8 keys (4 x 2): Overview, Turn, Presets (with Parking); no keypad (it needs 12 keys). */
const EIGHT: ProfilePage[] = [
  { name: 'overview', keys: [bearing(0), bearing(90), STOP, NEXT, bearing(270), bearing(180), POS, _] },
  { name: 'turn', keys: [turn('left'), turn('right'), STOP, NEXT, turn('up'), turn('down'), POS, _] },
  { name: 'presets', keys: [preset(1), preset(2), STOP, NEXT, preset(3), preset(4), preset(5), PARKING] },
];

/** 6 keys (3 x 2): Overview, Turn, Presets. */
const SIX: ProfilePage[] = [
  { name: 'overview', keys: [bearing(0), bearing(90), NEXT, bearing(270), bearing(180), STOP] },
  { name: 'turn', keys: [turn('left'), turn('right'), NEXT, turn('up'), turn('down'), STOP] },
  { name: 'presets', keys: [preset(1), preset(2), NEXT, preset(3), preset(4), STOP] },
];

/** Every Next page key goes to the next page, the last to the first. */
function linked(pages: ProfilePage[]): ProfilePage[] {
  return pages.map((p, i) => {
    const next = (i + 1) % pages.length;
    const to = pages[next]?.name ?? 'overview';
    return {
      name: p.name,
      keys: p.keys.map((k) => (k === NEXT ? key('page', { to, page: String(next) }) : k)),
    };
  });
}

// Device types (Elgato): 0 Stream Deck, 1 Mini, 2 XL, 7 Stream Deck +, 9 Neo.
export const PROFILES: ProfileLayout[] = [
  {
    name: 'profiles/Nortif',
    deviceTypes: [0],
    model: '20GAA9902',
    extraControllers: [],
    columns: 5,
    rows: 3,
    pages: linked(FIFTEEN),
  },
  {
    name: 'profiles/Nortif XL',
    deviceTypes: [2],
    model: '20GAT9902',
    extraControllers: [],
    columns: 8,
    rows: 4,
    pages: linked(XL),
  },
  {
    name: 'profiles/Nortif Neo',
    deviceTypes: [9],
    model: '20GBJ9901',
    extraControllers: ['Neo'],
    columns: 4,
    rows: 2,
    pages: linked(EIGHT),
  },
  {
    name: 'profiles/Nortif Plus',
    deviceTypes: [7],
    model: '20GBD9901',
    extraControllers: ['Encoder'],
    columns: 4,
    rows: 2,
    pages: linked(EIGHT),
  },
  {
    name: 'profiles/Nortif Mini',
    deviceTypes: [1],
    model: '20GAI9901',
    extraControllers: [],
    columns: 3,
    rows: 2,
    pages: linked(SIX),
  },
];

/** The profile the plugin brings for a Stream Deck of this device type, or undefined. */
export function profileFor(deviceType: number): ProfileLayout | undefined {
  return PROFILES.find((p) => p.deviceTypes.includes(deviceType));
}
