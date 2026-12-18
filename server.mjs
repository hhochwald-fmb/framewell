// Framewell-Server: Web-App, Konten, Projekte und Bilder. Alles liegt als Dateien in DATA_DIR.
import http from 'node:http';
import { promises as fs, mkdirSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { HttpError } from './lib/errors.mjs';
import { DEFAULTS, Store, writeAtomic } from './lib/store.mjs';
import { Accounts, publicUser } from './lib/accounts.mjs';
import { sendMail } from './lib/mail.mjs';
import { REPO_RE, RESTART_CODE, Updater } from './lib/updater.mjs';

const ROOT = path.dirname(fileURLToPath(import.meta.url)), PUBLIC = path.join(ROOT, 'public');
const MB = 1024 * 1024, COOKIE = 'fw_session';
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.svg': 'image/svg+xml',
  '.ttf': 'font/ttf', '.otf': 'font/otf', '.woff': 'font/woff', '.woff2': 'font/woff2',
};
// Kein SVG-Upload: SVG kann Skripte enthalten.
const UPLOADS = new Set(['.png', '.jpg', '.webp', '.ttf', '.otf', '.woff', '.woff2']);
const ID = /^[0-9a-f-]{36}$/, ASSET = /^[0-9a-f-]{36}\.[a-z0-9]{3,5}$/;

async function readBody(req, max) {
  const chunks = []; let size = 0;
  for await (const c of req) { if ((size += c.length) > max) throw new HttpError(413, `Datei zu groß (max. ${Math.round(max / MB) || 1} MB)`); chunks.push(c); }
  return Buffer.concat(chunks);
}
async function readJson(req, max = 64 * 1024) {
  const b = await readBody(req, max); if (!b.length) return {};
  let v; try { v = JSON.parse(b.toString('utf8')); } catch { throw new HttpError(400, 'Ungültiges JSON'); }
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw new HttpError(400, 'Ungültige Anfrage'); return v;
}
function json(res, status, body) { res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }); res.end(JSON.stringify(body)); }
async function sendFile(res, file, cache) {
  let data; try { data = await fs.readFile(file); } catch { throw new HttpError(404, 'Nicht gefunden'); }
  res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream', 'cache-control': cache }); res.end(data);
}

export async function start({ port = Number(process.env.PORT || 8095), dataDir = process.env.DATA_DIR || path.join(ROOT, 'data'), baseUrl = process.env.BASE_URL || 'http://localhost:8095' } = {}) {
  const PROJECTS = path.join(dataDir, 'projects'), ASSETS = path.join(dataDir, 'assets');
  for (const d of [PROJECTS, ASSETS]) mkdirSync(d, { recursive: true });
  const base = baseUrl.replace(/\/+$/, ''), secure = base.startsWith('https:');
  const hosts = new Set(['localhost', '127.0.0.1', '[::1]', new URL(base).hostname, ...(process.env.ALLOWED_HOSTS || '').split(',').map((s) => s.trim()).filter(Boolean)]);
  const store = new Store(dataDir), updater = new Updater(ROOT, dataDir, store);

  async function allProjects() {
    const list = [];
    for (const f of await fs.readdir(PROJECTS)) if (f.endsWith('.json')) try { list.push(JSON.parse(await fs.readFile(path.join(PROJECTS, f), 'utf8'))); } catch (e) { console.error(`Projekt ${f} nicht lesbar:`, e.message); }
    return list;
  }
  // Löscht Projekte und Bilder eines Kontos
  async function removeData(userId) {
    for (const p of await allProjects()) if (p.owner === userId) await fs.rm(path.join(PROJECTS, `${p.id}.json`), { force: true });
    for (const [a, owner] of Object.entries(store.data.assets)) if (owner === userId) { await fs.rm(path.join(ASSETS, a), { force: true }); delete store.data.assets[a]; }
    await store.save();
  }
  // Projekte und Bilder aus der Zeit ohne Konten gehören dem ersten Admin.
  async function adoptOldData(userId) {
    for (const p of await allProjects()) if (!p.owner && ID.test(p.id)) await writeAtomic(path.join(PROJECTS, `${p.id}.json`), JSON.stringify({ ...p, owner: userId }));
    for (const a of await fs.readdir(ASSETS)) if (ASSET.test(a)) store.data.assets[a] ??= userId;
    await store.save();
  }
  const accounts = new Accounts(store, dataDir, base, removeData);

  const cookieOf = (req) => (req.headers.cookie || '').split(/;\s*/).find((c) => c.startsWith(`${COOKIE}=`))?.slice(COOKIE.length + 1) || '';
  const setCookie = (res, v, maxAge) => res.setHeader('set-cookie', `${COOKIE}=${v}; Path=/; HttpOnly; SameSite=Lax${secure ? '; Secure' : ''}${maxAge != null ? `; Max-Age=${maxAge}` : ''}`);
  const ipOf = (req) => (process.env.TRUST_PROXY === '1' && req.headers['x-forwarded-for']?.split(',').pop().trim()) || req.socket.remoteAddress || '';
  async function signIn(res, u, remember) { const s = await accounts.startSession(u, remember); setCookie(res, s.raw, s.maxAge); }
  function state(user) {
    const s = { version: updater.version, setup: !store.data.users.length, user: publicUser(user), registration: store.setting('registration_enabled'), mail: store.mail.transport !== 'off', privacy: store.setting('privacy_text'), imprint: store.setting('imprint_text') };
    if (user?.role === 'admin') s.pending = store.data.users.filter((u) => u.status === 'pending' || u.status === 'pending_email').length;
    return s;
  }
  function restart() { setTimeout(() => process.exit(RESTART_CODE), 400); }

  async function authApi(req, res, action) {
    const b = await readJson(req);
    if (action === 'setup') { const u = await accounts.setup(b); await adoptOldData(u.id); await signIn(res, u, false); return json(res, 201, state(u)); }
    if (action === 'login') { const u = await accounts.login(b.email, b.password, ipOf(req)); await signIn(res, u, b.remember); return json(res, 200, state(u)); }
    if (action === 'logout') { await accounts.endSession(cookieOf(req)); setCookie(res, '', 0); return json(res, 200, {}); }
    if (action === 'register') return json(res, 201, { message: await accounts.register(b, ipOf(req)) });
    if (action === 'verify') return json(res, 200, { message: await accounts.verify(b.token) });
    if (action === 'forgot') { await accounts.forgot(b.email, ipOf(req)); return json(res, 200, { message: 'Falls es ein Konto mit dieser Adresse gibt, haben wir dir einen Link geschickt.' }); }
    if (action === 'reset') { await accounts.reset(b.token, b.password); return json(res, 200, { message: 'Dein Passwort ist geändert. Du kannst dich jetzt anmelden.' }); }
    throw new HttpError(404, 'Nicht gefunden');
  }
  async function accountApi(req, res, user, action) {
    const b = await readJson(req);
    if (req.method === 'POST' && action === 'password') { await accounts.changePassword(user, b.old, b.password); await signIn(res, user, false); return json(res, 200, { message: 'Passwort geändert. Andere Geräte sind abgemeldet.' }); }
    if (req.method === 'POST' && action === 'delete') {
      if (!await accounts.confirm(user, b.password)) throw new HttpError(403, 'Das Passwort ist falsch.');
      await accounts.remove(user, user.id); setCookie(res, '', 0); return json(res, 200, { message: 'Dein Konto und alle Projekte sind gelöscht.' });
    }
    throw new HttpError(404, 'Nicht gefunden');
  }
  const mailView = () => { const { pass, ...m } = store.mail; return { ...m, hasPass: !!pass }; };
  function mailInput(b) {
    const old = store.mail, m = { transport: ['off', 'smtp', 'log'].includes(b.transport) ? b.transport : 'off', security: ['tls', 'starttls', 'none'].includes(b.security) ? b.security : 'starttls', port: Math.min(65535, Math.max(1, Number(b.port) || 587)) };
    for (const k of ['host', 'user', 'from', 'fromName']) m[k] = String(b[k] ?? '').replace(/[\r\n]/g, '').trim().slice(0, 200);
    // Gespeichertes Passwort nur für denselben Server weiterverwenden, nie an einen anderen schicken.
    m.pass = b.pass ? String(b.pass).slice(0, 500) : (m.host === old.host && m.user === old.user ? old.pass : '');
    if (m.transport === 'smtp' && (!m.host || !/^[^\s<>@"]+@[^\s<>@"]+$/.test(m.from))) throw new HttpError(422, 'Bitte gib Mailserver und Absenderadresse an.');
    if (m.transport === 'smtp' && m.security === 'none' && m.user) throw new HttpError(422, 'Ohne Verschlüsselung wird kein Passwort übertragen. Wähle TLS oder STARTTLS.');
    return m;
  }
  async function adminApi(req, res, admin, [area, id, action]) {
    const get = req.method === 'GET', post = req.method === 'POST', put = req.method === 'PUT';
    if (area === 'users') {
      if (get && !id) return json(res, 200, store.data.users.map((u) => ({ ...publicUser(u), status: u.status, verified: !!u.verified, created: u.created, lastLogin: u.lastLogin || null })).sort((a, b) => b.created - a.created));
      if (post && !id) { await accounts.create(admin, await readJson(req)); return json(res, 201, { message: 'Konto angelegt.' }); }
      if (post && action) return json(res, 200, await accounts.action(admin, id, action, await readJson(req)));
      if (req.method === 'DELETE' && id) { if (id === admin.id) throw new HttpError(409, 'Dein eigenes Konto löschst du unter „Mein Konto“.'); await accounts.remove(admin, id); return json(res, 200, { message: 'Konto und alle Projekte gelöscht.' }); }
    }
    if (area === 'settings') {
      const keys = Object.keys(DEFAULTS).filter((k) => k !== 'mail');
      if (get) return json(res, 200, Object.fromEntries(keys.map((k) => [k, store.setting(k)])));
      if (put) {
        const b = await readJson(req, MB);
        if ('update_repo' in b && !REPO_RE.test(b.update_repo)) throw new HttpError(422, 'Das Repository muss die Form konto/projekt haben.');
        for (const k of keys) if (k in b) store.data.settings[k] = typeof DEFAULTS[k] === 'boolean' ? b[k] === true : String(b[k]).slice(0, 50000);
        store.log(admin, 'Einstellungen geändert'); await store.save(); return json(res, 200, { message: 'Einstellungen gespeichert.' });
      }
    }
    if (area === 'mail') {
      if (get) return json(res, 200, mailView());
      if (put) { store.data.settings.mail = mailInput(await readJson(req)); store.log(admin, 'Mail-Einstellungen geändert'); await store.save(); return json(res, 200, { message: 'Mail-Einstellungen gespeichert.' }); }
      if (post && id === 'test') {
        const m = mailInput(await readJson(req)); if (m.transport === 'off') throw new HttpError(422, 'Der Mailversand ist ausgeschaltet.');
        try { await sendMail(m, dataDir, admin.email, 'Framewell: Testmail', 'Der Mailversand von Framewell funktioniert.\n'); } catch (e) { throw new HttpError(422, e.message); }
        return json(res, 200, { message: `Testmail an ${admin.email} verschickt.` });
      }
    }
    if (area === 'audit' && get) return json(res, 200, store.data.audit.slice(-300).reverse());
    if (area === 'update') {
      if (get && !id) return json(res, 200, await updater.status());
      if (get && id === 'check') return json(res, 200, await updater.latest());
      if (post && (id === 'install' || id === 'upload')) {
        const r = id === 'install' ? await updater.installLatest() : await updater.install(await readBody(req, 40 * MB));
        store.log(admin, 'Update installiert', null, `${updater.version} → ${r.version}`); await store.save();
        json(res, 200, { ...r, message: `Version ${r.version} ist installiert. Framewell startet neu.` }); return restart();
      }
    }
    throw new HttpError(404, 'Nicht gefunden');
  }
  async function api(req, res, url) {
    const [, , kind, id, ...rest] = url.pathname.split('/');
    // Eigener Header für Schreibzugriffe: fremde Webseiten können ihn nicht ohne CORS-Freigabe setzen.
    if (req.method !== 'GET' && req.headers['x-framewell'] !== '1') throw new HttpError(403, 'Verboten');
    const user = accounts.session(cookieOf(req));
    if (kind === 'state' && req.method === 'GET') return json(res, 200, state(user));
    if (kind === 'auth' && req.method === 'POST') return authApi(req, res, id);
    if (!user) throw new HttpError(401, 'Bitte melde dich an.');
    if (kind === 'account') return accountApi(req, res, user, id);
    if (kind === 'admin') { if (user.role !== 'admin') throw new HttpError(403, 'Nur für die Administration.'); return adminApi(req, res, user, [id, ...rest]); }
    if (kind === 'projects' && !id && req.method === 'GET') return json(res, 200, (await allProjects()).filter((p) => p.owner === user.id).sort((a, b) => (b.updated || 0) - (a.updated || 0)));
    if (kind === 'projects' && id) {
      if (!ID.test(id)) throw new HttpError(400, 'Ungültige Projekt-ID');
      const file = path.join(PROJECTS, `${id}.json`); let old = null;
      try { old = JSON.parse(await fs.readFile(file, 'utf8')); } catch (e) { if (e.code !== 'ENOENT') throw e; }
      if (old ? old.owner !== user.id : req.method !== 'PUT') throw new HttpError(404, 'Nicht gefunden');
      if (req.method === 'GET') return json(res, 200, old);
      if (req.method === 'PUT') {
        const p = await readJson(req, 10 * MB);
        if (p.id !== id || !Array.isArray(p.screens)) throw new HttpError(400, 'Ungültiges Projekt');
        p.updated = Date.now(); p.owner = user.id; await writeAtomic(file, JSON.stringify(p)); return json(res, 200, { updated: p.updated });
      }
      if (req.method === 'DELETE') { await fs.rm(file, { force: true }); return json(res, 200, {}); }
    }
    if (kind === 'assets' && !id && req.method === 'POST') {
      const ext = path.extname(url.searchParams.get('name') || '').toLowerCase().replace('.jpeg', '.jpg');
      if (!UPLOADS.has(ext)) throw new HttpError(415, 'Nur PNG, JPG, WebP und Schriftdateien');
      const name = randomUUID() + ext; await writeAtomic(path.join(ASSETS, name), await readBody(req, 40 * MB));
      store.data.assets[name] = user.id; await store.save(); return json(res, 201, { id: name });
    }
    throw new HttpError(404, 'Nicht gefunden');
  }

  const server = http.createServer(async (req, res) => {
    for (const [k, v] of Object.entries({ 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', 'content-security-policy': "default-src 'self'; img-src 'self' blob: data:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'" })) res.setHeader(k, v);
    try {
      if (!hosts.has((req.headers.host || '').replace(/:\d+$/, ''))) throw new HttpError(403, 'Unbekannter Host');
      store.refresh();
      const url = new URL(req.url, 'http://localhost');
      if (url.pathname.startsWith('/api/')) return await api(req, res, url);
      if (req.method !== 'GET') throw new HttpError(405, 'Methode nicht erlaubt');
      if (url.pathname.startsWith('/assets/')) {
        const name = url.pathname.slice(8), user = accounts.session(cookieOf(req));
        if (!user || !ASSET.test(name) || store.data.assets[name] !== user.id) throw new HttpError(404, 'Nicht gefunden');
        return await sendFile(res, path.join(ASSETS, name), 'private, max-age=31536000, immutable');
      }
      let rel; try { rel = decodeURIComponent(url.pathname); } catch { throw new HttpError(400, 'Ungültige Adresse'); }
      const file = path.join(PUBLIC, rel === '/' ? 'index.html' : path.normalize(rel));
      if (!file.startsWith(PUBLIC + path.sep)) throw new HttpError(404, 'Nicht gefunden');
      await sendFile(res, file, 'no-cache');
    } catch (e) {
      if (!e.status) console.error(e);
      if (!res.headersSent) json(res, e.status || 500, { error: e.status ? e.message : 'Serverfehler', fields: e.fields }); else res.end();
    }
  });
  await new Promise((ok, no) => { server.once('error', no); server.listen(port, ok); });
  return server;
}
// realpath: Der Datenordner mit den Updates kann hinter einem Symlink liegen.
if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  const server = await start();
  console.log(`Framewell läuft auf Port ${server.address().port}`);
  process.send?.('ready');
  for (const s of ['SIGTERM', 'SIGINT']) process.on(s, () => process.exit(0));
}
