// Findet die zu startende Programmversion: Image (/app) oder ein Online-Update in data/app/<version>.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
export const VERSION_RE = /^\d+\.\d+\.\d+$/;
export function compare(a, b) { const x = a.split('.').map(Number), y = b.split('.').map(Number); for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] - y[i]; return 0; }
export const readVersion = (dir) => { try { return readFileSync(path.join(dir, 'VERSION'), 'utf8').trim(); } catch { return ''; } };
// Neueste zuerst. Versionen mit der Datei BROKEN sind schon einmal nicht gestartet.
export function candidates(root, dataDir) {
  const dir = path.join(dataDir, 'app'), list = [{ dir: root, version: readVersion(root), image: true }];
  if (existsSync(dir)) for (const v of readdirSync(dir)) if (VERSION_RE.test(v) && readVersion(path.join(dir, v)) === v && !existsSync(path.join(dir, v, 'BROKEN'))) list.push({ dir: path.join(dir, v), version: v, image: false });
  return list.sort((a, b) => compare(b.version, a.version) || (b.image - a.image));
}
