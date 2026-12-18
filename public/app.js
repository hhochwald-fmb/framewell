import * as M from './model.js';
import { drawScreen, loadFonts, loadImage, onImageLoad, preload } from './render.js';
import { encodePng, makeZip } from './export.js';
import { app, call, dialog, guard, h, toast } from './ui.js';
import { isLocal, startAccounts, userBar } from './account.js';

const S = { p: null, sel: null, scr: 0, out: null, loc: null, zoom: 1, undo: [], redo: [] };

async function upload(file) {
  const known = /\.(png|jpe?g|webp|ttf|otf|woff2?)$/i.test(file.name);
  const name = known ? file.name : `bild.${(file.type.split('/')[1] || '').replace('jpeg', 'jpg')}`;
  return (await call(`/api/assets?name=${encodeURIComponent(name.replace(/^.*(?=\.)/, 'datei'))}`, { method: 'POST', body: await file.arrayBuffer() })).id;
}
function pick(accept, multiple = false) {
  return new Promise((ok) => {
    const done = (files) => { i.remove(); ok(files); };
    const i = h('input', { type: 'file', accept, multiple, hidden: true, onchange: () => done([...i.files]), oncancel: () => done([]) });
    // Muss in der Seite hängen: Sonst räumt WebKit das Feld weg, während der Dateidialog offen ist, und die Auswahl geht verloren.
    document.body.append(i);
    i.click();
  });
}
const IMG = 'image/png,image/jpeg,image/webp';

// ---------- Speichern und Rückgängig ----------
let saveTimer = null, saving = Promise.resolve(), dirty = false;
function setState(t) { const e = document.getElementById('state'); if (e) e.textContent = t; }
function save() {
  dirty = true; setState('Speichert …');
  clearTimeout(saveTimer); saveTimer = setTimeout(flush, 500);
}
function flush() {
  clearTimeout(saveTimer);
  if (!dirty || !S.p) return saving;
  dirty = false;
  const id = S.p.id, body = JSON.stringify(S.p);
  saving = saving.then(() => call(`/api/projects/${id}`, { method: 'PUT', body })).then(() => { if (!dirty) setState('Gespeichert'); return true; })
    .catch((e) => { dirty = true; setState('Nicht gespeichert'); toast(`Speichern fehlgeschlagen: ${e.message}`); return false; });
  return saving;
}
addEventListener('beforeunload', (e) => { if (dirty) { flush(); e.preventDefault(); } });
let lastKey = null, lastTime = 0;
// Ändert das Projekt. Gleicher key kurz hintereinander zählt als ein Schritt.
function change(fn, { key = null, ui = true } = {}) {
  const now = Date.now();
  if (!key || key !== lastKey || now - lastTime > 900) { S.undo.push(JSON.stringify(S.p)); if (S.undo.length > 80) S.undo.shift(); S.redo = []; }
  lastKey = key; lastTime = now;
  fn(S.p); save();
  if (ui) renderEditor(); else paint();
}
function step(from, to) {
  if (!from.length) return;
  to.push(JSON.stringify(S.p)); S.p = JSON.parse(from.pop()); lastKey = null;
  if (!S.p.locales.includes(S.loc)) S.loc = S.p.locales[0];
  if (!S.p.outputs.includes(S.out)) S.out = S.p.outputs[0];
  save(); renderEditor();
}
const layer = () => S.p?.screens[S.scr]?.layers.find((l) => l.id === S.sel) || null;
const size = () => M.outputSize(M.outputById(S.out), S.p.orientation);
const family = () => M.outputById(S.out).family;

// ---------- Projektübersicht ----------
async function home() {
  S.p = null;
  const list = await call('/api/projects');
  const cards = list.map((p) => {
    const out = M.outputById(p.outputs[0]), [W, H] = M.outputSize(out, p.orientation), scale = 340 / H;
    const cvs = p.screens.slice(0, 4).map(() => h('canvas', { width: Math.round(W * scale), height: 340 }));
    const draw = () => cvs.forEach((c, i) => drawScreen(c.getContext('2d'), p, i, W, H, { locale: p.locales[0], family: out.family, scale }));
    loadFonts(p).catch(() => {}); draw(); preload(p).then(draw, draw);
    return h('article', { class: `card${W > H ? ' land' : ''}` },
      h('button', { class: 'thumbs', 'aria-label': `${p.name} öffnen`, onclick: () => open(p) }, cvs.length ? cvs : 'Noch keine Bilder'),
      h('div', { class: 'info' }, h('h2', {}, p.name), h('p', {}, `${p.screens.length} Bilder · ${p.outputs.length} Größen · ${p.locales.join(', ')}`),
        h('div', { class: 'row' }, h('button', { onclick: () => open(p) }, 'Öffnen'),
          h('button', { onclick: guard(async () => { const c = { ...structuredClone(p), id: M.uid(), name: `${p.name} Kopie` }; await call(`/api/projects/${c.id}`, { method: 'PUT', body: JSON.stringify(c) }); await home(); }) }, 'Duplizieren'),
          h('button', { class: 'danger', onclick: () => confirmDelete(p) }, 'Löschen'))));
  });
  app.replaceChildren(h('main', { class: 'home' },
    h('header', {}, h('h1', {}, 'Framewell'), h('button', { class: 'primary', onclick: newDialog }, 'Neues Projekt'), userBar()),
    cards.length ? h('div', { class: 'cards' }, cards) : h('div', { class: 'empty' }, h('h2', {}, 'Noch keine Projekte'), h('p', {}, 'Lege ein Projekt an und ziehe deine Screenshots hinein.'))));
}
function confirmDelete(p) {
  const d = dialog(`„${p.name}“ löschen?`, h('p', {}, 'Das Projekt wird endgültig gelöscht.'),
    h('div', { class: 'right-row' }, h('button', { onclick: () => d.close() }, 'Abbrechen'),
      h('button', { class: 'danger', onclick: guard(async () => { await call(`/api/projects/${p.id}`, { method: 'DELETE' }); d.close(); await home(); }) }, 'Endgültig löschen')));
}
const checks = (items, on) => items.map(([id, text]) => h('label', { class: 'c' }, h('input', { type: 'checkbox', value: id, checked: on.includes(id) }), text));
const checked = (root) => [...root.querySelectorAll('input:checked')].map((i) => i.value);
const outItems = (ids = M.OUTPUTS.map((o) => o.id)) => ids.map(M.outputById).map((o) => [o.id, `${o.name}, ${o.w} × ${o.h}${o.note ? ` (${o.note})` : ''}`]);
function newDialog() {
  const name = h('input', { class: 'wide', placeholder: 'Name der App', 'aria-label': 'Name der App' });
  const ori = h('select', { 'aria-label': 'Format' }, h('option', { value: 'portrait' }, 'Hochformat'), h('option', { value: 'landscape' }, 'Querformat'));
  const loc = h('select', { 'aria-label': 'Sprache' }, Object.entries(M.LOCALES).map(([k, v]) => h('option', { value: k }, v)));
  const outs = h('fieldset', {}, h('legend', {}, 'Größen für den App Store'), checks(outItems(), ['iphone-medium']));
  const d = dialog('Neues Projekt', h('fieldset', {}, name), h('fieldset', { class: 'row' }, ori, loc), outs,
    h('div', { class: 'right-row' }, h('button', { onclick: () => d.close() }, 'Abbrechen'),
      h('button', { class: 'primary', onclick: () => {
        const o = checked(outs); if (!o.length) { toast('Wähle mindestens eine Größe.'); return; }
        const p = M.makeProject(name.value.trim() || 'Ohne Namen', ori.value, o, loc.value); d.close(); open(p); save();
      } }, 'Anlegen')));
}
function open(p) {
  Object.assign(S, { p, sel: null, scr: 0, out: p.outputs[0], loc: p.locales[0], zoom: 1, undo: [], redo: [] });
  loadFonts(p).catch(() => toast('Eine Schrift konnte nicht geladen werden.'));
  renderEditor();
}

// ---------- Editor ----------
let views = [], frame = 0;
function paint() {
  cancelAnimationFrame(frame);
  frame = requestAnimationFrame(() => {
    if (!S.p) return;
    const [W, H] = size();
    views.forEach((v, i) => drawScreen(v.canvas.getContext('2d'), S.p, i, W, H, { locale: S.loc, family: family(), scale: v.canvas.width / W }));
    placeSelection();
  });
}
onImageLoad(paint);
function placeSelection() {
  document.querySelectorAll('.sel').forEach((e) => e.remove());
  const l = layer(), v = views[S.scr]; if (!l || !v) return;
  const w = v.canvas.clientWidth, ht = v.canvas.clientHeight;
  const handle = (c) => h('i', { class: c, onpointerdown: (e) => startDrag(e, c) });
  v.el.append(h('div', { class: 'sel', style: { left: `${l.x * w}px`, top: `${l.y * ht}px`, width: `${l.w * w}px`, height: `${l.h * ht}px`, transform: `rotate(${l.rot || 0}deg)` } }, ['nw', 'ne', 'sw', 'se', 'rot'].map(handle)));
}
function hit(i, px, py, w, ht) {
  return S.p.screens[i].layers.findLast((l) => {
    const a = (-(l.rot || 0) * Math.PI) / 180, dx = px - (l.x + l.w / 2) * w, dy = py - (l.y + l.h / 2) * ht;
    return Math.abs(dx * Math.cos(a) - dy * Math.sin(a)) <= (l.w * w) / 2 && Math.abs(dx * Math.sin(a) + dy * Math.cos(a)) <= (l.h * ht) / 2;
  });
}
function startDrag(e, mode) {
  e.preventDefault(); e.stopPropagation();
  const l = layer(), v = views[S.scr], box = v.canvas.getBoundingClientRect(), o = { ...l }, w = box.width, ht = box.height;
  const x0 = e.clientX, y0 = e.clientY, cx = box.left + (o.x + o.w / 2) * w, cy = box.top + (o.y + o.h / 2) * ht, key = `drag${Date.now()}`;
  let moved = false;
  const move = (ev) => {
    const dx = ev.clientX - x0, dy = ev.clientY - y0;
    if (!moved && Math.hypot(dx, dy) < 3) return;
    moved = true; lastTime = Date.now(); // ganzer Zug = ein Rückgängig-Schritt
    change(() => {
      const t = layer();
      if (mode === 'move') {
        t.x = o.x + dx / w; t.y = o.y + dy / ht;
        if (Math.abs(t.x + t.w / 2 - 0.5) < 0.012 && !ev.altKey) t.x = 0.5 - t.w / 2; // mittig einrasten
      } else if (mode === 'rot') {
        let a = (Math.atan2(ev.clientY - cy, ev.clientX - cx) * 180) / Math.PI + 90; if (a > 180) a -= 360;
        t.rot = Math.round(Math.abs(a) < 2 ? 0 : a);
      } else {
        const a = ((o.rot || 0) * Math.PI) / 180, sx = mode[1] === 'e' ? 1 : -1, sy = mode[0] === 's' ? 1 : -1;
        let nw = Math.max(0.03, o.w + (sx * (dx * Math.cos(a) + dy * Math.sin(a))) / w), nh = Math.max(0.02, o.h + (sy * (-dx * Math.sin(a) + dy * Math.cos(a))) / ht);
        if (t.type === 'device' || t.type === 'image') { const k = Math.max(nw / o.w, nh / o.h); nw = o.w * k; nh = o.h * k; }
        // gegenüberliegende Ecke bleibt stehen
        const ux = (sx * (nw - o.w) * w) / 2, uy = (sy * (nh - o.h) * ht) / 2;
        t.x = o.x + o.w / 2 + (ux * Math.cos(a) - uy * Math.sin(a)) / w - nw / 2; t.y = o.y + o.h / 2 + (ux * Math.sin(a) + uy * Math.cos(a)) / ht - nh / 2; t.w = nw; t.h = nh;
      }
    }, { key, ui: false });
  };
  const up = () => { removeEventListener('pointermove', move); removeEventListener('pointerup', up); removeEventListener('pointercancel', up); if (moved) { lastKey = null; renderEditor(); } };
  addEventListener('pointermove', move); addEventListener('pointerup', up); addEventListener('pointercancel', up);
}
function renderEditor() {
  if (!S.p) return;
  const p = S.p; S.scr = Math.max(0, Math.min(S.scr, p.screens.length - 1)); if (!layer()) S.sel = null;
  const old = document.querySelector('.stage'), scroll = old ? [old.scrollLeft, old.scrollTop] : [0, 0];
  const rights = document.querySelector('.right')?.scrollTop || 0;
  const [W, H] = size(), room = Math.max(320, innerHeight - 160), ht = Math.round((W > H ? Math.min(room, 420) : room) * S.zoom), w = Math.round((ht * W) / H), dpr = Math.min(2, devicePixelRatio || 1);
  views = p.screens.map((s, i) => {
    const canvas = h('canvas', { width: Math.round(w * dpr), height: Math.round(ht * dpr), style: { width: `${w}px`, height: `${ht}px` } });
    const el = h('div', { class: `screen${i === S.scr ? ' on' : ''}`, style: { width: `${w}px` },
      onpointerdown: (e) => {
        if (e.button || e.target !== canvas) return;
        const b = canvas.getBoundingClientRect(), l = hit(i, e.clientX - b.left, e.clientY - b.top, b.width, b.height);
        document.activeElement?.blur(); S.scr = i; S.sel = l?.id || null; renderEditor();
        if (l) startDrag(e, 'move');
      },
      ondblclick: () => { if (layer()?.type === 'text') document.querySelector('.right textarea')?.focus(); if (layer()?.type === 'device') setShot(); },
      ondragover: (e) => { e.preventDefault(); el.classList.add('drop'); }, ondragleave: () => el.classList.remove('drop'),
      ondrop: guard(async (e) => {
        e.preventDefault(); e.stopPropagation(); el.classList.remove('drop');
        const files = imageFiles(e.dataTransfer.files); if (files.length > 1) return importShots(files); if (!files.length) return;
        const b = canvas.getBoundingClientRect(), l = hit(i, e.clientX - b.left, e.clientY - b.top, b.width, b.height);
        const dev = l?.type === 'device' ? l : s.layers.find((x) => x.type === 'device');
        S.scr = i; if (dev) { S.sel = dev.id; await setShot(files[0]); } else await addImage(files[0]);
      }) },
    h('div', { class: 'cap' }, h('span', {}, `Bild ${i + 1}`),
      h('button', { title: 'Nach links', 'aria-label': `Bild ${i + 1} nach links`, disabled: !i, onclick: () => moveScreen(i, -1) }, '←'),
      h('button', { title: 'Nach rechts', 'aria-label': `Bild ${i + 1} nach rechts`, disabled: i === p.screens.length - 1, onclick: () => moveScreen(i, 1) }, '→'),
      h('button', { title: 'Duplizieren', 'aria-label': `Bild ${i + 1} duplizieren`, disabled: p.screens.length >= M.MAX_SCREENS, onclick: () => change((q) => { const c = structuredClone(q.screens[i]); c.id = M.uid(); c.layers.forEach((l) => { l.id = M.uid(); }); q.screens.splice(i + 1, 0, c); S.scr = i + 1; S.sel = null; }) }, '⧉'),
      h('button', { title: 'Löschen', 'aria-label': `Bild ${i + 1} löschen`, onclick: () => change((q) => { q.screens.splice(i, 1); S.sel = null; }) }, '×')), canvas);
    return { el, canvas };
  });
  const sel = (label, val, items, fn) => h('select', { 'aria-label': label, title: label, onchange: (e) => { fn(e.target.value); renderEditor(); } }, items.map(([v, t]) => h('option', { value: v, selected: v === val }, t)));
  const stage = h('div', { class: 'stage', onpointerdown: (e) => { if (e.target === stage && S.sel) { S.sel = null; renderEditor(); } }, ondragover: (e) => e.preventDefault(), ondrop: guard(async (e) => { e.preventDefault(); await importShots(imageFiles(e.dataTransfer.files)); }) },
    views.length ? views.map((v) => v.el) : h('div', { class: 'start' }, h('h2', {}, 'Vorlage wählen'), h('p', { class: 'hint' }, 'Danach ziehst du deine Screenshots hinein. Sie werden automatisch in die Geräte eingepasst.'), setCards()));
  app.replaceChildren(h('div', { class: 'editor' },
    h('div', { class: 'top' },
      h('button', { onclick: guard(async () => { if (await flush() === false) return; await home(); }) }, '‹ Projekte'),
      h('input', { class: 'name', value: p.name, 'aria-label': 'Projektname', oninput: (e) => change((q) => { q.name = e.target.value; }, { key: 'name', ui: false }) }),
      h('button', { title: 'Rückgängig (⌘Z)', 'aria-label': 'Rückgängig', disabled: !S.undo.length, onclick: () => step(S.undo, S.redo) }, '↶'),
      h('button', { title: 'Wiederholen (⇧⌘Z)', 'aria-label': 'Wiederholen', disabled: !S.redo.length, onclick: () => step(S.redo, S.undo) }, '↷'),
      h('span', { id: 'state' }, dirty ? 'Speichert …' : 'Gespeichert'), h('span', { class: 'sp' }),
      h('button', { 'aria-label': 'Verkleinern', onclick: () => { S.zoom = Math.max(0.4, S.zoom - 0.2); renderEditor(); } }, '−'),
      h('button', { 'aria-label': 'Vergrößern', onclick: () => { S.zoom = Math.min(3, S.zoom + 0.2); renderEditor(); } }, '+'),
      sel('Sprache', S.loc, p.locales.map((l) => [l, M.LOCALES[l] || l]), (v) => { S.loc = v; }),
      sel('Größe', S.out, p.outputs.map((o) => [o, M.outputById(o).name]), (v) => { S.out = v; }),
      h('button', { onclick: settingsDialog }, 'Größen & Sprachen'),
      h('button', { class: 'primary', disabled: !p.screens.length, onclick: exportDialog }, 'Exportieren')),
    leftPanel(), stage, h('aside', { class: 'side right' }, inspector())));
  stage.scrollTo(...scroll); document.querySelector('.right').scrollTop = rights;
  paint();
}
const moveScreen = (i, d) => change((q) => { const [s] = q.screens.splice(i, 1); q.screens.splice(i + d, 0, s); S.scr = i + d; });
function leftPanel() {
  const p = S.p, s = p.screens[S.scr];
  const names = { text: (l) => M.textFor(l, p, S.loc).replace(/\*/g, '').split('\n')[0] || 'Text', device: () => 'Gerät', image: () => 'Bild', shape: () => 'Form' };
  const add = (make) => change((q) => { const l = make(); q.screens[S.scr].layers.push(l); S.sel = l.id; });
  return h('aside', { class: 'side left' },
    p.screens.length > 0 && [h('button', { class: 'primary wide', onclick: chooseShots }, 'Screenshots einsetzen'), h('button', { class: 'wide', onclick: setDialog }, 'Vorlage wechseln')],
    h('h3', {}, 'Seite hinzufügen'), h('div', { class: 'grid' }, M.LAYOUTS.map((l) => h('button', { disabled: p.screens.length >= M.MAX_SCREENS, onclick: () => change((q) => { q.screens.push(M.makeScreen(l.id, q.locales[0])); S.scr = q.screens.length - 1; S.sel = null; }) }, l.name))),
    h('p', { class: 'hint' }, `${p.screens.length} von ${M.MAX_SCREENS} Bildern`),
    s && [h('h3', {}, `Zu Bild ${S.scr + 1} hinzufügen`), h('div', { class: 'grid' },
      h('button', { onclick: () => add(() => M.makeText({ [p.locales[0]]: 'Neuer Text' }, { x: 0.1, y: 0.4, w: 0.8, h: 0.12 }, { size: 45 })) }, 'Text'),
      h('button', { onclick: () => add(() => M.makeDevice({ x: 0.15, y: 0.3, w: 0.7, h: 0.6 })) }, 'Gerät'),
      h('button', { onclick: guard(async () => { const [f] = await pick(IMG); if (f) await addImage(f); }) }, 'Bild'),
      h('button', { onclick: () => add(() => M.makeShape()) }, 'Form')),
    h('h3', {}, 'Ebenen'), [...s.layers].reverse().map((l) => h('button', { class: `item${l.id === S.sel ? ' on' : ''}`, onclick: () => { S.sel = l.id; renderEditor(); } }, names[l.type](l)))]);
}

// ---------- Eigenschaften ----------
function field(label, input) { return h('label', { class: 'f' }, h('span', {}, label), input); }
function bind(get, prop, kind, opt = {}) {
  const t = get(), key = `${t.id || 'bg'}-${prop}`, k = opt.scale || 1;
  const set = (v, ui = false) => change(() => { get()[prop] = v; }, { key, ui });
  if (kind === 'check') return h('input', { type: 'checkbox', checked: !!t[prop], onchange: (e) => set(e.target.checked, true) });
  if (kind === 'select') return h('select', { onchange: (e) => set(e.target.value, true) }, opt.items.map(([v, n]) => h('option', { value: v, selected: v === t[prop] }, n)));
  if (kind === 'range') return h('input', { type: 'range', min: opt.min, max: opt.max, step: opt.step || 1, value: (t[prop] ?? opt.def) * k, oninput: (e) => set(Number(e.target.value) / k) });
  if (kind === 'number') return h('input', { type: 'number', step: opt.step || 1, value: Math.round(t[prop] * k * 10) / 10, oninput: (e) => { if (e.target.value !== '' && Number.isFinite(e.target.valueAsNumber)) set(opt.min != null ? Math.max(opt.min, e.target.valueAsNumber) / k : e.target.valueAsNumber / k); } });
  return h('input', { type: 'color', value: t[prop], oninput: (e) => set(e.target.value) });
}
function backgroundPanel(get, title, project) {
  const bg = get(); if (!bg) return [];
  return [h('h3', {}, title), h('div', { class: 'themes' }, M.THEMES.map(([a, b]) => h('button', { 'aria-label': `Farben ${a} ${b}`, style: { background: `linear-gradient(135deg,${a},${b})` }, onclick: () => change(() => Object.assign(get(), { type: a === b ? 'solid' : 'gradient', c1: a, c2: b })) }))),
    h('button', { class: 'wide gap', onclick: guard(() => chooseBackground(project)) }, bg.type === 'image' ? 'Hintergrundbild ersetzen' : 'Hintergrundbild wählen'),
    field('Art', h('select', { onchange: guard(async (e) => {
      const type = e.target.value; if (type === 'image' && !bg.asset) { await chooseBackground(project); return renderEditor(); }
      change(() => { get().type = type; });
    }) }, [['solid', 'Farbe'], ['gradient', 'Verlauf'], ['image', 'Bild']].map(([v, n]) => h('option', { value: v, selected: v === bg.type }, n)))),
    bg.type !== 'image' && field('Farbe 1', bind(get, 'c1', 'color')), bg.type === 'gradient' && [field('Farbe 2', bind(get, 'c2', 'color')), field('Winkel', bind(get, 'angle', 'range', { min: 0, max: 360 }))],
    bg.type === 'image' && [field('Waagerecht', bind(get, 'px', 'range', { min: 0, max: 1, step: 0.01, def: 0.5 })), field('Senkrecht', bind(get, 'py', 'range', { min: 0, max: 1, step: 0.01, def: 0.5 })),
      field('Zoom', bind(get, 'zoom', 'range', { min: 1, max: 4, step: 0.05, def: 1 })), field('Abdunkeln', bind(get, 'dim', 'range', { min: 0, max: 0.8, step: 0.02, def: 0 })),
      field('Unschärfe', bind(get, 'blur', 'range', { min: 0, max: 1, step: 0.02, def: 0 }))],
    project && field('Durchlaufend', bind(get, 'pano', 'check'))];
}
async function chooseBackground(project) {
  const [f] = await pick(IMG); if (!f) return;
  const index = S.scr, asset = await upload(f);
  if (!await loadImage(asset)) throw new Error(`„${f.name}“ ist kein lesbares Bild.`);
  const own = project && S.p.screens.some((s) => s.bg);
  change((q) => {
    if (project) q.screens.forEach((s) => { s.bg = null; }); // sonst verdecken Seitenfarben das Bild
    Object.assign(project ? q.bg : q.screens[index].bg, { type: 'image', asset, px: 0.5, py: 0.5, zoom: 1 });
  });
  if (own) toast('Das Bild gilt jetzt für alle Seiten. Einzelne Seitenhintergründe wurden entfernt (⌘Z macht es rückgängig).');
}
function inspector() {
  const l = layer(), p = S.p, s = p.screens[S.scr];
  if (!l) return [...backgroundPanel(() => S.p.bg, 'Hintergrund aller Bilder', true),
    s && [h('h3', {}, `Bild ${S.scr + 1}`), field('Eigener Hintergrund', h('input', { type: 'checkbox', checked: !!s.bg, onchange: (e) => change((q) => { q.screens[S.scr].bg = e.target.checked ? { type: 'gradient', c1: q.bg.c1, c2: q.bg.c2, angle: 135 } : null; }) })),
      s.bg && backgroundPanel(() => S.p.screens[S.scr].bg, 'Hintergrund dieses Bilds')]].flat(3);
  const out = [];
  if (l.type === 'text') {
    const main = p.locales[0];
    out.push(h('h3', {}, `Text (${M.LOCALES[S.loc] || S.loc})`),
      h('textarea', { value: l.text[S.loc] || '', placeholder: S.loc === main ? '' : l.text[main] || '', 'aria-label': 'Text', oninput: (e) => change(() => { layer().text[S.loc] = e.target.value; }, { key: `t${l.id}${S.loc}`, ui: false }) }),
      h('p', { class: 'hint' }, '*Wort* = Akzentfarbe, **Wort** = fett. Zu langer Text wird automatisch verkleinert.'),
      field('Schrift', h('select', { onchange: guard(async (e) => {
        if (e.target.value !== '+') return change(() => { layer().font = e.target.value; });
        const [f] = await pick('.ttf,.otf,.woff,.woff2'); if (!f) return renderEditor();
        const id = await upload(f), name = f.name.replace(/\.[^.]+$/, '').replace(/["\\]/g, '');
        change((q) => { q.fonts.push({ id, name }); layer().font = name; }); await loadFonts(S.p);
      }) }, [...M.FONTS, ...p.fonts.map((f) => f.name)].map((f) => h('option', { value: f, selected: f === l.font }, f === 'system-ui' ? 'Systemschrift' : f)), h('option', { value: '+' }, 'Schriftdatei laden …'))),
      field('Größe', bind(layer, 'size', 'range', { min: 12, max: 180 })), field('Fett', bind(layer, 'bold', 'check')),
      field('Farbe', bind(layer, 'color', 'color')), field('Akzentfarbe', bind(layer, 'accent', 'color')),
      field('Ausrichtung', bind(layer, 'align', 'select', { items: [['left', 'Links'], ['center', 'Mitte'], ['right', 'Rechts']] })),
      field('Vertikal', bind(layer, 'valign', 'select', { items: [['top', 'Oben'], ['middle', 'Mitte'], ['bottom', 'Unten']] })),
      field('Zeilenabstand', bind(layer, 'lh', 'range', { min: 0.9, max: 1.8, step: 0.05 })));
  } else if (l.type === 'device') {
    const fam = M.deviceFamily(l, family()), key = `${S.loc}|${fam}`, found = M.findShot(l, p, S.loc, family());
    out.push(h('h3', {}, `${M.FAMILY_NAMES[fam]}-Screenshot (${S.loc})`),
      h('div', { class: 'row' }, h('button', { class: 'primary', onclick: guard(() => setShot()) }, l.shots[key] ? 'Ersetzen' : 'Auswählen'), l.shots[key] && h('button', { onclick: () => change(() => { delete layer().shots[key]; }) }, 'Entfernen')),
      !l.shots[key] && found && h('p', { class: 'hint' }, `Zeigt ersatzweise den ${M.FAMILY_NAMES[found.family]}-Screenshot (${found.locale}).`),
      found && h('button', { onclick: () => change(() => { const t = layer(); t.turn = ((t.turn || 0) + 1) % 4; }) }, 'Screenshot drehen (90°)'),
      field('Einpassen', h('select', { onchange: (e) => change(() => { layer().fit = e.target.value; }) }, [['auto', 'Automatisch'], ['cover', 'Display füllen'], ['contain', 'Ganz zeigen']].map(([v, n]) => h('option', { value: v, selected: v === (l.fit || 'auto') }, n)))),
      field('Gerät', bind(layer, 'device', 'select', { items: [['auto', 'Passend zur Größe'], ['iphone', 'Immer iPhone'], ['ipad', 'Immer iPad'], ['mac', 'Immer Mac']] })),
      field('Darstellung', h('select', { onchange: (e) => change(() => { const t = layer(); t.frame = e.target.value; if (t.frame === 'full') Object.assign(t, { x: 0, y: 0, w: 1, h: 1, rot: 0, tiltX: 0, tiltY: 0 }); }) }, [['frame', 'Mit Rahmen'], ['none', 'Ohne Rahmen'], ['full', 'Ganzes Bild, nur Screenshot']].map(([v, n]) => h('option', { value: v, selected: v === l.frame }, n)))));
    if (l.frame !== 'full') out.push(field('Lage', bind(layer, 'orient', 'select', { items: [['auto', 'Automatisch'], ['portrait', 'Hochkant'], ['landscape', 'Quer']] })),
      l.frame === 'frame' && field('Rahmenfarbe', bind(layer, 'color', 'color')),
      fam !== 'mac' && [field('Seitlich kippen', bind(layer, 'tiltY', 'range', { min: -50, max: 50 })), field('Nach hinten', bind(layer, 'tiltX', 'range', { min: -50, max: 50 }))], field('Schatten', bind(layer, 'shadow', 'check')));
  } else if (l.type === 'shape') out.push(h('h3', {}, 'Form'), field('Art', bind(layer, 'shape', 'select', { items: [['rect', 'Rechteck'], ['ellipse', 'Ellipse']] })), field('Farbe', bind(layer, 'color', 'color')), l.shape === 'rect' && field('Ecken', bind(layer, 'radius', 'range', { min: 0, max: 0.5, step: 0.01 })));
  else out.push(h('h3', {}, 'Bild'), h('button', { onclick: guard(async () => { const [f] = await pick(IMG); if (f) { const a = await upload(f); change(() => { layer().asset = a; }); } }) }, 'Ersetzen'));
  if ('opacity' in l) out.push(field('Deckkraft', bind(layer, 'opacity', 'range', { min: 0, max: 1, step: 0.01 })));
  out.push(h('h3', {}, 'Position (in %)'), ['x', 'y', 'w', 'h'].map((k) => field({ x: 'Links', y: 'Oben', w: 'Breite', h: 'Höhe' }[k], bind(layer, k, 'number', { scale: 100, step: 0.5, ...(k === 'w' || k === 'h' ? { min: 2 } : {}) }))), field('Drehung', bind(layer, 'rot', 'range', { min: -180, max: 180 })),
    'span' in l && [field('Überlaufen', bind(layer, 'span', 'check')), h('p', { class: 'hint' }, 'Überlaufen: Was über den Rand ragt, erscheint auf dem Nachbarbild.')],
    h('div', { class: 'row' }, h('button', { onclick: () => reorder(1) }, 'Nach vorn'), h('button', { onclick: () => reorder(-1) }, 'Nach hinten'), h('button', { onclick: duplicate }, 'Duplizieren'), h('button', { class: 'danger', onclick: removeLayer }, 'Löschen')));
  return out.flat(3).filter(Boolean);
}
const reorder = (d) => change((q) => { const a = q.screens[S.scr].layers, i = a.findIndex((l) => l.id === S.sel), j = Math.max(0, Math.min(a.length - 1, i + d)); a.splice(j, 0, a.splice(i, 1)[0]); });
const duplicate = () => change((q) => { const c = structuredClone(layer()); c.id = M.uid(); c.x += 0.04; c.y += 0.02; q.screens[S.scr].layers.push(c); S.sel = c.id; });
const removeLayer = () => change((q) => { const s = q.screens[S.scr]; s.layers = s.layers.filter((l) => l.id !== S.sel); S.sel = null; });

// ---------- Bilder ----------
const imageFiles = (list) => [...list].filter((f) => IMG.split(',').includes(f.type)).sort((a, b) => a.name.localeCompare(b.name, 'de', { numeric: true }));
async function uploadShot(file) {
  const id = await upload(file), img = await loadImage(id);
  if (!img) throw new Error(`„${file.name}“ ist kein lesbares Bild.`);
  return { id, family: M.guessFamily(img.naturalWidth, img.naturalHeight) };
}
async function setShot(file) {
  if (!file) [file] = await pick(IMG); if (!file) return;
  // Das Bild gehört in genau den Rahmen, auf den es gezogen wurde.
  const key = `${S.loc}|${M.deviceFamily(layer(), family())}`, target = S.sel, { id } = await uploadShot(file);
  change((q) => { const t = q.screens.flatMap((s) => s.layers).find((l) => l.id === target); if (t) { t.shots[key] = id; t.turn = 0; } });
}
async function addImage(file) {
  const id = await upload(file);
  change((q) => { const l = M.makeImage(id); q.screens[S.scr].layers.push(l); S.sel = l.id; });
}
const chooseShots = guard(async () => importShots(imageFiles(await pick(IMG, true))));
async function importShots(files) {
  if (!files.length) return;
  toast(`${files.length} Bilder werden geladen …`);
  const shots = []; for (const f of files) shots.push(await uploadShot(f));
  let skipped = 0;
  change((q) => { skipped = M.placeShots(q, shots, S.loc); });
  const fams = [...new Set(shots.map((s) => M.FAMILY_NAMES[s.family]))].join(' und ');
  toast(skipped ? `${skipped} Bilder passten nicht mehr hinein (höchstens ${M.MAX_SCREENS} Seiten). Eine Vorlage mit mehr Geräten schafft Platz.` : `${shots.length} Screenshots eingesetzt (${fams}).`);
}

// ---------- Vorlagen ----------
// Vorschau mit den eigenen Screenshots: zeigt genau das Ergebnis der Auswahl.
function setCards(done = () => {}) {
  const [W, H] = size(), scale = 300 / H;
  return h('div', { class: 'sets' }, M.SETS.map((set) => {
    const p = structuredClone(S.p); M.applySet(p, set.id);
    const cvs = p.screens.slice(0, 5).map(() => h('canvas', { width: Math.round(W * scale), height: 300 }));
    const draw = () => cvs.forEach((c, i) => drawScreen(c.getContext('2d'), p, i, W, H, { locale: S.loc, family: family(), scale }));
    draw(); preload(p).then(draw, draw);
    return h('button', { class: `set${W > H ? ' land' : ''}`, onclick: () => { done(); let lost = 0; change((q) => { lost = M.applySet(q, set.id); S.scr = 0; S.sel = null; }); if (lost) toast(`${lost} Screenshots hatten keinen Platz mehr (höchstens ${M.MAX_SCREENS} Bilder). Mit ⌘Z machst du das rückgängig.`); } },
      h('div', { class: 'thumbs' }, cvs), h('strong', {}, set.name));
  }));
}
function setDialog() {
  const d = dialog('Vorlage wechseln', h('p', { class: 'hint' }, 'Screenshots und Überschriften werden übernommen. Eigene Positionen, Formen und Zusatzbilder gehen verloren, mit ⌘Z kommst du zurück.'), setCards(() => d.close()),
    h('div', { class: 'right-row' }, h('button', { onclick: () => d.close() }, 'Abbrechen')));
  d.classList.add('big');
}

// ---------- Einstellungen und Export ----------
function settingsDialog() {
  const p = S.p, outs = h('fieldset', {}, h('legend', {}, 'Größen'), checks(outItems(), p.outputs));
  const main = p.locales[0], locs = h('fieldset', {}, h('legend', {}, `Sprachen (Standard: ${M.LOCALES[main]})`), checks(Object.entries(M.LOCALES).filter(([k]) => k !== main), p.locales));
  const ori = h('select', { 'aria-label': 'Format' }, [['portrait', 'Hochformat'], ['landscape', 'Querformat']].map(([v, n]) => h('option', { value: v, selected: v === p.orientation }, n)));
  const d = dialog('Größen & Sprachen', h('fieldset', {}, h('legend', {}, 'Format'), ori), outs, locs, h('div', { class: 'right-row' }, h('button', { onclick: () => d.close() }, 'Abbrechen'), h('button', { class: 'primary', onclick: () => {
    const o = checked(outs); if (!o.length) { toast('Wähle mindestens eine Größe.'); return; }
    d.close(); change((q) => { q.outputs = o; q.locales = [main, ...checked(locs)]; q.orientation = ori.value; if (!o.includes(S.out)) [S.out] = o; if (!q.locales.includes(S.loc)) S.loc = main; });
  } }, 'Übernehmen')));
}
// Rendert alle gewählten Kombinationen in exakter Pixelgröße. Gibt [{name, data}] zurück.
export async function renderFiles(project, outputIds, locales, onProgress = () => {}) {
  await preload(project);
  const files = [], total = outputIds.length * locales.length * project.screens.length;
  for (const oid of outputIds) {
    const o = M.outputById(oid), [W, H] = M.outputSize(o, project.orientation);
    const c = new OffscreenCanvas(W, H), ctx = c.getContext('2d', { willReadFrequently: true });
    for (const locale of locales) for (let i = 0; i < project.screens.length; i++) {
      drawScreen(ctx, project, i, W, H, { locale, family: o.family, scale: 1, quality: 'export' });
      files.push({ name: `${locale}/${oid}_${W}x${H}/${String(i + 1).padStart(2, '0')}.png`, data: await encodePng(ctx.getImageData(0, 0, W, H).data, W, H) });
      onProgress(files.length, total);
    }
  }
  return files;
}
function exportDialog() {
  const p = structuredClone(S.p), outs = h('fieldset', {}, h('legend', {}, 'Größen'), checks(outItems(p.outputs), p.outputs)), locs = h('fieldset', {}, h('legend', {}, 'Sprachen'), checks(p.locales.map((l) => [l, M.LOCALES[l]]), p.locales));
  const warn = h('ul', { class: 'warnbox' }), label = isLocal() ? 'In Ordner sichern …' : 'ZIP herunterladen', go = h('button', { class: 'primary' }, label);
  const update = () => { const bad = M.findProblems(p, checked(outs), checked(locs)); warn.replaceChildren(...bad.map((b) => h('li', {}, b))); warn.hidden = !bad.length; go.disabled = !checked(outs).length || !checked(locs).length; };
  go.onclick = async () => {
    go.disabled = true;
    try {
      // Mac-App: Ordner wählen lassen und die Bilder direkt dort ablegen
      if (isLocal() && !(await call('/api/export/begin', { method: 'POST', body: JSON.stringify({ name: p.name }) })).ok) { go.disabled = false; return; }
      const files = await renderFiles(p, checked(outs), checked(locs), (n, t) => { go.textContent = `${n} von ${t}`; });
      if (isLocal()) {
        for (const f of files) await call(`/api/export/file?name=${encodeURIComponent(f.name)}`, { method: 'POST', body: f.data });
        await call('/api/export/end', { method: 'POST' }); d.close(); toast(`${files.length} Bilder exportiert.`); return;
      }
      const url = URL.createObjectURL(makeZip(files)); h('a', { href: url, download: `${p.name.replace(/[^\p{L}\p{N} _-]/gu, '') || 'Screenshots'}.zip` }).click();
      setTimeout(() => URL.revokeObjectURL(url), 60000); d.close(); toast(`${files.length} Bilder exportiert.`);
    } catch (e) { console.error(e); toast(`Export fehlgeschlagen: ${e.message}`); go.textContent = label; go.disabled = false; }
  };
  const d = dialog('Exportieren', outs, locs, warn, h('p', { class: 'hint' }, 'PNG ohne Transparenz, in exakter Größe.'), h('div', { class: 'right-row' }, h('button', { onclick: () => d.close() }, 'Abbrechen'), go));
  d.addEventListener('change', update); update();
}

addEventListener('keydown', (e) => {
  if (!S.p || document.querySelector('dialog[open]') || /INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName)) return;
  const cmd = e.metaKey || e.ctrlKey, k = e.key.toLowerCase();
  if (cmd && k === 'z') { e.preventDefault(); if (e.shiftKey) step(S.redo, S.undo); else step(S.undo, S.redo); return; }
  if (!layer()) return;
  if (cmd && k === 'd') { e.preventDefault(); duplicate(); }
  else if (k === 'backspace' || k === 'delete') { e.preventDefault(); removeLayer(); }
  else if (k === 'escape') { S.sel = null; renderEditor(); }
  else if (k.startsWith('arrow')) {
    e.preventDefault(); const d = e.shiftKey ? 0.02 : 0.002;
    change(() => { const l = layer(); if (k === 'arrowleft') l.x -= d; if (k === 'arrowright') l.x += d; if (k === 'arrowup') l.y -= d; if (k === 'arrowdown') l.y += d; }, { key: `nudge${S.sel}`, ui: false });
  }
});
let resizeTimer;
addEventListener('resize', () => { clearTimeout(resizeTimer); resizeTimer = setTimeout(() => { if (S.p && !/TEXTAREA|INPUT/.test(document.activeElement?.tagName)) renderEditor(); }, 150); });
// Dateien neben der Arbeitsfläche sollen nicht die Seite ersetzen.
for (const t of ['dragover', 'drop']) addEventListener(t, (e) => { if (e.target.type !== 'file') e.preventDefault(); });
// Vor dem Verlassen des Editors (z. B. Zurück-Taste) erst speichern.
startAccounts(home, async () => { if (S.p && await flush() === false) return false; S.p = null; return true; });
// Schnittstelle für die Menüs und das Beenden der Mac-App
window.framewell = {
  flush: async () => (S.p ? await flush() !== false : true),
  reload: guard(async () => { if (await window.framewell.flush()) await home(); }),
  run(name) {
    if (document.querySelector('dialog[open]')) return;
    const typing = /INPUT|TEXTAREA/.test(document.activeElement?.tagName);
    if (name === 'undo' || name === 'redo') { if (typing) document.execCommand(name); else if (S.p) step(...(name === 'undo' ? [S.undo, S.redo] : [S.redo, S.undo])); return; }
    if (name === 'new') { if (S.p) window.framewell.reload().then(newDialog); else newDialog(); return; }
    if (!S.p) { toast('Öffne zuerst ein Projekt.'); return; }
    if (name === 'import') chooseShots(); else if (name === 'export' && S.p.screens.length) exportDialog();
  },
};
