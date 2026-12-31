// An emulated Stream Deck app for tests: starts the built plugin (bin/plugin.js) the way Stream Deck starts it, and
// speaks Elgato's WebSocket protocol with it (register, global settings, willAppear, keyDown, setImage, showAlert).
// A minimal WebSocket server (RFC 6455, text frames) on node:http: no dependency.
import { type ChildProcess, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import http from 'node:http';
import type { AddressInfo, Socket } from 'node:net';

export const PLUGIN_UUID = 'test-plugin-uuid';
export const DEVICE = 'test-device';

/** What Stream Deck passes in -info: Stream Deck 7.1 on Windows, one 15-key Stream Deck. */
const INFO = {
  application: { font: '', language: 'en', platform: 'windows', platformVersion: '10.0.26300', version: '7.1.0.0' },
  plugin: { uuid: 'com.nortif.rotator', version: '0.1.0.0' },
  devicePixelRatio: 1,
  colors: {},
  devices: [{ id: DEVICE, name: 'Stream Deck', size: { columns: 5, rows: 3 }, type: 0 }],
};

export type Message = {
  event: string;
  context?: string;
  id?: string;
  device?: string;
  payload?: Record<string, unknown>;
};

/** A server frame: final, text, unmasked. */
function frame(text: string): Buffer {
  const data = Buffer.from(text, 'utf8');
  let head: Buffer;
  if (data.length < 126) head = Buffer.from([0x81, data.length]);
  else if (data.length < 65536) {
    head = Buffer.alloc(4);
    head[0] = 0x81;
    head[1] = 126;
    head.writeUInt16BE(data.length, 2);
  } else {
    head = Buffer.alloc(10);
    head[0] = 0x81;
    head[1] = 127;
    head.writeBigUInt64BE(BigInt(data.length), 2);
  }
  return Buffer.concat([head, data]);
}

export class StreamDeckHost {
  /** Every message the plugin sent, in order. */
  readonly received: Message[] = [];
  /** The plugin's standard error output. */
  stderr = '';
  readonly #server = http.createServer();
  #socket: Socket | undefined;
  #child: ChildProcess | undefined;
  #buffer = Buffer.alloc(0);
  #waiters: { match: (m: Message) => boolean; resolve: (m: Message) => void }[] = [];

  /** Starts the plugin in `pluginDir` with `env` added to the environment; resolves once it has registered. */
  static async start(pluginDir: string, env: Record<string, string> = {}): Promise<StreamDeckHost> {
    const host = new StreamDeckHost();
    host.#server.on('upgrade', (req, socket: Socket) => host.#accept(req, socket));
    await new Promise<void>((resolve) => host.#server.listen(0, '127.0.0.1', resolve));
    const { port } = host.#server.address() as AddressInfo;
    const args = ['-port', String(port), '-pluginUUID', PLUGIN_UUID, '-registerEvent', 'registerPlugin'];
    host.#child = spawn(process.execPath, ['bin/plugin.js', ...args, '-info', JSON.stringify(INFO)], {
      cwd: pluginDir,
      env: { ...process.env, ...env },
      stdio: ['ignore', 'ignore', 'pipe'],
    });
    host.#child.stderr?.on('data', (d) => {
      host.stderr += d;
    });
    const exited = new Promise<never>((_, reject) =>
      host.#child?.on('exit', (code) => reject(new Error(`plugin exited (${code}): ${host.stderr}`))),
    );
    await Promise.race([host.waitFor((m) => m.event === 'registerPlugin'), exited]);
    return host;
  }

  /** Sends a message to the plugin, as Stream Deck does. */
  send(message: Message & Record<string, unknown>): void {
    this.#socket?.write(frame(JSON.stringify(message)));
  }

  /** The first message (already received or still to come) that matches; rejects after `ms`. */
  waitFor(match: (m: Message) => boolean, ms = 10_000): Promise<Message> {
    const seen = this.received.find(match);
    if (seen) return Promise.resolve(seen);
    return new Promise((resolve, reject) => {
      const waiter = { match, resolve };
      this.#waiters.push(waiter);
      setTimeout(() => {
        this.#waiters = this.#waiters.filter((w) => w !== waiter);
        reject(new Error(`no matching message in ${ms} ms; stderr: ${this.stderr}`));
      }, ms).unref();
    });
  }

  close(): void {
    this.#socket?.destroy();
    this.#child?.kill();
    this.#server.close();
  }

  #accept(req: http.IncomingMessage, socket: Socket): void {
    this.#socket = socket;
    socket.on('error', () => {}); // the plugin is killed at the end
    const accept = createHash('sha1')
      .update(`${req.headers['sec-websocket-key']}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`)
      .digest('base64');
    socket.write(
      `HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`,
    );
    socket.on('data', (chunk: Buffer) => {
      this.#buffer = Buffer.concat([this.#buffer, chunk]);
      for (let text = this.#readFrame(); text !== undefined; text = this.#readFrame()) {
        if (text === null) continue;
        const message = JSON.parse(text) as Message;
        this.received.push(message);
        for (const w of this.#waiters.filter((w) => w.match(message))) {
          this.#waiters = this.#waiters.filter((x) => x !== w);
          w.resolve(message);
        }
      }
    });
  }

  /** The next client frame: its text, null for a frame that is not text, undefined when incomplete. */
  #readFrame(): string | null | undefined {
    const b = this.#buffer;
    if (b.length < 2) return undefined;
    const opcode = b[0] & 0x0f;
    let len = b[1] & 0x7f;
    let at = 2;
    if (len === 126) {
      if (b.length < 4) return undefined;
      len = b.readUInt16BE(2);
      at = 4;
    } else if (len === 127) {
      if (b.length < 10) return undefined;
      len = Number(b.readBigUInt64BE(2));
      at = 10;
    }
    if (b.length < at + 4 + len) return undefined;
    const mask = b.subarray(at, at + 4);
    const data = Buffer.from(b.subarray(at + 4, at + 4 + len));
    for (let i = 0; i < data.length; i++) data[i] ^= mask[i % 4];
    this.#buffer = b.subarray(at + 4 + len);
    return opcode === 1 ? data.toString('utf8') : null;
  }
}

/** The SVG of a setImage message (Stream Deck accepts it as a data URL, base64 or URL-encoded). */
export function svgOf(message: Message): string {
  const image = String(message.payload?.image ?? '');
  const comma = image.indexOf(',');
  const head = image.slice(0, comma);
  const body = image.slice(comma + 1);
  return head.endsWith(';base64') ? Buffer.from(body, 'base64').toString('utf8') : decodeURIComponent(body);
}
