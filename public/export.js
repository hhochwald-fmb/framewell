// PNG ohne Alphakanal (von App Store Connect verlangt) und ZIP, ohne Bibliotheken.
const TABLE = Uint32Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n >>> 0; });
export function crc32(...parts) {
  let c = 0xffffffff;
  for (const p of parts) for (let i = 0; i < p.length; i++) c = TABLE[(c ^ p[i]) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
const ascii = (s) => Uint8Array.from(s, (c) => c.charCodeAt(0));
function concat(parts) {
  const out = new Uint8Array(parts.reduce((s, p) => s + p.length, 0)); let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}
function chunk(type, data) {
  const head = new Uint8Array(8), tail = new Uint8Array(4), t = ascii(type);
  new DataView(head.buffer).setUint32(0, data.length); head.set(t, 4);
  new DataView(tail.buffer).setUint32(0, crc32(t, data));
  return concat([head, data, tail]);
}
export async function encodePng(rgba, w, h) {
  const row = w * 3 + 1, raw = new Uint8Array(row * h);
  for (let y = 0; y < h; y++) {
    let o = y * row, i = y * w * 4, r = 0, g = 0, b = 0;
    raw[o++] = 1; // Filter "Sub"
    for (let x = 0; x < w; x++, i += 4) {
      raw[o++] = rgba[i] - r; raw[o++] = rgba[i + 1] - g; raw[o++] = rgba[i + 2] - b;
      r = rgba[i]; g = rgba[i + 1]; b = rgba[i + 2];
    }
  }
  const idat = new Uint8Array(await new Response(new Blob([raw]).stream().pipeThrough(new CompressionStream('deflate'))).arrayBuffer());
  const ihdr = new Uint8Array(13), v = new DataView(ihdr.buffer);
  v.setUint32(0, w); v.setUint32(4, h); ihdr[8] = 8; ihdr[9] = 2; // 8 Bit, RGB
  return concat([Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10), chunk('IHDR', ihdr), chunk('sRGB', Uint8Array.of(0)), chunk('IDAT', idat), chunk('IEND', new Uint8Array(0))]);
}
export function makeZip(files) {
  const parts = [], dir = []; let offset = 0;
  for (const { name, data } of files) {
    const n = new TextEncoder().encode(name), crc = crc32(data);
    const common = (v, o) => { v.setUint16(o, 20, true); v.setUint16(o + 2, 0x800, true); v.setUint16(o + 8, 0x21, true); v.setUint32(o + 10, crc, true); v.setUint32(o + 14, data.length, true); v.setUint32(o + 18, data.length, true); v.setUint16(o + 22, n.length, true); };
    const local = new Uint8Array(30), lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true); common(lv, 4);
    const cen = new Uint8Array(46), cv = new DataView(cen.buffer);
    cv.setUint32(0, 0x02014b50, true); cv.setUint16(4, 20, true); common(cv, 6); cv.setUint32(42, offset, true);
    parts.push(local, n, data); dir.push(cen, n); offset += 30 + n.length + data.length;
  }
  const size = dir.reduce((s, p) => s + p.length, 0), end = new Uint8Array(22), ev = new DataView(end.buffer);
  ev.setUint32(0, 0x06054b50, true); ev.setUint16(8, files.length, true); ev.setUint16(10, files.length, true); ev.setUint32(12, size, true); ev.setUint32(16, offset, true);
  return new Blob([...parts, ...dir, end], { type: 'application/zip' });
}
