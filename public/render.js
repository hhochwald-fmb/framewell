// Zeichnet Bilder auf ein Canvas. Vorschau und Export benutzen denselben Code.
import { deviceFamily, shotFor, textFor, FAMILY_NAMES } from './model.js';

const images = new Map();
const listeners = new Set();
export const onImageLoad = (fn) => listeners.add(fn);
export function loadImage(id) {
  if (!id) return Promise.resolve(null);
  if (!images.has(id)) {
    const img = new Image();
    const entry = { img, ready: false };
    entry.promise = new Promise((ok) => {
      img.onload = () => { entry.ready = true; ok(img); listeners.forEach((f) => f()); };
      img.onerror = () => ok(null);
    });
    img.src = `/assets/${id}`;
    images.set(id, entry);
  }
  return images.get(id).promise;
}
function image(id) {
  if (!id) return null;
  loadImage(id);
  const e = images.get(id);
  return e.ready ? e.img : null;
}
const fonts = new Map();
export function loadFonts(project) {
  return Promise.all(project.fonts.map((f) => {
    if (!fonts.has(f.id)) {
      const face = new FontFace(f.name, `url(/assets/${f.id})`);
      fonts.set(f.id, face.load().then(() => { document.fonts.add(face); listeners.forEach((l) => l()); }));
    }
    return fonts.get(f.id);
  }));
}
// Lädt alles, was ein Projekt braucht; wirft, wenn ein Bild fehlt, statt lückenhaft zu exportieren.
export async function preload(project) {
  const ids = new Set();
  const bg = (b) => b?.type === 'image' && b.asset && ids.add(b.asset);
  bg(project.bg);
  for (const s of project.screens) {
    bg(s.bg);
    for (const l of s.layers) {
      if (l.type === 'image') ids.add(l.asset);
      if (l.type === 'device') Object.values(l.shots).forEach((a) => ids.add(a));
    }
  }
  const loaded = await Promise.all([...ids].map(loadImage));
  if (loaded.includes(null)) throw new Error('Ein Bild konnte nicht geladen werden.');
  await loadFonts(project);
}

function cover(ctx, img, x, y, w, h) {
  const k = Math.max(w / img.naturalWidth, h / img.naturalHeight);
  const sw = w / k, sh = h / k;
  ctx.drawImage(img, (img.naturalWidth - sw) / 2, (img.naturalHeight - sh) / 2, sw, sh, x, y, w, h);
}
// Passt einen Screenshot ins Display ein. turn: Vierteldrehungen. 'auto' füllt, wenn kaum etwas
// verloren geht, sonst wird das ganze Bild vor einer unscharfen Kopie gezeigt.
function fitShot(ctx, img, x, y, w, h, fit, turn) {
  const odd = turn % 2, bw = odd ? h : w, bh = odd ? w : h, iw = img.naturalWidth, ih = img.naturalHeight, q = bw / bh / (iw / ih);
  ctx.save(); ctx.translate(x + w / 2, y + h / 2); ctx.rotate((turn * Math.PI) / 2);
  if (fit === 'cover' || (fit !== 'contain' && Math.max(q, 1 / q) < 1.12)) cover(ctx, img, -bw / 2, -bh / 2, bw, bh);
  else {
    const tiny = new OffscreenCanvas(24, 24), t = tiny.getContext('2d'); t.drawImage(img, 0, 0, 24, 24);
    ctx.drawImage(tiny, 2, 2, 20, 20, -bw / 2, -bh / 2, bw, bh);
    const k = Math.min(bw / iw, bh / ih); ctx.drawImage(img, (-iw * k) / 2, (-ih * k) / 2, iw * k, ih * k);
  }
  ctx.restore();
}
function roundRect(ctx, x, y, w, h, r) { ctx.beginPath(); ctx.roundRect(x, y, w, h, Math.max(0, Math.min(r, w / 2, h / 2))); }

const hasFilter = typeof OffscreenCanvas !== 'undefined' && 'filter' in (new OffscreenCanvas(1, 1).getContext('2d') || {});
// Ersatz für ctx.filter (fehlt in Safari/WebKit): schrittweise verkleinern und wieder vergrößern.
function soften(paint, w, h, radius) {
  const make = (cw, ch) => { const c = new OffscreenCanvas(Math.max(1, Math.round(cw)), Math.max(1, Math.round(ch))), x = c.getContext('2d'); x.imageSmoothingQuality = 'high'; return [c, x]; };
  let [cur, x] = make(w, h); paint(x);
  const sizes = [[cur.width, cur.height]], steps = Math.max(1, Math.round(Math.log2(Math.max(2, radius))));
  const to = (cw, ch) => { const [c, y] = make(cw, ch); y.drawImage(cur, 0, 0, c.width, c.height); cur = c; };
  for (let i = 0; i < steps; i++) { to(cur.width / 2, cur.height / 2); sizes.push([cur.width, cur.height]); }
  for (let i = sizes.length - 2; i >= 0; i--) to(...sizes[i]);
  return cur;
}
// Hintergrundbild: füllt die Fläche; px/py wählen den Ausschnitt, zoom vergrößert, dim dunkelt ab.
function drawPhoto(ctx, bg, img, x, w, h, scale) {
  const blur = (bg.blur || 0) * h * 0.03, pad = blur * 2.5; // Überstand, damit die Ränder nicht ausbleichen
  const k = Math.max((w + 2 * pad) / img.naturalWidth, (h + 2 * pad) / img.naturalHeight) * (bg.zoom || 1);
  const iw = img.naturalWidth * k, ih = img.naturalHeight * k;
  ctx.save();
  ctx.beginPath(); ctx.rect(x, 0, w, h); ctx.clip();
  const ix = x - pad - (iw - w - 2 * pad) * (bg.px ?? 0.5), iy = -pad - (ih - h - 2 * pad) * (bg.py ?? 0.5);
  if (blur && !hasFilter) {
    const soft = soften((c) => { c.scale(scale, scale); c.drawImage(img, ix - x + pad, iy + pad, iw, ih); }, (w + 2 * pad) * scale, (h + 2 * pad) * scale, blur * scale);
    ctx.drawImage(soft, x - pad, -pad, w + 2 * pad, h + 2 * pad);
  } else {
    if (blur) ctx.filter = `blur(${blur * scale}px)`;
    ctx.drawImage(img, ix, iy, iw, ih);
  }
  ctx.restore();
  if (bg.dim) { ctx.fillStyle = `rgba(0,0,0,${bg.dim})`; ctx.fillRect(x, 0, w, h); }
}
function drawBackground(ctx, bg, x, w, h, scale) {
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(x, 0, w, h);
  if (!bg) return;
  if (bg.type === 'image') { const img = image(bg.asset); if (img) drawPhoto(ctx, bg, img, x, w, h, scale); return; }
  if (bg.type === 'solid') ctx.fillStyle = bg.c1;
  else {
    const a = ((bg.angle - 90) * Math.PI) / 180, dx = Math.cos(a), dy = Math.sin(a);
    const len = Math.abs(w * dx) + Math.abs(h * dy), cx = x + w / 2, cy = h / 2;
    const g = ctx.createLinearGradient(cx - (dx * len) / 2, cy - (dy * len) / 2, cx + (dx * len) / 2, cy + (dy * len) / 2);
    g.addColorStop(0, bg.c1); g.addColorStop(1, bg.c2);
    ctx.fillStyle = g;
  }
  ctx.fillRect(x, 0, w, h);
}

// Markierung: *Akzentfarbe*, **fett**. CJK-Zeichen dürfen einzeln umbrechen.
const CJK = /[\u3040-\u30ff\u3400-\u9fff\uff00-\uffef]/;
export function parseText(src) {
  return src.split('\n').map((line) => {
    const words = []; let cur = null, sp = false, bold = false, acc = false;
    const end = () => { cur = null; };
    for (const part of line.split(/(\*\*|\*)/)) {
      if (part === '**') { bold = !bold; continue; }
      if (part === '*') { acc = !acc; continue; }
      for (const ch of part) {
        if (/\s/.test(ch)) { end(); sp = true; continue; }
        const cjk = CJK.test(ch);
        if (!cur || cjk) { cur = { sp, p: [] }; sp = false; words.push(cur); }
        const last = cur.p[cur.p.length - 1];
        if (last && last.b === bold && last.a === acc) last.t += ch; else cur.p.push({ t: ch, b: bold, a: acc });
        if (cjk) end();
      }
    }
    return words;
  });
}
function layoutText(ctx, paras, l, size, maxW) {
  const font = (b) => `${l.bold || b ? 700 : 400} ${size}px "${l.font}", system-ui, sans-serif`;
  const width = (b, t) => { ctx.font = font(b); return ctx.measureText(t).width; };
  const space = width(false, ' ');
  const lines = []; let widest = 0;
  for (const words of paras) {
    let line = { w: 0, items: [] };
    for (const word of words) {
      const pieces = word.p.map((p) => ({ ...p, w: width(p.b, p.t) }));
      const ww = pieces.reduce((s, p) => s + p.w, 0);
      let gap = line.items.length && word.sp ? space : 0;
      if (line.items.length && line.w + gap + ww > maxW) { lines.push(line); line = { w: 0, items: [] }; gap = 0; }
      let x = line.w + gap;
      for (const p of pieces) { line.items.push({ ...p, x }); x += p.w; }
      line.w = x; widest = Math.max(widest, x);
    }
    lines.push(line);
  }
  return { lines, widest, font, height: lines.length * size * l.lh };
}
function drawText(ctx, l, text, w, h, unit) {
  const paras = parseText(text);
  let size = l.size * unit, t = layoutText(ctx, paras, l, size, w);
  // Lange Übersetzungen automatisch verkleinern, bis sie in den Rahmen passen.
  for (let i = 0; i < 40 && size > 4 && (t.height > h || t.widest > w * 1.001); i++) { size *= 0.94; t = layoutText(ctx, paras, l, size, w); }
  const step = size * l.lh;
  let y = -h / 2 + (l.valign === 'top' ? 0 : l.valign === 'bottom' ? h - t.height : (h - t.height) / 2) + step / 2;
  ctx.textBaseline = 'middle'; ctx.textAlign = 'left';
  for (const line of t.lines) {
    const x0 = -w / 2 + (l.align === 'left' ? 0 : l.align === 'right' ? w - line.w : (w - line.w) / 2);
    for (const p of line.items) { ctx.font = t.font(p.b); ctx.fillStyle = p.a ? l.accent : l.color; ctx.fillText(p.t, x0 + p.x, y); }
    y += step;
  }
}

const SPEC = {
  iphone: { ratio: 1206 / 2622, range: [0.4, 0.6], bezel: 0.042, radius: 0.135 },
  ipad: { ratio: 2064 / 2752, range: [0.6, 0.8], bezel: 0.05, radius: 0.04 },
  mac: { ratio: 1800 / 2880, range: [0.6, 0.67], bezel: 0.025, radius: 0.02 },
};
function placeholder(ctx, x, y, w, h, label) {
  ctx.fillStyle = '#e2e8f0'; ctx.fillRect(x, y, w, h);
  ctx.fillStyle = '#64748b'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.font = `600 ${Math.min(w, h) * 0.075}px system-ui, sans-serif`;
  ctx.fillText(label, x + w / 2, y + h / 2 - Math.min(w, h) * 0.05);
  ctx.fillText('hierher ziehen', x + w / 2, y + h / 2 + Math.min(w, h) * 0.06);
}
function deviceGeometry(l, img, family, boxW, boxH, projectLandscape) {
  const spec = SPEC[family];
  const landscape = family === 'mac' || (l.orient === 'auto' ? (img ? (img.naturalWidth > img.naturalHeight) !== Boolean((l.turn || 0) % 2) : projectLandscape) : l.orient === 'landscape');
  let ratio = spec.ratio;
  if (img) {
    const r = Math.min(img.naturalWidth, img.naturalHeight) / Math.max(img.naturalWidth, img.naturalHeight);
    if (r >= spec.range[0] && r <= spec.range[1]) ratio = r; // Rahmen folgt dem echten Seitenverhältnis
  }
  const sw = landscape ? 1 / ratio : 1, sh = landscape ? 1 : 1 / ratio; // kurze Seite = 1
  const b = l.frame === 'frame' ? spec.bezel : 0, base = family === 'mac' && b ? 0.05 : 0, side = base ? 0.12 : 0;
  const k = Math.min(boxW / (sw + 2 * b + 2 * side), boxH / (sh + 2 * b + base));
  // Passt die Lage des Bilds nicht zum fest eingestellten Rahmen, wird es um 90 Grad gedreht.
  let turn = l.turn || 0;
  if (img && img.naturalWidth !== img.naturalHeight && ((img.naturalWidth > img.naturalHeight) !== Boolean(turn % 2)) !== landscape && l.orient !== 'auto' && family !== 'mac') turn += 1;
  return { turn, landscape, k, bezel: b * k, radius: (l.frame === 'frame' ? spec.radius : 0.05) * k, sw: sw * k, sh: sh * k, w: (sw + 2 * b + 2 * side) * k, h: (sh + 2 * b + base) * k, base: base * k, side: side * k };
}
function paintDevice(ctx, l, img, family, g, label) {
  const { bezel: b, w, h } = g, bodyW = g.sw + 2 * b, bodyH = g.sh + 2 * b, x = -bodyW / 2, y = -h / 2;
  if (b) {
    ctx.fillStyle = l.color; roundRect(ctx, x, y, bodyW, bodyH, g.radius + b); ctx.fill();
    ctx.fillStyle = '#050506'; const e = b * 0.3; roundRect(ctx, x + e, y + e, bodyW - 2 * e, bodyH - 2 * e, g.radius + b - e); ctx.fill();
    if (g.base) { ctx.fillStyle = '#b8bcc4'; roundRect(ctx, -w / 2, y + bodyH, w, g.base, g.base * 0.45); ctx.fill(); }
  }
  const sx = x + b, sy = y + b;
  ctx.save();
  roundRect(ctx, sx, sy, g.sw, g.sh, g.radius); ctx.clip();
  if (img) fitShot(ctx, img, sx, sy, g.sw, g.sh, l.fit, g.turn); else placeholder(ctx, sx, sy, g.sw, g.sh, label);
  ctx.restore();
  if (b && family === 'iphone') {
    const s = Math.min(g.sw, g.sh), long = s * 0.3, thick = s * 0.088, off = s * 0.032;
    ctx.fillStyle = '#000';
    if (g.landscape) roundRect(ctx, sx + off, sy + (g.sh - long) / 2, thick, long, thick / 2);
    else roundRect(ctx, sx + (g.sw - long) / 2, sy + off, long, thick, thick / 2);
    ctx.fill();
  }
}
// Perspektive: Punkt auf der Geräteebene (z nach hinten) -> Bildebene
function projector(l, size) {
  const ax = ((l.tiltX || 0) * Math.PI) / 180, ay = ((l.tiltY || 0) * Math.PI) / 180, d = size * 2.6;
  const [cx, sx, cy, sy] = [Math.cos(ax), Math.sin(ax), Math.cos(ay), Math.sin(ay)];
  return (x, y, z = 0) => {
    const x1 = x * cy + z * sy, z1 = -x * sy + z * cy, y2 = y * cx - z1 * sx, z2 = y * sx + z1 * cx, f = d / (d + z2);
    return [x1 * f, y2 * f];
  };
}
function outline(ctx, project, g, z) {
  const r = g.radius + g.bezel, w = g.w / 2, h = g.h / 2;
  ctx.beginPath();
  for (const [cx, cy, a0] of [[w - r, h - r, 0], [-w + r, h - r, 90], [-w + r, -h + r, 180], [w - r, -h + r, 270]])
    for (let i = 0; i <= 10; i++) { const a = ((a0 + i * 9) * Math.PI) / 180; ctx.lineTo(...project(cx + r * Math.cos(a), cy + r * Math.sin(a), z)); }
  ctx.closePath();
}
function triangle(ctx, src, s, d, grow) {
  const [x0, y0, x1, y1, x2, y2] = s, [[u0, v0], [u1, v1], [u2, v2]] = d;
  const det = (x1 - x0) * (y2 - y0) - (x2 - x0) * (y1 - y0);
  const a = ((u1 - u0) * (y2 - y0) - (u2 - u0) * (y1 - y0)) / det, c = ((u2 - u0) * (x1 - x0) - (u1 - u0) * (x2 - x0)) / det;
  const b = ((v1 - v0) * (y2 - y0) - (v2 - v0) * (y1 - y0)) / det, e = ((v2 - v0) * (x1 - x0) - (v1 - v0) * (x2 - x0)) / det;
  const mx = (u0 + u1 + u2) / 3, my = (v0 + v1 + v2) / 3;
  ctx.save(); ctx.beginPath();
  for (const [u, v] of d) { const q = Math.hypot(u - mx, v - my) || 1; ctx.lineTo(u + ((u - mx) / q) * grow, v + ((v - my) / q) * grow); } // Überlappung gegen Nähte
  ctx.closePath(); ctx.clip();
  ctx.transform(a, b, c, e, u0 - a * x0 - c * y0, v0 - b * x0 - e * y0);
  // Nur den benötigten Ausschnitt zeichnen, sonst wird der Export sehr langsam.
  const pad = 8; // Platz für die Überlappung
  const ox = Math.max(0, Math.floor(Math.min(x0, x1, x2)) - 3 - pad), oy = Math.max(0, Math.floor(Math.min(y0, y1, y2)) - 3 - pad);
  const ow = Math.min(src.width, Math.ceil(Math.max(x0, x1, x2)) + 3 + pad) - ox, oh = Math.min(src.height, Math.ceil(Math.max(y0, y1, y2)) + 3 + pad) - oy;
  ctx.drawImage(src, ox, oy, ow, oh, ox, oy, ow, oh); ctx.restore();
}
function drawDevice(ctx, l, project, locale, outFamily, w, h, scale, quality) {
  const family = deviceFamily(l, outFamily), img = image(shotFor(l, project, locale, outFamily)), label = `${FAMILY_NAMES[family]}-Screenshot`;
  if (l.frame === 'full') { if (img) fitShot(ctx, img, -w / 2, -h / 2, w, h, l.fit, l.turn || 0); else placeholder(ctx, -w / 2, -h / 2, w, h, label); return; }
  const g = deviceGeometry(l, img, family, w, h, project.orientation === 'landscape');
  const tilted = (l.tiltX || l.tiltY) && family !== 'mac';
  const pr = tilted ? projector(l, Math.max(g.w, g.h)) : (x, y) => [x, y];
  const depth = tilted ? Math.min(g.w, g.h) * 0.045 : 0;
  if (l.shadow) {
    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,.38)'; ctx.shadowBlur = Math.min(g.w, g.h) * 0.09 * scale; ctx.shadowOffsetY = Math.min(g.w, g.h) * 0.035 * scale;
    ctx.fillStyle = '#000'; outline(ctx, pr, g, depth); 
    if (g.base) roundRect(ctx, -g.sw / 2 - g.bezel, -g.h / 2, g.sw + 2 * g.bezel, g.h, g.radius);
    ctx.fill(); ctx.restore();
  }
  if (!tilted) { paintDevice(ctx, l, img, family, g, label); return; }
  // Gehäusekante aus gestapelten Umrissen, darüber die verzerrte Vorderseite
  const steps = Math.max(8, Math.ceil(depth * scale));
  for (let i = steps; i >= 0; i--) { outline(ctx, pr, g, (depth * i) / steps); ctx.fillStyle = i > steps * 0.8 || i < steps * 0.2 ? '#8b8f98' : '#5b5f68'; ctx.fill(); }
  const cw = Math.ceil(g.w * scale), ch = Math.ceil(g.h * scale), off = new OffscreenCanvas(cw, ch), o = off.getContext('2d', { willReadFrequently: quality === 'export' }); // Export rechnet auf der CPU
  o.imageSmoothingQuality = 'high'; o.translate(cw / 2, ch / 2); o.scale(cw / g.w, ch / g.h);
  paintDevice(o, l, img, family, g, label);
  ctx.save(); outline(ctx, pr, g, 0); ctx.clip();
  const n = quality === 'export' ? 28 : 10;
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const X = [(i * cw) / n, ((i + 1) * cw) / n], Y = [(j * ch) / n, ((j + 1) * ch) / n];
    const P = (a, b) => pr((X[a] / cw - 0.5) * g.w, (Y[b] / ch - 0.5) * g.h);
    triangle(ctx, off, [X[0], Y[0], X[1], Y[0], X[1], Y[1]], [P(0, 0), P(1, 0), P(1, 1)], 3 / scale);
    triangle(ctx, off, [X[0], Y[0], X[1], Y[1], X[0], Y[1]], [P(0, 0), P(1, 1), P(0, 1)], 3 / scale);
  }
  ctx.restore();
}

function drawLayer(ctx, l, project, W, H, o) {
  const w = l.w * W, h = l.h * H;
  ctx.save();
  ctx.translate((l.x + l.w / 2) * W, (l.y + l.h / 2) * H);
  ctx.rotate(((l.rot || 0) * Math.PI) / 180);
  if (l.type === 'text') drawText(ctx, l, textFor(l, project, o.locale), w, h, Math.sqrt(W * H) / 1000);
  else if (l.type === 'device') drawDevice(ctx, l, project, o.locale, o.family, w, h, o.scale, o.quality);
  else if (l.type === 'shape') {
    ctx.globalAlpha = l.opacity; ctx.fillStyle = l.color;
    if (l.shape === 'ellipse') { ctx.beginPath(); ctx.ellipse(0, 0, w / 2, h / 2, 0, 0, Math.PI * 2); } else roundRect(ctx, -w / 2, -h / 2, w, h, l.radius * Math.min(w, h));
    ctx.fill();
  } else if (l.type === 'image') {
    const img = image(l.asset);
    if (img) { const k = Math.min(w / img.naturalWidth, h / img.naturalHeight), iw = img.naturalWidth * k, ih = img.naturalHeight * k; ctx.globalAlpha = l.opacity; ctx.drawImage(img, -iw / 2, -ih / 2, iw, ih); }
  }
  ctx.restore();
}
// W/H: logische Zielgröße in Pixeln. scale: Canvas-Pixel pro logischem Pixel (Vorschau < 1).
export function drawScreen(ctx, project, index, W, H, { locale, family, scale = 1, quality = 'preview' }) {
  const s = project.screens[index], n = project.screens.length;
  ctx.setTransform(scale, 0, 0, scale, 0, 0);
  ctx.imageSmoothingQuality = 'high';
  if (s.bg) drawBackground(ctx, s.bg, 0, W, H, scale);
  else if (project.bg.pano) drawBackground(ctx, project.bg, -index * W, n * W, H, scale);
  else drawBackground(ctx, project.bg, 0, W, H, scale);
  project.screens.forEach((other, i) => {
    ctx.save(); ctx.translate((i - index) * W, 0);
    for (const l of other.layers) if (i === index || l.span) drawLayer(ctx, l, project, W, H, { locale, family, scale, quality });
    ctx.restore();
  });
}
