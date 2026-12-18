// Startet die neueste installierte Version. Startet ein Update nicht, läuft automatisch die vorige Version weiter.
import { fork } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { candidates } from './lib/versions.mjs';

const ROOT = path.dirname(fileURLToPath(import.meta.url)), DATA = process.env.DATA_DIR || path.join(ROOT, 'data'), RESTART = 75;
let child, stopping = false;
function run() {
  const c = candidates(ROOT, DATA)[0]; let ready = false;
  console.log(`Starte Framewell ${c.version}${c.image ? '' : ' (Online-Update)'}`);
  child = fork(path.join(c.dir, 'server.mjs'), { env: { ...process.env, DATA_DIR: DATA } });
  const timer = setTimeout(() => { if (!ready) child.kill('SIGKILL'); }, 30000);
  child.on('message', (m) => { if (m === 'ready') { ready = true; clearTimeout(timer); } });
  child.on('exit', (code) => {
    clearTimeout(timer);
    if (stopping) process.exit(0);
    if (code === RESTART) return run();
    if (!ready && !c.image) { console.error(`Version ${c.version} startet nicht und wird übersprungen.`); writeFileSync(path.join(c.dir, 'BROKEN'), new Date().toISOString()); return run(); }
    process.exit(code || 1);
  });
}
for (const s of ['SIGTERM', 'SIGINT']) process.on(s, () => { stopping = true; child.kill(s); });
run();
