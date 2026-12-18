// Anmeldung, Registrierung, eigenes Konto und Administration
import { app, ask, call, dialog, guard, h, send, toast, whenExpired } from './ui.js';

export let me = null;
let info = {}, showHome = () => {};
const take = (s) => { info = s; me = s.user; return s; };
const go = (hash) => { if (location.hash === hash) route(); else location.hash = hash; };
const date = (t) => (t ? new Date(t).toLocaleString('de-DE', { dateStyle: 'medium', timeStyle: 'short' }) : 'nie');
const input = (label, props, hint) => h('label', { class: 'fld' }, h('span', {}, label), h('input', props), hint && h('small', {}, hint));
const PW = { type: 'password', name: 'password', autocomplete: 'new-password', minLength: 12, required: true };
const values = (form) => Object.fromEntries([...form.elements].filter((e) => e.name).map((e) => [e.name, e.type === 'checkbox' ? e.checked : e.value]));
function form(kids, button, run) {
  const err = h('p', { class: 'err', role: 'alert' }), b = h('button', { class: 'primary', type: 'submit' }, button);
  const f = h('form', { class: 'form', onsubmit: async (e) => { e.preventDefault(); err.textContent = ''; b.disabled = true; try { await run(values(f), f); } catch (x) { err.textContent = x.message; } finally { b.disabled = false; } } }, kids, err, b);
  return f;
}
const link = (hash, text) => h('a', { href: hash }, text);
function legal() { return h('p', { class: 'legal' }, info.privacy && link('#/datenschutz', 'Datenschutz'), info.imprint && link('#/impressum', 'Impressum')); }
function authPage(title, ...kids) { app.replaceChildren(h('main', { class: 'auth' }, h('div', { class: 'brand' }, 'Framewell'), h('section', { class: 'box' }, h('h1', {}, title), ...kids), legal())); app.querySelector('input')?.focus(); }
const message = (title, text) => authPage(title, h('p', {}, text), link('#/', 'Zur Anmeldung'));

const PAGES = {
  login() {
    authPage('Anmelden', form([input('E-Mail', { type: 'email', name: 'email', autocomplete: 'username', required: true }), input('Passwort', { ...PW, autocomplete: 'current-password', minLength: 0 }), h('label', { class: 'c' }, h('input', { type: 'checkbox', name: 'remember' }), 'Angemeldet bleiben')], 'Anmelden', async (v) => { take(await send('/api/auth/login', v)); go('#/'); }),
      h('p', { class: 'links' }, info.registration && link('#/register', 'Konto beantragen'), info.mail && link('#/forgot', 'Passwort vergessen')));
  },
  setup() {
    authPage('Framewell einrichten', h('p', {}, 'Lege das erste Admin-Konto an. Vorhandene Projekte werden diesem Konto zugeordnet.'), form([input('Name', { name: 'name', autocomplete: 'name', required: true }), input('E-Mail', { type: 'email', name: 'email', autocomplete: 'username', required: true }), input('Passwort', PW, 'Mindestens 12 Zeichen')], 'Admin-Konto anlegen', async (v) => { take(await send('/api/auth/setup', v)); go('#/'); }));
  },
  register() {
    if (!info.registration) return message('Registrierung geschlossen', 'Bitte wende dich an die Administration.');
    authPage('Konto beantragen', h('p', {}, 'Nach der Registrierung schaltet die Administration dein Konto frei.'), form([input('Name', { name: 'name', autocomplete: 'name', required: true }), input('E-Mail', { type: 'email', name: 'email', autocomplete: 'username', required: true }), input('Passwort', PW, 'Mindestens 12 Zeichen'),
      info.privacy && h('label', { class: 'c' }, h('input', { type: 'checkbox', name: 'privacy', required: true }), h('span', {}, 'Ich stimme der ', h('a', { href: '#/datenschutz', target: '_blank' }, 'Datenschutzerklärung'), ' zu.'))], 'Registrieren', async (v) => message('Fast geschafft', (await send('/api/auth/register', v)).message)), h('p', { class: 'links' }, link('#/', 'Zur Anmeldung')));
  },
  forgot() { authPage('Passwort vergessen', form([input('E-Mail', { type: 'email', name: 'email', autocomplete: 'username', required: true })], 'Link anfordern', async (v) => message('Schau in dein Postfach', (await send('/api/auth/forgot', v)).message)), h('p', { class: 'links' }, link('#/', 'Zur Anmeldung'))); },
  reset(token) { authPage('Neues Passwort', form([input('Neues Passwort', PW, 'Mindestens 12 Zeichen')], 'Passwort speichern', async (v) => { const r = await send('/api/auth/reset', { ...v, token }); history.replaceState(null, '', '#/'); message('Erledigt', r.message); })); },
  // Erst auf Knopfdruck, damit Mail-Scanner den Link nicht verbrauchen
  verify(token) { authPage('E-Mail bestätigen', form([h('p', {}, 'Bestätige mit einem Klick, dass diese Adresse dir gehört.')], 'Adresse bestätigen', async () => { const r = await send('/api/auth/verify', { token }); history.replaceState(null, '', '#/'); message('Danke!', r.message); })); },
};
const textPage = (title, text) => app.replaceChildren(h('main', { class: 'home text' }, h('header', {}, h('h1', {}, title), h('button', { onclick: () => go('#/') }, 'Zurück')), h('div', { class: 'prose' }, text || 'Kein Text hinterlegt.')));

export async function route() {
  if (!info.version || (!me && !info.local)) take(await call('/api/state'));
  if (info.local) return showHome(); // Mac-App: keine Konten
  const [, page = '', arg = ''] = location.hash.split('/');
  if (page === 'datenschutz') return textPage('Datenschutz', info.privacy);
  if (page === 'impressum') return textPage('Impressum', info.imprint);
  if (info.setup) return PAGES.setup();
  if (page === 'verify' || page === 'reset') return PAGES[page](arg);
  if (!me) return (['register', 'forgot'].includes(page) ? PAGES[page] : PAGES.login)();
  if (page === 'account') return accountPage();
  if (page === 'admin' && me.role === 'admin') return adminPage();
  return showHome();
}
export function startAccounts(home, canLeave) {
  showHome = home;
  addEventListener('hashchange', guard(async () => { if (await canLeave()) await route(); }));
  return guard(route)();
}
let renewing = null;
whenExpired(() => {
  if (!me) { go('#/'); return Promise.reject(new Error('Bitte melde dich an.')); }
  renewing ??= new Promise((ok) => {
    const d = dialog('Bitte melde dich neu an', h('p', {}, 'Deine Sitzung ist abgelaufen. Deine Änderungen bleiben erhalten.'), form([input('E-Mail', { type: 'email', name: 'email', value: me.email, readOnly: true }), input('Passwort', { ...PW, autocomplete: 'current-password', minLength: 0 })], 'Anmelden', async (v) => { take(await send('/api/auth/login', v)); renewing = null; d.close(); ok(); }));
    d.addEventListener('cancel', (e) => e.preventDefault());
  });
  return renewing;
});

export const isLocal = () => info.local === true;
export function userBar() {
  if (info.local) return null;
  return h('nav', { class: 'row' }, me.role === 'admin' && h('button', { onclick: () => go('#/admin') }, 'Administration', info.pending > 0 && h('span', { class: 'badge', title: 'Offene Anfragen' }, String(info.pending))),
    h('button', { onclick: () => go('#/account') }, me.name), h('button', { onclick: guard(logout) }, 'Abmelden'));
}
async function logout() { await send('/api/auth/logout'); me = null; info = {}; go('#/'); }
export async function refreshState() { take(await call('/api/state')); }

function accountPage() {
  app.replaceChildren(h('main', { class: 'home narrow' }, h('header', {}, h('h1', {}, 'Mein Konto'), h('button', { onclick: () => go('#/') }, 'Zu den Projekten')),
    h('section', { class: 'box' }, h('h2', {}, me.name), h('p', {}, me.email)),
    h('section', { class: 'box' }, h('h2', {}, 'Passwort ändern'), form([h('input', { type: 'email', value: me.email, autocomplete: 'username', hidden: true }), input('Bisheriges Passwort', { type: 'password', name: 'old', autocomplete: 'current-password', required: true }), input('Neues Passwort', PW, 'Mindestens 12 Zeichen')], 'Passwort ändern', async (v, f) => { const r = await send('/api/account/password', v); f.reset(); toast(r.message); })),
    h('section', { class: 'box' }, h('h2', {}, 'Konto löschen'), h('p', {}, 'Löscht dein Konto mit allen Projekten und Bildern endgültig.'), form([input('Passwort zur Bestätigung', { type: 'password', name: 'password', autocomplete: 'current-password', required: true })], 'Konto endgültig löschen', async (v) => { const r = await send('/api/account/delete', v); me = null; info = {}; toast(r.message); go('#/'); }))));
}

// ---------- Administration ----------
const STATUS = { pending_email: 'E-Mail nicht bestätigt', pending: 'Wartet auf Freischaltung', active: 'Aktiv', rejected: 'Abgelehnt', disabled: 'Gesperrt' };
const open = (u) => u.status === 'pending' || u.status === 'pending_email';
const TABS = { pending: 'Offene Anfragen', users: 'Alle Konten', settings: 'Einstellungen', mail: 'E-Mail', audit: 'Protokoll', update: 'Updates' };
async function adminPage(tab = 'pending') {
  await refreshState();
  const panel = h('div', { class: 'panel' }, 'Lädt …');
  app.replaceChildren(h('main', { class: 'home' }, h('header', {}, h('h1', {}, 'Administration'), h('button', { onclick: () => go('#/') }, 'Zu den Projekten')),
    h('div', { class: 'tabs' }, Object.entries(TABS).map(([k, n]) => h('button', { class: k === tab ? 'on' : '', 'aria-current': k === tab ? 'page' : 'false', onclick: guard(() => adminPage(k)) }, n, k === 'pending' && info.pending > 0 && h('span', { class: 'badge' }, String(info.pending))))), panel));
  panel.replaceChildren(...[await PANELS[tab](() => adminPage(tab))].flat().filter(Boolean));
}
function userRow(u, reload) {
  const act = (what, body) => guard(async () => { const r = await send(`/api/admin/users/${u.id}/${what}`, body); toast(r.message); await reload(); });
  const self = u.id === me.id;
  return h('article', { class: 'user' }, h('div', {}, h('strong', {}, u.name, u.role === 'admin' && h('span', { class: 'tag' }, 'Admin')), h('div', { class: 'hint' }, `${u.email} · ${STATUS[u.status]} · registriert ${date(u.created)} · zuletzt angemeldet ${date(u.lastLogin)}`)),
    h('div', { class: 'row' }, (open(u) || u.status === 'rejected') && h('button', { class: 'primary', onclick: act('approve') }, 'Freischalten'),
      open(u) && h('button', { onclick: () => ask(`${u.name} ablehnen?`, 'Die Begründung ist freiwillig und steht in der Mail.', 'Ablehnen', async (reason) => { toast((await send(`/api/admin/users/${u.id}/reject`, { reason })).message); await reload(); }, h('input', { class: 'wide', placeholder: 'Begründung', 'aria-label': 'Begründung' })) }, 'Ablehnen'),
      u.status === 'active' && [h('button', { onclick: act('role', { role: u.role === 'admin' ? 'user' : 'admin' }) }, u.role === 'admin' ? 'Adminrechte entziehen' : 'Zum Admin machen'),
        h('button', { onclick: guard(async () => { const r = await send(`/api/admin/users/${u.id}/resetlink`); const d = dialog('Link für ein neues Passwort', h('p', {}, `Gib diesen Link nur an ${u.name} weiter. Er gilt eine Stunde.`), h('input', { class: 'wide', readOnly: true, value: r.link, 'aria-label': 'Link', onfocus: (e) => e.target.select() }), h('div', { class: 'right-row' }, h('button', { onclick: () => d.close() }, 'Schließen'))); }) }, 'Passwort-Link'),
        !self && h('button', { onclick: act('disable') }, 'Sperren')],
      u.status === 'disabled' && h('button', { onclick: act('enable') }, 'Entsperren'),
      !self && h('button', { class: 'danger', onclick: () => ask(`${u.name} löschen?`, 'Das Konto wird mit allen Projekten und Bildern endgültig gelöscht.', 'Endgültig löschen', async () => { toast((await call(`/api/admin/users/${u.id}`, { method: 'DELETE' })).message); await reload(); }) }, 'Löschen')));
}
const area = (label, name, value, hint) => h('label', { class: 'fld' }, h('span', {}, label), h('textarea', { name, value }), hint && h('small', {}, hint));
const choice = (label, name, value, items) => h('label', { class: 'fld' }, h('span', {}, label), h('select', { name }, items.map(([v, n]) => h('option', { value: v, selected: v === value }, n))));
const PANELS = {
  async pending(reload) { const list = (await call('/api/admin/users')).filter(open); return list.length ? list.map((u) => userRow(u, reload)) : h('p', { class: 'hint' }, 'Keine offenen Anfragen.'); },
  async users(reload) {
    const all = await call('/api/admin/users'), list = h('div', {}), show = (q) => list.replaceChildren(...all.filter((u) => `${u.name} ${u.email}`.toLowerCase().includes(q.toLowerCase())).map((u) => userRow(u, reload))); show('');
    return [h('div', { class: 'row gap' }, h('input', { type: 'search', placeholder: 'Name oder E-Mail suchen', 'aria-label': 'Konten durchsuchen', oninput: (e) => show(e.target.value) }), h('button', { onclick: () => {
      const d = dialog('Konto anlegen', form([input('Name', { name: 'name', required: true }), input('E-Mail', { type: 'email', name: 'email', required: true }), input('Passwort', PW, 'Mindestens 12 Zeichen'), choice('Rolle', 'role', 'user', [['user', 'Nutzer'], ['admin', 'Admin']])], 'Anlegen', async (v) => { toast((await send('/api/admin/users', v)).message); d.close(); await reload(); }), h('button', { onclick: () => d.close() }, 'Abbrechen'));
    } }, 'Konto anlegen')), list];
  },
  async settings() {
    const s = await call('/api/admin/settings');
    return form([h('label', { class: 'c' }, h('input', { type: 'checkbox', name: 'registration_enabled', checked: s.registration_enabled }), 'Selbstregistrierung erlauben'), input('Erlaubte Mail-Domains', { name: 'allowed_email_domains', value: s.allowed_email_domains }, 'Mehrere mit Komma trennen. Leer bedeutet alle.'),
      area('Datenschutzerklärung', 'privacy_text', s.privacy_text, 'Ist ein Text hinterlegt, müssen neue Nutzer zustimmen.'), area('Impressum', 'imprint_text', s.imprint_text)], 'Speichern', async (v) => { toast((await send('/api/admin/settings', v, 'PUT')).message); await refreshState(); });
  },
  async mail() {
    const m = await call('/api/admin/mail');
    const f = form([h('p', { class: 'hint' }, 'Ohne Mailversand entfällt die Bestätigung der Adresse. Neue Konten warten dann direkt auf deine Freischaltung.'),
      choice('Versand', 'transport', m.transport, [['off', 'Aus'], ['smtp', 'Über einen Mailserver (SMTP)'], ['log', 'Nur in data/mail.log schreiben (Test)']]), input('Mailserver', { name: 'host', value: m.host, placeholder: 'smtp.example.org' }), input('Port', { name: 'port', type: 'number', value: m.port }),
      choice('Verschlüsselung', 'security', m.security, [['starttls', 'STARTTLS (meist Port 587)'], ['tls', 'TLS (meist Port 465)'], ['none', 'Keine (nur ohne Passwort)']]), input('Benutzername', { name: 'user', value: m.user, autocomplete: 'off' }), input('Passwort', { name: 'pass', type: 'password', autocomplete: 'new-password', placeholder: m.hasPass ? 'gespeichert, leer lassen zum Behalten' : '' }),
      input('Absenderadresse', { name: 'from', type: 'email', value: m.from }), input('Absendername', { name: 'fromName', value: m.fromName })], 'Speichern', async (v) => { toast((await send('/api/admin/mail', v, 'PUT')).message); await refreshState(); });
    return [f, h('button', { class: 'gap', onclick: guard(async () => toast((await send('/api/admin/mail/test', values(f))).message)) }, 'Testmail an mich senden')];
  },
  async audit() { return h('table', {}, h('tbody', {}, (await call('/api/admin/audit')).map((a) => h('tr', {}, h('td', {}, date(a.at)), h('td', {}, a.byName), h('td', {}, a.action), h('td', {}, [a.targetName, a.detail].filter(Boolean).join(' · ')))))); },
  async update() {
    const s = await call('/api/admin/update'), out = h('div', { class: 'gap' });
    const done = async (r) => {
      toast(r.message); out.replaceChildren(h('p', {}, 'Framewell startet neu …'));
      for (let i = 0; i < 60; i++) {
        await new Promise((ok) => setTimeout(ok, 1000));
        const st = await fetch('/api/state').then((x) => x.json()).catch(() => null);
        if (st?.version === r.version) return location.reload();
        if (st?.version && i > 35) { out.replaceChildren(h('p', { class: 'err' }, `Version ${r.version} ist nicht gestartet. Es läuft weiter Version ${st.version}.`)); return; }
      }
      out.replaceChildren(h('p', { class: 'err' }, 'Framewell antwortet noch nicht. Bitte lade die Seite gleich neu.'));
    };
    const busy = (fn) => guard(async (e) => { const b = e.currentTarget; b.disabled = true; try { await fn(e); } finally { b.disabled = false; } });
    const file = h('input', { type: 'file', accept: '.zip', 'aria-label': 'Update-Paket' });
    return [h('p', {}, 'Installierte Version: ', h('strong', {}, s.version)), s.blocked && h('p', { class: 'err' }, s.blocked),
      h('button', { class: 'primary', onclick: busy(async () => {
        const l = await call('/api/admin/update/check');
        out.replaceChildren(h('p', {}, l.newer ? `Version ${l.version} ist verfügbar (${date(l.published)}).` : `Du hast die neueste Version (${s.version}).`), l.newer && l.notes ? h('div', { class: 'prose box' }, l.notes) : '', l.newer ? h('button', { class: 'primary', disabled: !!s.blocked, onclick: busy(async () => done(await send('/api/admin/update/install'))) }, `Version ${l.version} installieren`) : '');
      }) }, 'Nach Updates suchen'), out,
      h('h3', {}, 'Paket von Hand installieren'), h('div', { class: 'row' }, file, h('button', { disabled: !!s.blocked, onclick: busy(async () => { if (!file.files[0]) throw new Error('Wähle zuerst das ZIP-Paket.'); await done(await call('/api/admin/update/upload', { method: 'POST', body: file.files[0] })); }) }, 'Installieren')),
      s.installed.some((v) => v.broken) && h('p', { class: 'err' }, `Nicht startfähig und übersprungen: ${s.installed.filter((v) => v.broken).map((v) => v.version).join(', ')}`),
      h('h3', {}, 'Quelle'), form([input('GitHub-Repository', { name: 'update_repo', value: s.repo, required: true }, 'Form: konto/projekt. Nur Repositories eintragen, denen du vertraust.')], 'Speichern', async (v) => toast((await send('/api/admin/settings', v, 'PUT')).message))];
  },
};
