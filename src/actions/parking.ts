import { action } from '@elgato/streamdeck';
import type { Hub } from '../hub.ts';
import { NortifAction } from './base.ts';

/** Sends the antenna to the Drive's Parking preset. */
@action({ UUID: 'com.nortif.rotator.parking' })
export class Parking extends NortifAction {
  constructor(hub: Hub) {
    super('parking', hub);
  }
}
