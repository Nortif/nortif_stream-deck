import { action } from '@elgato/streamdeck';
import type { Hub } from '../hub.ts';
import { NortifAction } from './base.ts';

/** Sends the antenna to the azimuth and/or elevation set on the key. */
@action({ UUID: 'com.nortif.rotator.bearing' })
export class Bearing extends NortifAction {
  constructor(hub: Hub) {
    super('bearing', hub);
  }
}
