import { action } from '@elgato/streamdeck';
import type { Hub } from '../hub.ts';
import { NortifAction } from './base.ts';

/** Shows the antenna's live azimuth and elevation in big numbers. */
@action({ UUID: 'com.nortif.rotator.position' })
export class Position extends NortifAction {
  constructor(hub: Hub) {
    super('position', hub);
  }
}
