import { action } from '@elgato/streamdeck';
import type { Hub } from '../hub.ts';
import { NortifAction } from './base.ts';

/** Sends the antenna to one of the Drive's presets. */
@action({ UUID: 'com.nortif.rotator.preset' })
export class Preset extends NortifAction {
  constructor(hub: Hub) {
    super('preset', hub);
  }
}
