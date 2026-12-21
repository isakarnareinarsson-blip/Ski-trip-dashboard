import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { read } from '../tools/version.mjs';

test('sw.js carries the fingerprint of the current files (run: node tools/version.mjs)', () => {
  const { version, wanted } = read();
  assert.equal(version, wanted);
});
test('every script and style is saved for offline use', () => {
  const { files } = read();
  for (const dir of ['js', 'css']) {
    for (const f of readdirSync(new URL(`../${dir}/`, import.meta.url), { recursive: true })) {
      if (/\.(js|css)$/.test(f)) assert.ok(files.includes(`${dir}/${f}`), `${dir}/${f} is missing in sw.js`);
    }
  }
});
