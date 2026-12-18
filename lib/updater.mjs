// Online-Update wie in ChalkNorris: neuestes GitHub-Release oder ZIP-Upload. Jede Version bekommt einen eigenen
// Ordner in data/app, die laufende wird nie überschrieben. start.mjs fällt bei einem Fehlstart auf die vorige zurück.
import { createHash } from 'node:crypto';
import { existsSync, promises as fs } from 'node:fs';
import path from 'node:path';
import { HttpError } from './errors.mjs';
import { readZip } from './zip.mjs';
import { compare, readVersion, VERSION_RE } from './versions.mjs';

export const RESTART_CODE = 75;
const HOSTS = new Set(['api.github.com', 'github.com', 'codeload.github.com', 'objects.githubusercontent.com', 'release-assets.githubusercontent.com']);
const MAX = 40 * 1024 * 1024;
export const REPO_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const FILES = new Set(['VERSION', 'package.json', 'server.mjs', 'README.md', 'LICENSE', 'CHANGELOG.md']);
export const allowed = (rel) => !/(^|\/)\.\.?(\/|$)|[\\:\0]|^\/|\/\//.test(rel) && (FILES.has(rel) || /^(lib|public|bin)\/./.test(rel));
const REQUIRED = { 'server.mjs': 'export async function start', 'lib/updater.mjs': 'RESTART_CODE', 'lib/accounts.mjs': 'class Accounts', 'public/index.html': 'app.js', 'public/app.js': 'import', 'package.json': '"module"' };

async function get(url, repo) {
  for (let i = 0; i < 6; i++) {
    const u = new URL(url);
    if (u.protocol !== 'https:' || !HOSTS.has(u.hostname)) throw new HttpError(502, 'Unerlaubte Update-Adresse.');
    let r;
    try { r = await fetch(u, { redirect: 'manual', signal: AbortSignal.timeout(120000), headers: { 'user-agent': 'Framewell-Updater', accept: 'application/vnd.github+json, application/octet-stream' } }); } catch (e) { throw new HttpError(502, `Verbindung zu GitHub fehlgeschlagen (${e.cause?.code || e.name}).`); }
    if ([301, 302, 303, 307, 308].includes(r.status)) { url = new URL(r.headers.get('location'), u).href; await r.body?.cancel(); continue; }
    if (r.status === 404) throw new HttpError(502, `Im Repository „${repo}“ gibt es noch kein veröffentlichtes Release (oder es ist privat).`);
    if (!r.ok) throw new HttpError(502, `GitHub antwortet mit Fehler ${r.status}. Bitte später erneut versuchen.`);
    const parts = []; let size = 0;
    for await (const c of r.body) { if ((size += c.length) > MAX) throw new HttpError(502, 'Das Update-Paket ist zu groß.'); parts.push(c); }
    return Buffer.concat(parts);
  }
  throw new HttpError(502, 'Zu viele Weiterleitungen.');
}
export class Updater {
  constructor(root, dataDir, store) { Object.assign(this, { root, store, dir: path.join(dataDir, 'app'), version: readVersion(root) }); this.busy = false; }
  get repo() { return this.store.setting('update_repo'); }
  // Warum ein Online-Update hier nicht geht (leer = möglich)
  blocked() {
    if (existsSync(path.join(this.root, '.git'))) return 'Framewell läuft direkt aus dem Git-Ordner. Aktualisiere mit „git pull“.';
    return process.send ? '' : 'Framewell wurde ohne start.mjs gestartet. Ein Online-Update ist so nicht möglich.';
  }
  async status() {
    let old = []; try { old = (await fs.readdir(this.dir)).filter((v) => VERSION_RE.test(v)); } catch { /* noch kein Update */ }
    return { version: this.version, repo: this.repo, blocked: this.blocked(), installed: old.sort((a, b) => compare(b, a)).map((v) => ({ version: v, broken: existsSync(path.join(this.dir, v, 'BROKEN')) })), node: process.version };
  }
  async latest() {
    if (!REPO_RE.test(this.repo)) throw new HttpError(422, 'Kein gültiges Update-Repository eingestellt (Format: konto/projekt).');
    const j = JSON.parse((await get(`https://api.github.com/repos/${this.repo}/releases/latest`, this.repo)).toString('utf8'));
    const version = String(j.tag_name || '').replace(/^v/i, '');
    if (!VERSION_RE.test(version)) throw new HttpError(502, 'Das neueste Release hat keine gültige Versionsnummer.');
    const a = (j.assets || []).find((x) => /^framewell-.*\.zip$/i.test(x.name));
    return { version, name: String(j.name || ''), notes: String(j.body || '').slice(0, 6000), published: j.published_at, newer: compare(version, this.version) > 0, url: a?.browser_download_url || j.zipball_url, digest: a?.digest || '' };
  }
  async installLatest() {
    const i = await this.latest(); if (!i.newer) throw new HttpError(409, 'Es ist bereits die neueste Version installiert.');
    const zip = await get(i.url, this.repo);
    if (i.digest.startsWith('sha256:') && createHash('sha256').update(zip).digest('hex') !== i.digest.slice(7)) throw new HttpError(502, 'Das Paket ist beschädigt (Prüfsumme falsch). Nichts wurde verändert.');
    return this.install(zip);
  }
  async install(buf) {
    const why = this.blocked(); if (why) throw new HttpError(409, why);
    if (this.busy) throw new HttpError(409, 'Es läuft bereits ein Update.');
    this.busy = true;
    try {
      let files; try { files = readZip(buf); } catch (e) { throw new HttpError(422, e.message); }
      // Wurzel: kürzester Ordner mit VERSION und server.mjs (beim Quellcode-ZIP von GitHub ein Unterordner)
      const prefix = [...files.keys()].filter((n) => /(^|\/)VERSION$/.test(n)).map((n) => n.slice(0, -7)).filter((p) => files.has(`${p}server.mjs`)).sort((a, b) => a.length - b.length)[0];
      if (prefix === undefined) throw new HttpError(422, 'Das ZIP ist kein Framewell-Paket.');
      const out = new Map();
      try { for (const [n, read] of files) { const rel = n.slice(prefix.length); if (n.startsWith(prefix) && allowed(rel)) out.set(rel, read()); } } catch { throw new HttpError(422, 'Das Paket ist beschädigt. Nichts wurde verändert.'); }
      const version = out.get('VERSION').toString('utf8').trim();
      if (!VERSION_RE.test(version)) throw new HttpError(422, 'Ungültige Versionsangabe im Paket.');
      const c = compare(version, this.version);
      if (c <= 0) throw new HttpError(409, c ? `Das Paket (${version}) ist älter als die installierte Version (${this.version}).` : `Version ${version} ist bereits installiert.`);
      for (const [f, marker] of Object.entries(REQUIRED)) if (!out.get(f)?.includes(marker)) throw new HttpError(422, `Das Paket ist unvollständig (${f}). Nichts wurde verändert.`);
      const tmp = path.join(this.dir, `tmp-${process.pid}`), target = path.join(this.dir, version);
      await fs.rm(tmp, { recursive: true, force: true });
      try {
        for (const [rel, data] of out) { const f = path.join(tmp, rel); await fs.mkdir(path.dirname(f), { recursive: true }); await fs.writeFile(f, data); }
        await fs.rm(target, { recursive: true, force: true }); await fs.rename(tmp, target);
      } catch (e) { await fs.rm(tmp, { recursive: true, force: true }); console.error(e); throw new HttpError(500, 'Das Update konnte nicht gespeichert werden (Speicherplatz, Schreibrechte?).'); }
      // Die laufende und die zwei vorigen Versionen behalten
      const all = (await fs.readdir(this.dir)).filter((v) => VERSION_RE.test(v) && v !== version && v !== this.version).sort((a, b) => compare(b, a));
      for (const v of all.slice(2)) await fs.rm(path.join(this.dir, v), { recursive: true, force: true });
      return { version, files: out.size };
    } finally { this.busy = false; }
  }
}
