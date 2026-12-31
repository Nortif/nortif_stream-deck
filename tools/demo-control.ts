// A fake Nortif Control to try the plugin by hand (and take the guide's pictures): station Home (N0CALL), Drive
// Tower with an azimuth and an elevation rotator, four presets, rotators that turn. Made-up data only.
//
//   node tools/demo-control.ts [port]          (default port 8787)
//
// Then start Stream Deck with the environment variable NORTIF_API_URL=http://127.0.0.1:<port> and paste the printed
// test token in a key's settings.

import { DRIVE_CONFIG, startFake, TOKEN } from '../test/fake-control.ts';

const port = Number(process.argv[2] ?? 8787);
const fake = await startFake(port);
fake.state.config = structuredClone(DRIVE_CONFIG);
// The guide's pictures: an icon for USA and a fourth preset.
const config = fake.state.config as typeof DRIVE_CONFIG & { presets: Record<string, unknown>[] };
config.presets[1].category = 'flag';
config.presets.push({ id: 'p4', name: 'Japan', targets: [{ ch: 1, deg: 330 }], follow: false, category: 'contest' });
fake.state.simulate = true;
fake.state.speedDegS = 15;
fake.state.position = 120;
console.log(`Fake Nortif Control at ${fake.url}`);
console.log(`Test token: ${TOKEN}`);
