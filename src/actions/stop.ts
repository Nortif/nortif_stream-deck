import { action, type KeyDownEvent, SingletonAction } from '@elgato/streamdeck';

/** Stops every rotator of the Drive. Not wired to Nortif Control yet: the key shows an alert. */
@action({ UUID: 'com.nortif.rotator.stop' })
export class Stop extends SingletonAction {
  override async onKeyDown(ev: KeyDownEvent): Promise<void> {
    await ev.action.showAlert();
  }
}
