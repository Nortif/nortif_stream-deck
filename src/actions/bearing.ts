import { action, type KeyDownEvent, SingletonAction } from '@elgato/streamdeck';

/** Sends the antenna to a typed azimuth and/or elevation. Not wired to Nortif Control yet: the key shows an alert. */
@action({ UUID: 'com.nortif.rotator.bearing' })
export class Bearing extends SingletonAction {
  override async onKeyDown(ev: KeyDownEvent): Promise<void> {
    await ev.action.showAlert();
  }
}
