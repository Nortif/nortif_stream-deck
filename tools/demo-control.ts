// A fake Nortif Control to try the plugin by hand (and take the guide's pictures): station Home (N0CALL), Drive
// Tower with an azimuth and an elevation rotator, five presets (Parking and the Moon among them), rotators that turn.
// Made-up data only.
//
//   node tools/demo-control.ts [port]          (default port 8787)
//
// Then start Stream Deck with the environment variable NORTIF_API_URL=http://127.0.0.1:<port> and paste the printed
// test token in a key's settings. With NORTIF_DEMO_LOG=<file>, every command it receives is appended to that file, one
// JSON line each (to check key presses on a real Stream Deck).

import { appendFileSync } from 'node:fs';
import { DRIVE_CONFIG, startFake, TOKEN } from '../test/fake-control.ts';

const port = Number(process.argv[2] ?? 8787);
const fake = await startFake(port);
fake.state.config = structuredClone(DRIVE_CONFIG);
// The guide's pictures: a current Drive (config v10, presets per az/el pair) with five presets in its own order, the
// Parking preset at its place and one that follows the Moon, for the Presets page of the Nortif profile.
const config = fake.state.config as typeof DRIVE_CONFIG & {
  rotators: Record<string, unknown>[];
  presets: Record<string, unknown>[];
};
for (const r of config.rotators) r.auto_park = { enabled: false, after_min: 30 };
config.presets[1].category = 'flag';
config.presets.push({ id: 'p4', name: 'Moon', follow: { id: 'c_moon', az_ch: 1, el_ch: 2 } });
config.presets.push({ id: 'p5', name: 'Japan', targets: [{ ch: 1, deg: 330 }], follow: false, category: 'contest' });
fake.state.simulate = true;
fake.state.speedDegS = 15;
fake.state.position = 120;
console.log(`Fake Nortif Control at ${fake.url}`);
console.log(`Test token: ${TOKEN}`);

const log = process.env.NORTIF_DEMO_LOG;
if (log) {
  let seen = 0;
  setInterval(() => {
    for (const c of fake.state.commands.slice(seen)) {
      appendFileSync(log, `${JSON.stringify({ at: new Date(c.at).toISOString(), ...c.body })}\n`);
    }
    seen = fake.state.commands.length;
  }, 200);
}
