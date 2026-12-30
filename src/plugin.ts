import streamDeck from '@elgato/streamdeck';

import { Bearing } from './actions/bearing.ts';
import { Preset } from './actions/preset.ts';
import { Stop } from './actions/stop.ts';

// Never "debug" or "trace": the SDK then logs every message, settings included, and the global settings hold the token.
streamDeck.logger.setLevel('info');

streamDeck.actions.registerAction(new Preset());
streamDeck.actions.registerAction(new Bearing());
streamDeck.actions.registerAction(new Stop());

streamDeck.connect();
