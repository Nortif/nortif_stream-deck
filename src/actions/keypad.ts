import { action } from '@elgato/streamdeck';
import type { Hub } from '../hub.ts';
import { NortifAction } from './base.ts';

/** One key of the keypad: a digit, the decimal separator, Delete, or Go, which sends the typed bearing. */
@action({ UUID: 'com.nortif.rotator.keypad' })
export class Keypad extends NortifAction {
  constructor(hub: Hub) {
    super('keypad', hub);
  }
}
