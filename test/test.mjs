import test from 'node:test';
import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { inflateSync } from 'node:zlib';
import { execFileSync } from 'node:child_process';
import { encodePng, makeZip } from '../public/export.js';
import { guessFamily, makeProject, makeScreen, findProblems, outputSize, outputById, LAYOUTS, SETS, applySet, placeShots, findShot } from '../public/model.js';
import { parseText } from '../public/render.js';

const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'framewell-'));
test.after(() => fs.rm(tmp, { recursive: true, force: true }));

test('PNG ist RGB ohne Alpha und verlustfrei, ZIP ist gültig', async () => {
  const w = 5, h = 3, px = Uint8Array.from({ length: w * h * 4 }, (_, i) => (i % 4 === 3 ? 255 : (i * 37) % 256));
  const png = await encodePng(px, w, h), v = new DataView(png.buffer);
  assert.equal(v.getUint32(16), w); assert.equal(v.getUint32(20), h); assert.equal(png[25], 2);
  const at = Buffer.from(png).indexOf('IDAT'), raw = inflateSync(png.subarray(at + 4, at + 4 + v.getUint32(at - 4)));
  for (let y = 0; y < h; y++) for (let x = 0, c = [0, 0, 0]; x < w; x++) for (let k = 0; k < 3; k++) {
    c[k] = (c[k] + raw[y * (w * 3 + 1) + 1 + x * 3 + k]) & 255; assert.equal(c[k], px[(y * w + x) * 4 + k]);
  }
  const zip = path.join(tmp, 'a.zip');
  await fs.writeFile(zip, Buffer.from(await makeZip([{ name: 'de-DE/ä/01.png', data: png }, { name: 'b/02.png', data: png }]).arrayBuffer()));
  assert.match(execFileSync('unzip', ['-t', zip]).toString(), /No errors/);
});
test('Modell', () => {
  assert.equal(guessFamily(1206, 2622), 'iphone'); assert.equal(guessFamily(2266, 1488), 'ipad'); assert.equal(guessFamily(2880, 1800), 'mac'); assert.equal(guessFamily(750, 1334), 'iphone');
  assert.deepEqual(outputSize(outputById('ipad-13'), 'landscape'), [2752, 2064]); assert.deepEqual(outputSize(outputById('mac'), 'portrait'), [2880, 1800]);
  const p = makeProject('x', 'portrait', ['iphone-medium'], 'de-DE');
  for (const l of LAYOUTS) p.screens.push(makeScreen(l.id, 'de-DE'));
  p.screens[0].layers[0].shots['de-DE|iphone'] = 'a';
  const bad = findProblems(p, ['iphone-medium', 'ipad-13'], ['de-DE']);
  assert(bad.includes('Bild 1: iPad zeigt einen iPhone-Screenshot')); assert(bad.includes('Bild 2: iPad-Screenshot fehlt')); assert(!bad.includes('Bild 1: iPhone-Screenshot fehlt'));
});
test('Textmarkierung', () => {
  const [w] = parseText('Ein *blau*, **fett** 日本');
  assert.deepEqual(w.map((x) => x.p.map((p) => p.t).join('')), ['Ein', 'blau,', 'fett', '日', '本']);
  assert.equal(w[1].p[0].a, true); assert.equal(w[1].p[1].a, false); assert.equal(w[2].p[0].b, true); assert.equal(w[4].sp, false);
});
test('Screenshots landen in den Rahmen der Vorlage und überstehen einen Wechsel', () => {
  const p = makeProject('x', 'portrait', ['iphone-medium', 'ipad-13'], 'de-DE');
  assert.equal(placeShots(p, [1, 2, 3, 4, 5, 6, 7].map((i) => ({ id: `s${i}`, family: 'iphone' })), 'de-DE'), 0);
  const ids = () => p.screens.flatMap((s) => s.layers).filter((l) => l.type === 'device').map((l) => l.shots['de-DE|iphone']).filter(Boolean);
  const all = ['s1', 's2', 's3', 's4', 's5', 's6', 's7'];
  assert.equal(p.screens.length, 7); assert.deepEqual(ids(), all); assert.equal(p.screens[0].layers[0].frame, 'frame');
  p.screens[1].layers.find((l) => l.type === 'text').text = { 'de-DE': 'Meins' };
  for (const set of SETS.filter((s) => s.id !== 'plain')) { assert.equal(applySet(p, set.id), 0, set.id); assert.deepEqual(ids(), all, set.id); assert.equal(p.screens[1].layers.find((l) => l.type === 'text').text['de-DE'], 'Meins'); }
  placeShots(p, [{ id: 'pad', family: 'ipad' }], 'de-DE');
  const devs = p.screens.flatMap((s) => s.layers).filter((l) => l.type === 'device');
  assert.equal(findShot(devs[0], p, 'de-DE', 'ipad').id, 'pad'); assert.equal(findShot(devs[1], p, 'de-DE', 'ipad').id, 's2');
});
test('Hintergrundbild bleibt beim Vorlagenwechsel erhalten', () => {
  const p = makeProject('x', 'portrait', ['iphone-medium'], 'de-DE');
  Object.assign(p.bg, { type: 'image', asset: 'foto', dim: 0.3 });
  applySet(p, 'poster');
  placeShots(p, [1, 2, 3, 4, 5, 6].map((i) => ({ id: `s${i}`, family: 'iphone' })), 'de-DE');
  assert.equal(p.bg.asset, 'foto'); assert.equal(p.bg.dim, 0.3); assert.equal(p.screens.length, 6); assert(p.screens.every((s) => !s.bg));
});
