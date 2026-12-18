// Baut build/framewell-<version>.zip für ein GitHub-Release: node bin/build-release.mjs
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeZip } from '../public/export.js';
import { allowed } from '../lib/updater.mjs';
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..'), version = (await fs.readFile(path.join(root, 'VERSION'), 'utf8')).trim();
const files = [];
for (const e of await fs.readdir(root, { recursive: true, withFileTypes: true })) {
  const rel = path.relative(root, path.join(e.parentPath, e.name));
  if (e.isFile() && allowed(rel) && e.name !== '.DS_Store') files.push({ name: `framewell-${version}/${rel}`, data: new Uint8Array(await fs.readFile(path.join(root, rel))) });
}
const out = path.join(process.argv[2] || path.join(root, 'build'), `framewell-${version}.zip`);
await fs.mkdir(path.dirname(out), { recursive: true });
await fs.writeFile(out, Buffer.from(await makeZip(files).arrayBuffer()));
console.log(`${out} (${files.length} Dateien)`);
