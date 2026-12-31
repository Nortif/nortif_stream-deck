// What every action shares: one KeyController per key, and their property inspector's messages.

import streamDeck, {
  type DidReceiveSettingsEvent,
  type KeyDownEvent,
  type KeyUpEvent,
  type PropertyInspectorDidAppearEvent,
  type SendToPluginEvent,
  SingletonAction,
  type WillAppearEvent,
  type WillDisappearEvent,
} from '@elgato/streamdeck';
import type { Hub } from '../hub.ts';
import { isDataSource, items, type PiText, refresh } from '../inspector.ts';
import { KeyController, type KeyText } from '../key.ts';
import { profileFor } from '../profiles.ts';
import type { ActionKind, KeySettings } from '../settings.ts';

type Settings = KeySettings;
/** The SDK's JSON value type (not exported by @elgato/streamdeck). */
type JsonValue = Parameters<typeof streamDeck.ui.sendToPropertyInspector>[0];

/** Texts the keys draw, in Stream Deck's language (the `Localization` of <lang>.json). */
export function translate(key: KeyText): string {
  return streamDeck.i18n.translate(`key.${key}`);
}

/** Texts of the inspector's list items, in Stream Deck's language. */
const piText: PiText = (path) => streamDeck.i18n.translate(path);

export class NortifAction extends SingletonAction<Settings> {
  readonly #kind: ActionKind;
  readonly #hub: Hub;
  readonly #keys = new Map<string, KeyController>();

  constructor(kind: ActionKind, hub: Hub) {
    super();
    this.#kind = kind;
    this.#hub = hub;
  }

  override onWillAppear(ev: WillAppearEvent<Settings>): void {
    const action = ev.action;
    if (!action.isKey()) return;
    this.#keys.get(action.id)?.dispose();
    this.#keys.set(
      action.id,
      new KeyController({
        kind: this.#kind,
        hub: this.#hub,
        host: {
          setImage: (image) => action.setImage(image),
          showAlert: () => action.showAlert(),
          // Only to the plugin's own profile for this model (Stream Deck lets plugins switch to no other).
          switchToPage: async (page) => {
            const profile = profileFor(action.device.type);
            if (!profile) throw new Error('No Nortif profile for this Stream Deck');
            await streamDeck.profiles.switchToProfile(action.device.id, profile.name, page);
          },
        },
        settings: ev.payload.settings,
        translate,
        log: (m) => streamDeck.logger.warn(m),
        device: action.device.id,
      }),
    );
  }

  override onWillDisappear(ev: WillDisappearEvent<Settings>): void {
    this.#keys.get(ev.action.id)?.dispose();
    this.#keys.delete(ev.action.id);
  }

  override async onKeyDown(ev: KeyDownEvent<Settings>): Promise<void> {
    await this.#keys.get(ev.action.id)?.press();
  }

  override async onKeyUp(ev: KeyUpEvent<Settings>): Promise<void> {
    await this.#keys.get(ev.action.id)?.release();
  }

  override async onDidReceiveSettings(ev: DidReceiveSettingsEvent<Settings>): Promise<void> {
    this.#keys.get(ev.action.id)?.setSettings(ev.payload.settings);
    // The station or the Drive may have changed: the inspector's lists follow.
    await refresh(
      this.#hub,
      this.#kind,
      ev.payload.settings,
      (m) => streamDeck.ui.sendToPropertyInspector(m),
      false,
      piText,
    );
  }

  override async onPropertyInspectorDidAppear(ev: PropertyInspectorDidAppearEvent<Settings>): Promise<void> {
    const settings = await ev.action.getSettings();
    await refresh(this.#hub, this.#kind, settings, (m) => streamDeck.ui.sendToPropertyInspector(m), true, piText);
  }

  override async onSendToPlugin(ev: SendToPluginEvent<JsonValue, Settings>): Promise<void> {
    const payload = ev.payload as { event?: unknown; isRefresh?: unknown } | null;
    const event = payload?.event;
    const settings = await ev.action.getSettings();
    if (isDataSource(event)) {
      // An sdpi-components data source asks for its items.
      let list: Awaited<ReturnType<typeof items>> = [];
      try {
        list = await items(this.#hub, event, settings, payload?.isRefresh === true, piText);
      } catch {
        list = [];
      }
      await streamDeck.ui.sendToPropertyInspector({ event, items: list });
    } else if (event === 'refresh') {
      await this.#hub.check();
      await refresh(this.#hub, this.#kind, settings, (m) => streamDeck.ui.sendToPropertyInspector(m), true, piText);
    }
  }

  /** Redraws the inspector that is open, if it belongs to this action (the account changed). */
  async refreshInspector(): Promise<void> {
    const open = streamDeck.ui.action;
    if (!open || open.manifestId !== this.manifestId) return;
    const settings = (await open.getSettings()) as Settings;
    await refresh(this.#hub, this.#kind, settings, (m) => streamDeck.ui.sendToPropertyInspector(m), false, piText);
  }
}
