import { action } from '@elgato/streamdeck';
import type { Hub } from '../hub.ts';
import { NortifAction } from './base.ts';

/** Turns the antenna left, right, up or down: one step per press, on and on while held. */
@action({ UUID: 'com.nortif.rotator.turn' })
export class Turn extends NortifAction {
  constructor(hub: Hub) {
    super('turn', hub);
  }
}
