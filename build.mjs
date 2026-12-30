// Bundles the plugin (src/plugin.ts and the SDK) into com.nortif.rotator.sdPlugin/bin/plugin.js for Stream Deck's Node.js 24.
// esbuild only strips types and lowers the decorators; `pnpm typecheck` checks the types.
import { mkdirSync, writeFileSync } from 'node:fs';
import { build } from 'esbuild';

const bin = 'com.nortif.rotator.sdPlugin/bin';
mkdirSync(bin, { recursive: true });
await build({
  entryPoints: ['src/plugin.ts'],
  outfile: `${bin}/plugin.js`,
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node24',
  legalComments: 'linked',
  logLevel: 'warning',
});
// The bundle is an ES module: Stream Deck runs bin/plugin.js with Node.js, which reads the type from here.
writeFileSync(`${bin}/package.json`, '{ "type": "module" }\n');
console.log(`built ${bin}/plugin.js`);
