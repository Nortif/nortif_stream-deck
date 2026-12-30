import { apiBaseUrl, ControlClient } from './api.ts';
import { StationStream, type StreamLog } from './live.ts';

/**
 * One personal API token: its REST client and the live stream of each station, shared by every key that shows
 * or moves a Drive of that station. A stream opens with its first listener and closes after its last one leaves
 * (StationStream), so the token never holds more streams than the stations on the keys (Nortif Control allows 2).
 */
export class Account {
  readonly client: ControlClient;
  readonly #streams = new Map<string, StationStream>();
  readonly #log: StreamLog | undefined;

  /** @param options.baseUrl for tests only; by default the address of apiBaseUrl() */
  constructor(options: { token: string; baseUrl?: string; log?: StreamLog }) {
    this.client = new ControlClient({ baseUrl: options.baseUrl ?? apiBaseUrl(), token: options.token });
    this.#log = options.log;
  }

  /** The shared live stream of a station. Subscribe to open it. */
  stream(stationId: string): StationStream {
    let s = this.#streams.get(stationId);
    if (!s) {
      s = new StationStream({ client: this.client, stationId, log: this.#log });
      this.#streams.set(stationId, s);
    }
    return s;
  }

  /** Closes every stream (the token changed or the plugin stops). */
  async close(): Promise<void> {
    const streams = [...this.#streams.values()];
    this.#streams.clear();
    await Promise.all(streams.map((s) => s.stop()));
  }
}
