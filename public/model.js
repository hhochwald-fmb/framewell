// Datenmodell: Ausgabegrößen, Sprachen, Vorlagen. Alle Positionen sind Anteile (0..1) der Bildgröße.
// Maße: Apple "Screenshot specifications", Stand Dezember 2026. Hochformat als [Breite, Höhe].
export const OUTPUTS = [
  { id: 'iphone-medium', family: 'iphone', name: 'iPhone Dynamic Island (mittel)', w: 1206, h: 2622, note: 'Pflicht' },
  { id: 'iphone-large', family: 'iphone', name: 'iPhone Dynamic Island (groß)', w: 1320, h: 2868 },
  { id: 'iphone-faceid-large', family: 'iphone', name: 'iPhone Face ID (groß)', w: 1284, h: 2778 },
  { id: 'iphone-faceid-medium', family: 'iphone', name: 'iPhone Face ID (mittel)', w: 1170, h: 2532 },
  { id: 'iphone-home-large', family: 'iphone', name: 'iPhone Home-Button (groß)', w: 1242, h: 2208 },
  { id: 'ipad-13', family: 'ipad', name: 'iPad 13"', w: 2064, h: 2752, note: 'Pflicht bei iPad-Apps' },
  { id: 'ipad-11', family: 'ipad', name: 'iPad 11"', w: 1668, h: 2420 },
  { id: 'mac', family: 'mac', name: 'Mac', w: 2880, h: 1800, note: 'Pflicht bei Mac-Apps', fixed: true },
];
export const FAMILY_NAMES = { iphone: 'iPhone', ipad: 'iPad', mac: 'Mac' };
export const LOCALES = {
  'de-DE': 'Deutsch', 'en-US': 'Englisch (USA)', 'en-GB': 'Englisch (UK)', 'fr-FR': 'Französisch', 'es-ES': 'Spanisch',
  it: 'Italienisch', 'nl-NL': 'Niederländisch', 'pt-PT': 'Portugiesisch', 'pt-BR': 'Portugiesisch (Brasilien)', pl: 'Polnisch',
  tr: 'Türkisch', sv: 'Schwedisch', da: 'Dänisch', no: 'Norwegisch', fi: 'Finnisch', cs: 'Tschechisch', uk: 'Ukrainisch',
  ja: 'Japanisch', ko: 'Koreanisch', 'zh-Hans': 'Chinesisch (vereinfacht)',
};
export const FONTS = ['system-ui', 'Helvetica Neue', 'Avenir Next', 'Futura', 'Gill Sans', 'Arial Rounded MT Bold', 'Georgia', 'Menlo'];
export const THEMES = [
  ['#2563eb', '#60a5fa'], ['#0f172a', '#334155'], ['#7c3aed', '#ec4899'], ['#059669', '#34d399'],
  ['#ea580c', '#fbbf24'], ['#e2e8f0', '#f8fafc'], ['#9fc5dd', '#cfe3ef'], ['#111111', '#111111'],
];
export const MAX_SCREENS = 10;

// crypto.randomUUID gibt es nur in sicheren Kontexten, die Mac-App lädt die Oberfläche über ein eigenes Schema.
export const uid = () => crypto.randomUUID?.() ?? '10000000-1000-4000-8000-100000000000'.replace(/[018]/g, (c) => (c ^ (crypto.getRandomValues(new Uint8Array(1))[0] & (15 >> (c / 4)))).toString(16));
export const outputById = (id) => OUTPUTS.find((o) => o.id === id) || OUTPUTS[0];
export function outputSize(out, orientation) {
  return out.fixed || orientation === 'portrait' ? [out.w, out.h] : [out.h, out.w];
}
export function guessFamily(w, h) {
  const r = Math.min(w, h) / Math.max(w, h);
  if (r < 0.6) return 'iphone';
  return r < 0.64 && w > h ? 'mac' : 'ipad';
}
export function makeText(text, box, extra = {}) {
  return { id: uid(), type: 'text', text, ...box, rot: 0, font: 'system-ui', size: 62, bold: true, color: '#ffffff', accent: '#fde047', align: 'center', valign: 'middle', lh: 1.15, ...extra };
}
export function makeDevice(box, extra = {}) {
  return { id: uid(), type: 'device', device: 'auto', frame: 'frame', orient: 'auto', fit: 'auto', turn: 0, color: '#1c1c1e', shots: {}, ...box, rot: 0, tiltX: 0, tiltY: 0, shadow: true, span: false, ...extra };
}
export function makeShape(extra = {}) {
  return { id: uid(), type: 'shape', shape: 'rect', color: '#ffffff', opacity: 0.25, radius: 0.1, x: 0.25, y: 0.4, w: 0.5, h: 0.2, rot: 0, span: false, ...extra };
}
export function makeImage(asset, extra = {}) {
  return { id: uid(), type: 'image', asset, opacity: 1, x: 0.3, y: 0.4, w: 0.4, h: 0.2, rot: 0, span: false, ...extra };
}
const HEAD = { x: 0.07, y: 0.035, w: 0.86, h: 0.17 };
// Jede Vorlage liefert die Ebenen eines Bildes; loc ist die Standardsprache.
export const LAYOUTS = [
  { id: 'plain', name: 'Nur Screenshot', make: () => [makeDevice({ x: 0, y: 0, w: 1, h: 1 }, { frame: 'full', shadow: false })] },
  { id: 'top', name: 'Text oben', make: (loc) => [makeDevice({ x: 0.08, y: 0.23, w: 0.84, h: 0.74 }), makeText({ [loc]: 'Deine *Überschrift*' }, HEAD)] },
  { id: 'bottom', name: 'Text unten', make: (loc) => [makeDevice({ x: 0.08, y: 0.03, w: 0.84, h: 0.74 }), makeText({ [loc]: 'Deine *Überschrift*' }, { ...HEAD, y: 0.8 })] },
  { id: 'cut', name: 'Angeschnitten', make: (loc) => [makeDevice({ x: 0.04, y: 0.25, w: 0.92, h: 0.9 }), makeText({ [loc]: 'Deine *Überschrift*' }, HEAD)] },
  { id: 'tilt', name: 'Gekippt (3D)', make: (loc) => [makeDevice({ x: 0.06, y: 0.24, w: 0.88, h: 0.72 }, { tiltY: -28, tiltX: 10, rot: 4 }), makeText({ [loc]: 'Deine *Überschrift*' }, HEAD)] },
  { id: 'duo', name: 'Zwei Geräte', make: (loc) => [
    makeDevice({ x: -0.06, y: 0.27, w: 0.72, h: 0.6 }, { rot: -8 }), makeDevice({ x: 0.34, y: 0.34, w: 0.72, h: 0.6 }, { rot: 7 }), makeText({ [loc]: 'Deine *Überschrift*' }, HEAD)] },
  { id: 'span', name: 'Über zwei Bilder', make: (loc) => [makeDevice({ x: 0.55, y: 0.26, w: 0.9, h: 0.7 }, { rot: 10, span: true }), makeText({ [loc]: 'Deine *Überschrift*' }, HEAD)] },
  { id: 'text', name: 'Nur Text', make: (loc) => [makeText({ [loc]: 'Deine *Botschaft*' }, { x: 0.08, y: 0.2, w: 0.84, h: 0.6 }, { size: 90 })] },
];
export function makeScreen(layoutId, loc) {
  return { id: uid(), bg: null, layers: LAYOUTS.find((l) => l.id === layoutId).make(loc) };
}
export function makeProject(name, orientation, outputs, loc) {
  return { id: uid(), version: 1, name, orientation, outputs, locales: [loc], fonts: [], bg: { type: 'gradient', c1: '#2563eb', c2: '#60a5fa', angle: 135, pano: true }, screens: [], updated: Date.now() };
}
export const deviceFamily = (layer, outFamily) => (layer.device === 'auto' ? outFamily : layer.device);
// Sucht den passenden Screenshot. Fehlt er für dieses Gerät, wird der eines anderen Geräts eingepasst.
export function findShot(layer, project, locale, outFamily) {
  const fam = deviceFamily(layer, outFamily), locales = [locale, project.locales[0]];
  for (const family of [fam, ...Object.keys(FAMILY_NAMES).filter((f) => f !== fam)])
    for (const loc of locales) { const id = layer.shots[`${loc}|${family}`]; if (id) return { id, family, locale: loc }; }
  return null;
}
export const shotFor = (layer, project, locale, outFamily) => findShot(layer, project, locale, outFamily)?.id || null;

// Mehrseitige Vorlagen. Jede Seite: [Layout, Anpassung der Ebenen, eigener Hintergrund]
const each = (type, props) => (layers) => layers.forEach((l) => { if (l.type === type) Object.assign(l, props); });
const grad = (c1, c2, angle = 160) => ({ type: 'gradient', c1, c2, angle });
export const SETS = [
  { id: 'classic', name: 'Klassisch', bg: { ...grad('#2563eb', '#60a5fa', 135), pano: true }, pages: [['top'], ['bottom'], ['top'], ['bottom'], ['top']] },
  { id: 'dynamic', name: 'Dynamisch 3D', bg: { ...grad('#7c3aed', '#ec4899', 120), pano: true }, pages: [['tilt'], ['duo'], ['tilt', each('device', { tiltY: 28, rot: -4 })], ['cut'], ['tilt']] },
  { id: 'panorama', name: 'Panorama', bg: { ...grad('#0f172a', '#0f766e', 100), pano: true }, pages: [['span'], ['text', each('text', { x: 0.52, y: 0.3, w: 0.43, h: 0.4, size: 50 })], ['top'], ['span'], ['text', each('text', { x: 0.52, y: 0.3, w: 0.43, h: 0.4, size: 50 })]] },
  { id: 'poster', name: 'Bunt', bg: { ...grad('#ea580c', '#fbbf24'), pano: false }, pages: [['cut', null, grad('#ea580c', '#fb923c')], ['cut', null, grad('#0f766e', '#14b8a6')], ['cut', null, grad('#be185d', '#f472b6')], ['cut', null, grad('#1d4ed8', '#60a5fa')], ['cut', null, grad('#6d28d9', '#a78bfa')]] },
  { id: 'light', name: 'Hell', bg: { type: 'solid', c1: '#eef2f5', c2: '#eef2f5', angle: 0, pano: false }, pages: [['top'], ['tilt'], ['top'], ['duo'], ['top']].map(([l]) => [l, each('text', { color: '#111827', accent: '#2563eb' })]) },
  { id: 'plain', name: 'Nur Screenshot, ohne Rahmen', bg: { type: 'solid', c1: '#ffffff', c2: '#ffffff', angle: 0, pano: false }, pages: [['plain']] },
];
export function makeSetPage(setId, index, loc, dense = false) {
  const set = SETS.find((s) => s.id === setId) || SETS[0], pages = dense ? set.pages.filter(([l]) => l !== 'span' && l !== 'text') : set.pages;
  const [layout, tweak, bg] = pages[index % pages.length];
  const s = makeScreen(layout, loc);
  tweak?.(s.layers);
  if (bg) s.bg = { ...bg };
  return s;
}
// Wendet eine Vorlage an und übernimmt vorhandene Screenshots und eigene Überschriften der Reihe nach.
// Gibt die Zahl der Screenshots zurück, für die kein Platz mehr war.
export function applySet(project, setId) {
  const loc = project.locales[0], set = SETS.find((s) => s.id === setId);
  const devices = project.screens.flatMap((s) => s.layers).filter((l) => l.type === 'device' && Object.keys(l.shots).length);
  const texts = project.screens.map((s) => s.layers.find((l) => l.type === 'text')?.text).map((t) => (t && !/^Deine \*(Überschrift|Botschaft)\*$/.test(t[loc] || '') ? t : null));
  const textCount = texts.findLastIndex(Boolean) + 1, used = devices.length || textCount, pages = [];
  // Reicht der Platz nicht, entfallen Textseiten und Geräte über zwei Bilder.
  const room = Array.from({ length: MAX_SCREENS }, (_, i) => makeSetPage(setId, i, loc)).flatMap((s) => s.layers).filter((l) => l.type === 'device').length;
  let next = 0;
  while (pages.length < MAX_SCREENS && (used ? next < devices.length || pages.length < textCount : pages.length < set.pages.length)) {
    const page = makeSetPage(setId, pages.length, loc, devices.length > room);
    for (const l of page.layers) if (l.type === 'device' && next < devices.length) { const d = devices[next++]; l.shots = { ...d.shots }; l.turn = d.turn || 0; }
    const t = page.layers.find((l) => l.type === 'text');
    if (t && texts[pages.length]) t.text = { ...texts[pages.length] };
    pages.push(page);
  }
  // Ein eigenes Hintergrundbild bleibt beim Vorlagenwechsel erhalten.
  const keep = project.bg.type === 'image';
  if (keep) pages.forEach((s) => { s.bg = null; });
  Object.assign(project, { set: setId, screens: pages, bg: keep ? project.bg : { ...set.bg } });
  return devices.length - next;
}
// Steckt Screenshots [{id, family}] in freie Geräterahmen und ergänzt bei Bedarf Seiten der Vorlage.
export function placeShots(project, shots, locale) {
  let skipped = 0;
  if (!project.screens.length) applySet(project, project.set || 'classic');
  for (const { id, family } of shots) {
    const key = `${locale}|${family}`;
    const free = () => project.screens.flatMap((s) => s.layers).find((l) => l.type === 'device' && !l.shots[key] && (l.device === 'auto' || l.device === family));
    let dev = free();
    while (!dev && project.screens.length < MAX_SCREENS) { const page = makeSetPage(project.set, project.screens.length, project.locales[0]); if (project.bg.type === 'image') page.bg = null; project.screens.push(page); dev = free(); }
    if (dev) dev.shots[key] = id; else skipped++;
  }
  return skipped;
}
export const textFor = (layer, project, locale) => layer.text[locale] || layer.text[project.locales[0]] || '';
// Fehlende Screenshots und Übersetzungen, damit vor dem Export gewarnt werden kann.
export function findProblems(project, outputIds, locales) {
  const out = new Set();
  project.screens.forEach((s, i) => s.layers.forEach((l) => {
    for (const oid of outputIds) {
      const o = outputById(oid);
      if (l.type === 'device') {
        const fam = deviceFamily(l, o.family);
        for (const loc of locales) {
          const shot = findShot(l, project, loc, o.family);
          if (!shot) out.add(`Bild ${i + 1}: ${FAMILY_NAMES[fam]}-Screenshot fehlt`);
          else if (shot.family !== fam) out.add(`Bild ${i + 1}: ${FAMILY_NAMES[fam]} zeigt einen ${FAMILY_NAMES[shot.family]}-Screenshot`);
        }
      }
    }
    if (l.type === 'text') for (const loc of locales) if (!l.text[loc]) out.add(`Bild ${i + 1}: Text für ${loc} fehlt, Standardsprache wird verwendet`);
  }));
  return [...out];
}
