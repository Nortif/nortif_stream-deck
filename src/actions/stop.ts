import { action } from '@elgato/streamdeck';
import type { Hub } from '../hub.ts';
import { NortifAction } from './base.ts';

/** Stops every rotator of the Drive. */
@action({ UUID: 'com.nortif.rotator.stop' })
export class Stop extends NortifAction {
  constructor(hub: Hub) {
    super('stop', hub);
  }
}
