import { action } from '@elgato/streamdeck';
import type { Hub } from '../hub.ts';
import { NortifAction } from './base.ts';

/** Next page: shows the next page of the plugin's profile; the key draws that page's icon. */
@action({ UUID: 'com.nortif.rotator.page' })
export class Page extends NortifAction {
  constructor(hub: Hub) {
    super('page', hub);
  }
}
