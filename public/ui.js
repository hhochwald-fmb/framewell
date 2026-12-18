// Gemeinsame Bausteine der Oberfläche
export const app = document.getElementById('app');
export function h(tag, props = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (k === 'class') e.className = v;
    else if (k === 'style') Object.assign(e.style, v);
    else if (k in e) e[k] = v; else e.setAttribute(k, v);
  }
  e.append(...kids.flat(Infinity).filter((x) => x != null && x !== false));
  return e;
}
let toastTimer;
export function toast(msg) {
  const t = document.getElementById('toast'); t.textContent = msg; t.className = 'on';
  clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.className = ''; }, 4500);
}
export async function call(url, opt = {}) {
  const r = await fetch(url, opt);
  const body = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(body.error || `Fehler ${r.status}`);
  return body;
}
export const guard = (fn) => async (...a) => { try { return await fn(...a); } catch (e) { console.error(e); toast(e.message); } };
export function dialog(title, ...kids) {
  const d = h('dialog', { onclose: () => d.remove() }, h('h2', {}, title), ...kids);
  document.body.append(d); d.showModal(); return d;
}
