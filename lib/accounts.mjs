// Registrierung, Bestätigung, Freischaltung, Anmeldung und Passwort-Reset (Ablauf wie in ChalkNorris).
import { createHash, randomBytes, randomUUID, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { HttpError } from './errors.mjs';
import { sendMail } from './mail.mjs';

export const MIN_PASSWORD = 12;
const kdf = promisify(scrypt), COST = { N: 32768, r: 8, p: 1, maxmem: 128 * 1024 * 1024 };
const HOUR = 3600e3, IDLE = 8 * HOUR, REMEMBER = 30 * 24 * HOUR, TTL = { verify: 48 * HOUR, reset: HOUR };
const sha = (s) => createHash('sha256').update(s).digest('hex');
export async function hashPassword(pw) { const salt = randomBytes(16); return `${salt.toString('hex')}:${(await kdf(pw.normalize('NFC'), salt, 32, COST)).toString('hex')}`; }
async function verifyPassword(pw, stored) { const [salt, hash] = stored.split(':'); return timingSafeEqual(await kdf(pw.normalize('NFC'), Buffer.from(salt, 'hex'), 32, COST), Buffer.from(hash, 'hex')); }
const DUMMY = `${'00'.repeat(16)}:${'00'.repeat(32)}`; // für gleichmäßige Antwortzeiten bei unbekannter Adresse
const str = (v, max = 200) => (typeof v === 'string' ? v.slice(0, max) : '');
const normEmail = (e) => str(e).trim().toLowerCase();
export const publicUser = (u) => u && { id: u.id, name: u.name, email: u.email, role: u.role };

// Drosselung im Speicher: 15 Minuten Pause nach zu vielen Versuchen. Keine IP-Adressen auf der Platte.
class Throttle {
  constructor() { this.map = new Map(); }
  locked(keys) { return keys.some(([k, limit]) => { const e = this.map.get(k); if (e && Date.now() - e.at > 15 * 60e3) { this.map.delete(k); return false; } return e && e.n >= limit; }); }
  hit(keys) { if (this.map.size > 20000) this.map.clear(); for (const [k] of keys) { const e = this.map.get(k) || { n: 0 }; e.n++; e.at = Date.now(); this.map.set(k, e); } }
  clear(k) { this.map.delete(k); }
}

export class Accounts {
  constructor(store, dataDir, baseUrl, onDelete = async () => {}) { Object.assign(this, { store, dataDir, baseUrl, onDelete }); this.throttle = new Throttle(); }
  get users() { return this.store.data.users; }
  byId(id) { const u = this.users.find((x) => x.id === id); if (!u) throw new HttpError(404, 'Konto nicht gefunden.'); return u; }
  byEmail(e) { return this.users.find((u) => u.email === normEmail(e)); }
  // Mailfehler brechen die eigentliche Aktion nicht ab. Rückgabe: true, false (aus) oder Fehlertext.
  async mail(to, subject, text) {
    try { return await sendMail(this.store.mail, this.dataDir, to, subject, text); } catch (e) { console.error('Mailversand:', e.message); return e.message; }
  }
  validate({ name, email, password }, checkDomain = false) {
    const f = {}, n = str(name).replace(/\s+/g, ' ').trim(), e = normEmail(email);
    if (n.length < 2 || n.length > 120) f.name = 'Bitte gib einen Namen an (2 bis 120 Zeichen).';
    const domains = this.store.setting('allowed_email_domains').split(/[\s,;]+/).map((d) => d.replace(/^@/, '').toLowerCase()).filter(Boolean);
    if (!/^[^\s<>@",;:\\]+@[^\s<>@",;:\\]+\.[^\s<>@",;:\\]+$/.test(e) || e.length > 190) f.email = 'Bitte gib eine gültige E-Mail-Adresse an.';
    else if (checkDomain && domains.length && !domains.includes(e.split('@')[1])) f.email = `Erlaubt sind nur Adressen mit ${domains.map((d) => `@${d}`).join(', ')}.`;
    Object.assign(f, this.passwordErrors(password));
    if (Object.keys(f).length) throw new HttpError(422, Object.values(f)[0], f);
    return { name: n, email: e };
  }
  passwordErrors(pw) { return typeof pw === 'string' && pw.length >= MIN_PASSWORD && pw.length <= 200 ? {} : { password: `Das Passwort muss mindestens ${MIN_PASSWORD} Zeichen lang sein.` }; }
  checkPassword(pw) { const f = this.passwordErrors(pw); if (f.password) throw new HttpError(422, f.password, f); }
  async add(input, props, checkDomain) {
    const v = this.validate(input, checkDomain), hash = await hashPassword(input.password);
    if (this.byEmail(v.email)) throw new HttpError(409, 'Für diese Adresse gibt es bereits ein Konto.', { email: 'Schon registriert.' });
    const u = { id: randomUUID(), ...v, hash, pwv: 1, role: 'user', status: 'active', created: Date.now(), ...props };
    this.users.push(u); return u;
  }
  async setup(input) {
    const v = this.validate(input), hash = await hashPassword(input.password);
    if (this.users.length) throw new HttpError(409, 'Framewell ist bereits eingerichtet.'); // nach dem await prüfen: kein Wettlauf
    const u = { id: randomUUID(), ...v, hash, pwv: 1, role: 'admin', status: 'active', verified: true, created: Date.now() };
    this.users.push(u); this.store.log(u, 'Framewell eingerichtet', u); await this.store.save(); return u;
  }

  token(userId, kind) {
    const raw = randomBytes(32).toString('base64url'), t = this.store.data.tokens;
    for (const [k, v] of Object.entries(t)) if (v.until < Date.now() || (v.user === userId && v.kind === kind)) delete t[k];
    t[sha(raw)] = { user: userId, kind, until: Date.now() + TTL[kind] }; return raw;
  }
  consume(raw, kind) {
    const t = this.store.data.tokens, k = sha(str(raw)), v = Object.hasOwn(t, k) ? t[k] : null;
    if (!v || v.kind !== kind || v.until < Date.now()) throw new HttpError(400, 'Der Link ist ungültig oder abgelaufen.');
    delete t[k]; return this.byId(v.user);
  }
  link(kind, raw) { return `${this.baseUrl}/#/${kind}/${raw}`; }

  limitMail(scope, email, ip) { const k = [[`${scope}:m:${normEmail(email)}`, 3], [`${scope}:i:${ip}`, 20]]; if (this.throttle.locked(k)) return false; this.throttle.hit(k); return true; }
  sendVerification(u) { return this.mail(u.email, 'Framewell: Bitte bestätige deine E-Mail-Adresse', `Hallo ${u.name},\n\nbitte bestätige deine Adresse über diesen Link (48 Stunden gültig):\n${this.link('verify', this.token(u.id, 'verify'))}\n\nDanach schaltet die Administration dein Konto frei.\nWenn du dich nicht registriert hast, ignoriere diese Mail.\n`); }
  async notifyAdmins(u) {
    for (const a of this.users.filter((x) => x.role === 'admin' && x.status === 'active')) await this.mail(a.email, 'Framewell: Neue Registrierung wartet auf Freischaltung', `Hallo ${a.name},\n\n${u.name} (${u.email}) möchte Framewell nutzen.\nFreischalten oder ablehnen: ${this.baseUrl}/#/admin\n`);
  }
  async register(input, ip) {
    if (!this.store.setting('registration_enabled')) throw new HttpError(403, 'Die Registrierung ist derzeit geschlossen.');
    this.validate(input, true);
    if (this.store.setting('privacy_text') && !input.privacy) throw new HttpError(422, 'Bitte stimme der Datenschutzerklärung zu.');
    if (!this.limitMail('register', input.email, ip)) throw new HttpError(429, 'Zu viele Registrierungen. Bitte versuche es in 15 Minuten erneut.');
    const mailOn = this.store.mail.transport !== 'off', old = this.byEmail(input.email);
    // Offene Registrierung: nur den Link neu senden, nie Name oder Passwort überschreiben.
    const u = old?.status === 'pending_email' && mailOn ? old : await this.add(input, { status: mailOn ? 'pending_email' : 'pending' }, true);
    if (u !== old) this.store.log(u, 'Registriert', u);
    const sent = mailOn ? await this.sendVerification(u) : false;
    await this.store.save();
    if (!mailOn) return 'Danke! Die Administration muss dein Konto noch freischalten. Danach kannst du dich anmelden.';
    return sent === true ? 'Danke! Wir haben dir eine Mail geschickt. Bitte bestätige darin deine Adresse.' : 'Deine Registrierung ist gespeichert, aber die Bestätigungsmail konnte nicht verschickt werden. Bitte wende dich an die Administration.';
  }
  async verify(raw) {
    const u = this.consume(raw, 'verify'); u.verified = true;
    if (u.status === 'pending_email') { u.status = 'pending'; this.store.log(u, 'E-Mail bestätigt', u); this.notifyAdmins(u); }
    await this.store.save();
    return u.status === 'active' ? 'Deine Adresse ist bestätigt. Du kannst dich anmelden.' : 'Deine Adresse ist bestätigt. Sobald die Administration dein Konto freigeschaltet hat, kannst du dich anmelden.';
  }
  async login(email, password, ip) {
    const e = normEmail(email), keys = [[`l:${e}|${ip}`, 5], [`l:${ip}`, 50]];
    if (this.throttle.locked(keys)) throw new HttpError(429, 'Zu viele Fehlversuche. Bitte versuche es in 15 Minuten erneut.');
    this.throttle.hit(keys); // vor der Prüfung zählen, damit parallele Versuche nicht durchrutschen
    const u = this.byEmail(e), ok = await verifyPassword(str(password), u?.hash || DUMMY);
    if (!u || !ok) throw new HttpError(401, 'E-Mail oder Passwort ist falsch.');
    this.throttle.clear(keys[0][0]);
    const msg = { pending_email: 'Bitte bestätige zuerst deine E-Mail-Adresse über den Link in der Mail.', pending: 'Dein Konto wartet noch auf die Freischaltung durch die Administration.', rejected: 'Deine Registrierung wurde abgelehnt.', disabled: 'Dein Konto ist gesperrt. Wende dich an die Administration.' }[u.status];
    if (msg) throw new HttpError(403, msg);
    u.lastLogin = Date.now(); return u;
  }
  async forgot(email, ip) {
    if (!this.limitMail('reset', email, ip)) return;
    const u = this.byEmail(email);
    if (!u || u.status !== 'active' || this.store.mail.transport === 'off') return;
    const link = this.link('reset', this.token(u.id, 'reset')); await this.store.save();
    this.mail(u.email, 'Framewell: Neues Passwort festlegen', `Hallo ${u.name},\n\nüber diesen Link legst du ein neues Passwort fest (1 Stunde gültig):\n${link}\n\nWenn du das nicht angefordert hast, ignoriere diese Mail.\n`);
  }
  async reset(raw, password) {
    this.checkPassword(password); const hash = await hashPassword(password), u = this.consume(raw, 'reset');
    u.hash = hash; u.pwv++; this.store.log(u, 'Passwort zurückgesetzt', u); await this.store.save();
  }
  async changePassword(u, old, next) {
    this.checkPassword(next);
    if (!await this.confirm(u, old)) throw new HttpError(403, 'Das bisherige Passwort ist falsch.');
    u.hash = await hashPassword(next); u.pwv++; this.store.log(u, 'Passwort geändert', u); await this.store.save();
  }
  async confirm(u, pw) {
    const k = [[`c:${u.id}`, 5]]; if (this.throttle.locked(k)) throw new HttpError(429, 'Zu viele Fehlversuche. Bitte warte 15 Minuten.');
    this.throttle.hit(k); const ok = await verifyPassword(str(pw), u.hash); if (ok) this.throttle.clear(k[0][0]); return ok;
  }

  // ---- Sitzungen: im Cookie steht ein Zufallswert, gespeichert wird nur sein Hash
  async startSession(u, remember) {
    const raw = randomBytes(32).toString('base64url'), s = this.store.data.sessions;
    for (const [k, v] of Object.entries(s)) if (v.until < Date.now()) delete s[k];
    s[sha(raw)] = { user: u.id, pwv: u.pwv, remember: !!remember, until: Date.now() + (remember ? REMEMBER : IDLE) };
    await this.store.save(); return { raw, maxAge: remember ? REMEMBER / 1000 : null };
  }
  session(raw) {
    if (!raw) return null;
    const all = this.store.data.sessions, k = sha(raw), s = Object.hasOwn(all, k) ? all[k] : null; if (!s) return null;
    const u = this.users.find((x) => x.id === s.user);
    if (s.until < Date.now() || !u || u.status !== 'active' || u.pwv !== s.pwv) { delete all[k]; return null; }
    const next = Date.now() + (s.remember ? REMEMBER : IDLE);
    if (next - s.until > 5 * 60e3) { s.until = next; this.store.save().catch((e) => console.error(e)); }
    return u;
  }
  async endSession(raw) { if (raw) { delete this.store.data.sessions[sha(raw)]; await this.store.save(); } }

  // ---- Administration
  guardLastAdmin(u) { if (u.role === 'admin' && u.status === 'active' && this.users.filter((x) => x.role === 'admin' && x.status === 'active').length <= 1) throw new HttpError(409, 'Das ist der letzte aktive Admin. Lege zuerst einen weiteren Admin an.'); }
  async action(admin, id, what, body) {
    const u = this.byId(id), need = (ok, msg) => { if (!ok) throw new HttpError(409, msg); };
    const note = (sent) => (sent === true ? ' Eine Mail ist unterwegs.' : sent ? ' Die Mail konnte nicht verschickt werden.' : '');
    const reason = str(body.reason, 500).trim(); let msg, extra = {};
    if (what === 'approve') {
      need(['pending_email', 'pending', 'rejected'].includes(u.status), 'Dieses Konto wartet nicht auf Freischaltung.');
      u.status = 'active'; this.store.log(admin, 'Konto freigeschaltet', u); await this.store.save();
      msg = `${u.name} ist freigeschaltet.${note(await this.mail(u.email, 'Framewell: Dein Konto ist freigeschaltet', `Hallo ${u.name},\n\ndein Konto ist freigeschaltet. Hier kannst du dich anmelden:\n${this.baseUrl}/\n`))}`;
    } else if (what === 'reject') {
      need(['pending_email', 'pending'].includes(u.status), 'Nur offene Anfragen können abgelehnt werden.');
      u.status = 'rejected'; this.store.log(admin, 'Registrierung abgelehnt', u, reason); await this.store.save();
      msg = `Anfrage abgelehnt.${note(await this.mail(u.email, 'Framewell: Deine Registrierung', `Hallo ${u.name},\n\ndeine Registrierung wurde leider abgelehnt.${reason ? `\nBegründung: ${reason}` : ''}\n`))}`;
    } else if (what === 'disable') {
      need(u.id !== admin.id, 'Du kannst dein eigenes Konto nicht sperren.'); need(u.status === 'active', 'Dieses Konto ist nicht aktiv.'); this.guardLastAdmin(u);
      u.status = 'disabled'; this.store.log(admin, 'Konto gesperrt', u, reason); msg = 'Konto gesperrt.';
    } else if (what === 'enable') { need(u.status === 'disabled', 'Dieses Konto ist nicht gesperrt.'); u.status = 'active'; this.store.log(admin, 'Konto entsperrt', u); msg = 'Konto entsperrt.';
    } else if (what === 'role') {
      if (!['admin', 'user'].includes(body.role)) throw new HttpError(422, 'Unbekannte Rolle.');
      if (body.role === 'user') this.guardLastAdmin(u); u.role = body.role; this.store.log(admin, 'Rolle geändert', u, body.role === 'admin' ? 'Admin' : 'Nutzer'); msg = 'Rolle geändert.';
    } else if (what === 'resetlink') { need(u.status === 'active', 'Dieses Konto ist nicht aktiv.'); extra.link = this.link('reset', this.token(u.id, 'reset')); this.store.log(admin, 'Passwort-Link erstellt', u); msg = 'Link erstellt.';
    } else throw new HttpError(404, 'Nicht gefunden');
    await this.store.save(); return { message: msg, ...extra };
  }
  async create(admin, body) { const u = await this.add(body, { role: body.role === 'admin' ? 'admin' : 'user', verified: false }); this.store.log(admin, 'Konto angelegt', u); await this.store.save(); }
  async remove(actor, id) {
    const u = this.byId(id); this.guardLastAdmin(u);
    const d = this.store.data, anon = `(gelöscht) @${u.email.split('@')[1]}`;
    d.users = d.users.filter((x) => x.id !== id);
    for (const t of [d.sessions, d.tokens]) for (const [k, v] of Object.entries(t)) if (v.user === id) delete t[k];
    for (const a of d.audit) { if (a.target === id) a.targetName = anon; if (a.by === id) a.byName = '(gelöscht)'; }
    this.store.log(actor.id === id ? null : actor, 'Konto gelöscht', { id, email: anon });
    await this.store.save(); await this.onDelete(id);
  }
}
