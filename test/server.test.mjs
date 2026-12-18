import test from 'node:test';
import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import net from 'node:net';
import { fork, execFileSync } from 'node:child_process';
import { deflateRawSync } from 'node:zlib';
import { start } from '../server.mjs';
import { makeProject } from '../public/model.js';
import { crc32, makeZip } from '../public/export.js';
import { allowed } from '../lib/updater.mjs';
import { readZip } from '../lib/zip.mjs';
import { smtpSend, buildMessage } from '../lib/mail.mjs';

const ROOT = path.join(import.meta.dirname, '..'), PW = 'ein-langes-passwort';
async function tmpDir(t) { const d = await fs.mkdtemp(path.join(os.tmpdir(), 'framewell-')); t.after(() => fs.rm(d, { recursive: true, force: true, maxRetries: 5 })); return d; }
function client(base) {
  const c = { cookie: '', async req(method, url, body) {
    const r = await fetch(base + url, { method, body: body === undefined ? undefined : body instanceof Uint8Array || typeof body === 'string' ? body : JSON.stringify(body), headers: { 'x-framewell': '1', cookie: c.cookie } });
    const sc = r.headers.get('set-cookie'); if (sc) c.cookie = sc.split(';')[0];
    const text = await r.text(); let data; try { data = JSON.parse(text); } catch { data = text; } return { status: r.status, data, cookie: sc };
  } }; return c;
}
async function boot(t, dir) { const s = await start({ port: 0, dataDir: dir, baseUrl: 'http://localhost:8095' }); t.after(() => { s.close(); s.closeAllConnections(); }); return `http://localhost:${s.address().port}`; }
const admin = { name: 'Admin', email: 'admin@example.org', password: PW };
const mails = async (dir) => (await fs.readFile(path.join(dir, 'mail.log'), 'utf8')).trim().split('\n').map((l) => JSON.parse(l));

test('Einrichtung übernimmt alte Projekte; Daten sind je Konto getrennt', async (t) => {
  const dir = await tmpDir(t), old = makeProject('Alt', 'portrait', ['iphone-medium'], 'de-DE'), asset = '11111111-1111-1111-1111-111111111111.png';
  for (const d of ['projects', 'assets']) await fs.mkdir(path.join(dir, d));
  await fs.writeFile(path.join(dir, 'projects', `${old.id}.json`), JSON.stringify(old)); await fs.writeFile(path.join(dir, 'assets', asset), 'bild');
  const base = await boot(t, dir), a = client(base), u = client(base);
  assert.equal((await a.req('GET', '/api/state')).data.setup, true);
  for (const [m, p] of [['GET', '/api/projects'], ['GET', '/api/admin/users'], ['POST', '/api/assets?name=a.png'], ['PUT', `/api/projects/${old.id}`]]) assert.equal((await a.req(m, p, m === 'GET' ? undefined : '{}')).status, 401, p);
  assert.equal((await a.req('GET', `/assets/${asset}`)).status, 404);
  const two = await Promise.all([a.req('POST', '/api/auth/setup', admin), client(base).req('POST', '/api/auth/setup', { ...admin, email: 'x@example.org' })]);
  assert.deepEqual(two.map((r) => r.status).sort(), [201, 409]);
  if (two[0].status !== 201) await a.req('POST', '/api/auth/login', { email: 'x@example.org', password: PW });
  assert.equal((await a.req('GET', '/api/projects')).data[0].name, 'Alt'); assert.equal((await a.req('GET', `/assets/${asset}`)).data, 'bild');
  // Ohne Mailversand: Registrierung wartet direkt auf Freischaltung
  const reg = { name: 'Nutzer', email: 'Nutzer@Example.org', password: PW };
  assert.equal((await u.req('POST', '/api/auth/register', { ...reg, password: 'kurz' })).status, 422);
  assert.equal((await u.req('POST', '/api/auth/register', reg)).status, 201);
  assert.equal((await u.req('POST', '/api/auth/login', reg)).status, 403);
  assert.equal((await a.req('GET', '/api/state')).data.pending, 1);
  const id = (await a.req('GET', '/api/admin/users')).data.find((x) => x.email === 'nutzer@example.org').id;
  assert(!JSON.stringify((await a.req('GET', '/api/admin/users')).data).includes('hash'));
  assert.equal((await a.req('POST', `/api/admin/users/${id}/approve`, {})).status, 200);
  const login = await u.req('POST', '/api/auth/login', { ...reg, remember: true });
  assert.equal(login.status, 200); assert.match(login.cookie, /HttpOnly; SameSite=Lax; Max-Age=/);
  assert.equal((await u.req('GET', '/api/admin/users')).status, 403); assert.deepEqual((await u.req('GET', '/api/projects')).data, []);
  for (const m of ['GET', 'PUT', 'DELETE']) assert.equal((await u.req(m, `/api/projects/${old.id}`, m === 'PUT' ? old : undefined)).status, 404, m);
  assert.equal((await u.req('GET', `/assets/${asset}`)).status, 404);
  const p = makeProject('Neu', 'portrait', ['iphone-medium'], 'de-DE'); p.owner = 'gefälscht';
  assert.equal((await u.req('PUT', `/api/projects/${p.id}`, p)).status, 200); assert.equal((await u.req('GET', '/api/projects')).data.length, 1); assert.equal((await a.req('GET', '/api/projects')).data.length, 1);
  const up = (await u.req('POST', '/api/assets?name=x.PNG', 'abc')).data.id; assert.equal((await u.req('GET', `/assets/${up}`)).data, 'abc'); assert.equal((await u.req('POST', '/api/assets?name=x.svg', 'x')).status, 415);
  // Sperren beendet die Sitzung sofort, Löschen entfernt Projekte und Bilder
  await a.req('POST', `/api/admin/users/${id}/disable`, {}); assert.equal((await u.req('GET', '/api/projects')).status, 401);
  assert.equal((await a.req('DELETE', `/api/admin/users/${id}`)).status, 200);
  await assert.rejects(fs.stat(path.join(dir, 'projects', `${p.id}.json`))); await assert.rejects(fs.stat(path.join(dir, 'assets', up)));
  assert(!JSON.stringify((await a.req('GET', '/api/admin/audit')).data).includes('nutzer@'));
  const self = (await a.req('GET', '/api/state')).data.user.id;
  assert.equal((await a.req('POST', `/api/admin/users/${self}/role`, { role: 'user' })).status, 409); assert.equal((await a.req('POST', '/api/account/delete', { password: PW })).status, 409);
  assert.equal((await fs.stat(path.join(dir, 'accounts.json'))).mode & 0o777, 0o600);
});
test('Mailbestätigung, Passwort-Reset, Drosselung und Schutz', async (t) => {
  const dir = await tmpDir(t), base = await boot(t, dir), a = client(base), u = client(base);
  await a.req('POST', '/api/auth/setup', admin);
  assert.equal((await a.req('PUT', '/api/admin/mail', { transport: 'log', from: 'fw@example.org', host: 'h', user: 'u', pass: 'geheim' })).status, 200);
  assert(!JSON.stringify((await a.req('GET', '/api/admin/mail')).data).includes('geheim'));
  await a.req('PUT', '/api/admin/settings', { allowed_email_domains: 'example.org', privacy_text: 'Text' });
  const reg = { name: 'N N', email: 'n@example.org', password: PW };
  assert.equal((await u.req('POST', '/api/auth/register', { ...reg, email: 'n@boese.de', privacy: true })).status, 422); assert.equal((await u.req('POST', '/api/auth/register', reg)).status, 422);
  assert.equal((await u.req('POST', '/api/auth/register', { ...reg, privacy: true })).status, 201);
  const token = (kind, list) => list.findLast((m) => m.text.includes(`#/${kind}/`)).text.match(new RegExp(`#/${kind}/(\\S+)`))[1];
  const v = token('verify', await mails(dir));
  assert.equal((await u.req('POST', '/api/auth/reset', { token: v, password: PW })).status, 400);
  assert.equal((await u.req('POST', '/api/auth/verify', { token: v })).status, 200); assert.equal((await u.req('POST', '/api/auth/verify', { token: v })).status, 400);
  assert.equal((await u.req('POST', '/api/auth/login', reg)).status, 403);
  const id = (await a.req('GET', '/api/admin/users')).data.find((x) => x.email === reg.email).id; await a.req('POST', `/api/admin/users/${id}/approve`, {});
  assert.equal((await u.req('POST', '/api/auth/login', reg)).status, 200);
  assert((await mails(dir)).some((m) => m.to === admin.email && m.subject.includes('Neue Registrierung')));
  await u.req('POST', '/api/auth/forgot', { email: reg.email }); assert.equal((await u.req('POST', '/api/auth/forgot', { email: 'gibtsnicht@example.org' })).status, 200);
  let r; for (let i = 0; i < 100 && !r; i++) { r = (await mails(dir)).find((m) => m.text.includes('#/reset/')); if (!r) await new Promise((ok) => setTimeout(ok, 10)); }
  assert.equal((await u.req('POST', '/api/auth/reset', { token: token('reset', [r]), password: 'neues-langes-passwort' })).status, 200);
  assert.equal((await u.req('GET', '/api/projects')).status, 401, 'alte Sitzung endet nach Passwortwechsel');
  // Notfall-Skript: der laufende Server übernimmt den neuen Link
  const out = execFileSync(process.execPath, [path.join(ROOT, 'bin/admin.mjs'), admin.email], { env: { ...process.env, DATA_DIR: dir } }).toString();
  assert.equal((await client(base).req('POST', '/api/auth/reset', { token: out.match(/#\/reset\/(\S+)/)[1], password: PW })).status, 200);
  for (let i = 0; i < 5; i++) assert.equal((await u.req('POST', '/api/auth/login', { email: reg.email, password: 'falsch' })).status, 401);
  assert.equal((await u.req('POST', '/api/auth/login', { email: reg.email, password: 'neues-langes-passwort' })).status, 429);
  assert.equal((await fetch(`${base}/api/auth/logout`, { method: 'POST' })).status, 403); assert.equal((await fetch(`${base}/%2e%2e%2fserver.mjs`)).status, 404);
  const status = await new Promise((ok) => http.get(base, { headers: { host: 'evil.example' } }, (x) => { x.resume(); ok(x.statusCode); })); assert.equal(status, 403);
});
test('Beschädigte Kontendatei startet keine neue Einrichtung', async (t) => {
  const dir = await tmpDir(t); await fs.writeFile(path.join(dir, 'accounts.json'), '{kaputt'); await assert.rejects(start({ port: 0, dataDir: dir }));
});
test('SMTP-Dialog und Mailkopf', async (t) => {
  let got = ''; const srv = net.createServer((s) => {
    let data = false; s.write('220 hi\r\n'); s.on('data', (d) => { for (const l of d.toString().split('\r\n').slice(0, -1)) { if (data) { if (l === '.') { data = false; s.write('250 ok\r\n'); } else got += `${l}\n`; continue; } if (l === 'DATA') { data = true; s.write('354 go\r\n'); } else if (l.startsWith('EHLO')) s.write('250-x\r\n250 y\r\n'); else if (l === 'QUIT') s.end('221 bye\r\n'); else s.write('250 ok\r\n'); } });
  }); await new Promise((ok) => srv.listen(0, ok)); t.after(() => srv.close());
  const cfg = { host: 'localhost', port: srv.address().port, security: 'none', user: '', from: 'a@example.org', fromName: 'Främewell' };
  await smtpSend(cfg, 'b@example.org', buildMessage(cfg, 'b@example.org', 'Grüße\r\nBcc: x@y.z', 'Hällo'));
  assert(!/^Bcc:/m.test(got)); assert(got.includes(Buffer.from('Hällo').toString('base64')));
  assert.throws(() => buildMessage(cfg, 'b@example.org>\r\nX: y', 's', 't'));
});
test('ZIP-Leser und erlaubte Pfade', () => {
  for (const p of ['../x', 'lib/../../x', 'data/accounts.json', '/etc/x', 'lib\\x', 'start.mjs', '.git/config', 'lib//x']) assert.equal(allowed(p), false, p);
  for (const p of ['lib/a.mjs', 'public/app.js', 'VERSION', 'server.mjs']) assert.equal(allowed(p), true, p);
  const data = Buffer.from('hallo '.repeat(50)), def = deflateRawSync(data), n = Buffer.from('a.txt'), l = Buffer.alloc(30), c = Buffer.alloc(46), e = Buffer.alloc(22);
  l.writeUInt32LE(0x04034b50); l.writeUInt16LE(n.length, 26);
  c.writeUInt32LE(0x02014b50); c.writeUInt16LE(8, 10); c.writeUInt32LE(crc32(data), 16); c.writeUInt32LE(def.length, 20); c.writeUInt32LE(data.length, 24); c.writeUInt16LE(n.length, 28);
  e.writeUInt32LE(0x06054b50); e.writeUInt16LE(1, 10); e.writeUInt32LE(30 + n.length + def.length, 16);
  assert.deepEqual(readZip(Buffer.concat([l, n, def, c, n, e])).get('a.txt')(), data); assert.throws(() => readZip(Buffer.from('kein zip, aber lang genug für die Prüfung')));
});
test('Update installiert, startet neu und fällt bei defekter Version zurück', { timeout: 60000 }, async (t) => {
  const dir = await tmpDir(t), appDir = path.join(dir, 'app'), data = path.join(dir, 'data'); await fs.mkdir(appDir); await fs.mkdir(data);
  for (const f of ['VERSION', 'package.json', 'README.md', 'start.mjs', 'server.mjs', 'lib', 'bin', 'public']) await fs.cp(path.join(ROOT, f), path.join(appDir, f), { recursive: true });
  const free = net.createServer(); await new Promise((ok) => free.listen(0, ok)); const { port } = free.address(); await new Promise((ok) => free.close(ok));
  const proc = fork(path.join(appDir, 'start.mjs'), { env: { ...process.env, DATA_DIR: data, PORT: String(port) }, silent: true });
  const gone = new Promise((ok) => proc.once('exit', ok)); t.after(async () => { proc.kill('SIGTERM'); await gone; });
  const a = client(`http://localhost:${port}`), version = async () => { try { return (await a.req('GET', '/api/state')).data.version; } catch { return ''; } };
  const until = async (fn) => { for (let i = 0; i < 400; i++) { if (await fn()) return; await new Promise((ok) => setTimeout(ok, 50)); } assert.fail('Zeit abgelaufen'); };
  const v0 = (await fs.readFile(path.join(ROOT, 'VERSION'), 'utf8')).trim(); await until(async () => await version() === v0);
  await a.req('POST', '/api/auth/setup', admin);
  const pack = async (v, server) => {
    const files = []; for (const e of await fs.readdir(appDir, { recursive: true, withFileTypes: true })) { const rel = path.relative(appDir, path.join(e.parentPath, e.name)); if (e.isFile()) files.push({ name: `konto-framewell-abc/${rel}`, data: new Uint8Array(rel === 'VERSION' ? Buffer.from(v) : rel === 'server.mjs' && server ? Buffer.from(server) : await fs.readFile(path.join(appDir, rel))) }); }
    return new Uint8Array(await makeZip(files).arrayBuffer());
  };
  const up = (z) => a.req('POST', '/api/admin/update/upload', z);
  assert.equal((await up(await pack(v0))).status, 409); assert.equal((await up(await pack('9.0.0', 'leer'))).status, 422); assert.equal(await version(), v0);
  assert.equal((await up(await pack('9.0.1'))).status, 200); await until(async () => await version() === '9.0.1');
  assert.equal((await a.req('GET', '/api/admin/update')).status, 200, 'Anmeldung übersteht den Neustart');
  assert.equal((await up(await pack('9.0.2', 'export async function start() {}\nthrow new Error("defekt")'))).status, 200);
  await until(async () => { if (await version() !== '9.0.1') return false; const s = await a.req('GET', '/api/admin/update'); return s.data.installed.some((x) => x.version === '9.0.2' && x.broken); });
});
