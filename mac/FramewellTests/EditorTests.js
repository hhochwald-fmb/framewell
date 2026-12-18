// Läuft in der WebView, aufgerufen von EditorTests.swift
const wait = async (f, n) => { for (let i = 0; i < 400; i++) { const r = await f(); if (r) return r; await new Promise((r) => setTimeout(r, 25)); }
  throw new Error('Zeit abgelaufen: ' + n + ' | ' + document.body.innerText.slice(0, 300)); };
const btn = (t, root = document) => [...root.querySelectorAll('button')].find((b) => b.textContent.startsWith(t));
const shot = async (w, h, hue, name) => { const c = document.createElement('canvas'); c.width = w; c.height = h; const x = c.getContext('2d');
  x.fillStyle = `hsl(${hue} 50% 92%)`; x.fillRect(0, 0, w, h); x.fillStyle = `hsl(${hue} 70% 40%)`; for (let i = 0; i < 9; i++) x.fillRect(w * .08, h * (.12 + i * .09), w * .84, h * .06);
  return new File([await new Promise((r) => c.toBlob(r))], name, { type: 'image/png' }); };
async function createProject() {
  await wait(() => btn('Neues Projekt'), 'Start'); const text = document.body.innerText;
  window.framewell.run('new'); const d = await wait(() => document.querySelector('dialog'), 'Dialog');
  d.querySelector('input.wide').value = 'Meine App/Test'; btn('Anlegen', d).click();
  (await wait(() => document.querySelectorAll('.set')[1], 'Vorlagen')).click(); return text;
}
async function insertScreenshots() {
  const dt = new DataTransfer(); dt.items.add(await shot(1179, 2556, 10, '1.png')); dt.items.add(await shot(1179, 2556, 200, '2.png'));
  document.querySelector('.stage').dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
  await wait(async () => (await (await fetch('/api/projects')).json())[0]?.screens.flatMap((s) => s.layers).filter((l) => l.shots && Object.keys(l.shots).length).length === 2, 'Import');
  const original = HTMLInputElement.prototype.click, bg = await shot(1600, 1000, 280, 'bg.png');
  HTMLInputElement.prototype.click = function () { const t = new DataTransfer(); t.items.add(bg); this.files = t.files; this.dispatchEvent(new Event('change')); };
  btn('Hintergrundbild').click(); await wait(() => btn('Hintergrundbild ersetzen'), 'Hintergrund'); HTMLInputElement.prototype.click = original;
  const blur = [...document.querySelectorAll('.f')].find((f) => f.firstChild.textContent === 'Unschärfe').querySelector('input');
  blur.value = 0.6; blur.dispatchEvent(new Event('input')); await new Promise((r) => setTimeout(r, 300));
}
async function exportImages() {
  window.framewell.run('export'); const d = await wait(() => document.querySelector('dialog'), 'Export');
  btn('In Ordner sichern', d).click(); await wait(() => !document.querySelector('dialog'), 'Exportende');
}

// Markiert das nächste leere Gerät
async function selectNextDevice() {
  const p = await wait(async () => (await (await fetch('/api/projects')).json())[0], 'Projekt');
  const empty = p.screens.findIndex((s) => s.layers.some((l) => l.type === 'device' && !Object.keys(l.shots).length));
  const c = document.querySelectorAll('.screen canvas')[empty], layer = p.screens[empty].layers.findLast((l) => l.type === 'device' && !Object.keys(l.shots).length), b = c.getBoundingClientRect();
  const at = { clientX: b.left + (layer.x + layer.w / 2) * b.width, clientY: b.top + (layer.y + layer.h / 2) * b.height, bubbles: true };
  c.dispatchEvent(new PointerEvent('pointerdown', at)); dispatchEvent(new PointerEvent('pointerup', at));
  await wait(() => btn('Auswählen', document.querySelector('.right')), 'Auswählen');
}
// Eigener Aufruf ohne Wartezeit davor: WebKit öffnet die Dateiauswahl nur direkt nach einer Nutzeraktion
function pressChoose() { btn('Auswählen', document.querySelector('.right')).click(); }
// Löst die Speicherbereinigung aus
async function useMemory() {
  for (let i = 0; i < 12; i++) { const a = []; for (let j = 0; j < 150000; j++) a.push({ j, t: [j] }); document.createElement('div').textContent = a.length; await new Promise((r) => setTimeout(r, 15)); }
}
async function filledDevices() {
  const count = async () => (await (await fetch('/api/projects')).json())[0].screens.flatMap((s) => s.layers).filter((l) => l.shots && Object.keys(l.shots).length).length;
  const before = await count(); for (let i = 0; i < 120 && await count() === before; i++) await new Promise((r) => setTimeout(r, 25));
  return count();
}
