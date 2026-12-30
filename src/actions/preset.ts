import { action, type KeyDownEvent, SingletonAction } from '@elgato/streamdeck';

/** Sends the antenna to one of the Drive's presets. Not wired to Nortif Control yet: the key shows an alert. */
@action({ UUID: 'com.nortif.rotator.preset' })
export class Preset extends SingletonAction {
  override async onKeyDown(ev: KeyDownEvent): Promise<void> {
    await ev.action.showAlert();
  }
}
