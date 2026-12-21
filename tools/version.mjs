// Works out the fingerprint of the app's files and writes it into sw.js, so phones notice the new version.
// Run before every commit that changes the app: node tools/version.mjs
import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { runInNewContext } from 'node:vm';

const root = new URL('../', import.meta.url);
export function read() {
  const source = readFileSync(new URL('sw.js', root), 'utf8');
  const self = { registration: { scope: 'https://app/' }, addEventListener() {} };
  const { VERSION, SHELL } = runInNewContext(source + '\n;({ VERSION, SHELL })', { self, URL });
  const files = [...SHELL].map((u) => new URL(u).pathname.slice(1) || 'index.html');
  const hash = createHash('sha256');
  for (const f of files) hash.update(readFileSync(new URL(f, root)));
  return { source, files, version: VERSION, wanted: hash.digest('hex').slice(0, 12) };
}
if (process.argv[1]?.endsWith('version.mjs')) {
  const { source, version, wanted } = read();
  writeFileSync(new URL('sw.js', root), source.replace(`const VERSION = '${version}'`, `const VERSION = '${wanted}'`));
  console.log(version === wanted ? 'already up to date' : `version ${wanted}`);
}
