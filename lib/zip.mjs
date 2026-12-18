// Liest ZIP-Archive (unkomprimiert oder Deflate) mit Größengrenzen.
import { inflateRawSync } from 'node:zlib';
export function readZip(buf, maxTotal = 150 * 1024 * 1024) {
  const bad = () => new Error('Die Datei ist kein gültiges ZIP-Archiv.');
  let end = buf.length - 22; const stop = Math.max(0, end - 65536);
  while (end >= stop && buf.readUInt32LE(end) !== 0x06054b50) end--;
  if (end < stop || end < 0) throw bad();
  const n = buf.readUInt16LE(end + 10), files = new Map(); let p = buf.readUInt32LE(end + 16), total = 0;
  if (n > 5000) throw bad();
  for (let i = 0; i < n; i++) {
    if (p + 46 > buf.length || buf.readUInt32LE(p) !== 0x02014b50) throw bad();
    const flags = buf.readUInt16LE(p + 8), method = buf.readUInt16LE(p + 10), csize = buf.readUInt32LE(p + 20), size = buf.readUInt32LE(p + 24), nl = buf.readUInt16LE(p + 28), off = buf.readUInt32LE(p + 42);
    const name = buf.toString('utf8', p + 46, p + 46 + nl); p += 46 + nl + buf.readUInt16LE(p + 30) + buf.readUInt16LE(p + 32);
    if (name.endsWith('/')) continue;
    if (flags & 1 || (total += size) > maxTotal || off + 30 > buf.length) throw bad();
    const at = off + 30 + buf.readUInt16LE(off + 26) + buf.readUInt16LE(off + 28), raw = buf.subarray(at, at + csize);
    if (raw.length !== csize || (method !== 0 && method !== 8)) throw bad();
    files.set(name, () => { const d = method ? inflateRawSync(raw, { maxOutputLength: Math.max(1, size) }) : raw; if (d.length !== size) throw bad(); return d; });
  }
  return files;
}
