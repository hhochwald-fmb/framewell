// Konten, Sitzungen, Einstellungen und Protokoll in einer Datei (accounts.json, nur für den Server lesbar).
import { promises as fs, statSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

export async function writeAtomic(file, data, mode = 0o644) {
  const tmp = `${file}.${randomUUID()}.tmp`;
  await fs.writeFile(tmp, data, { mode });
  await fs.rename(tmp, file);
}
export const DEFAULTS = {
  registration_enabled: true, allowed_email_domains: '', privacy_text: '', imprint_text: '', update_repo: 'hhochwald-fmb/framewell',
  mail: { transport: 'off', host: '', port: 587, security: 'starttls', user: '', pass: '', from: '', fromName: 'Framewell' },
};
const EMPTY = () => ({ users: [], sessions: {}, tokens: {}, assets: {}, audit: [], settings: {} });

export class Store {
  constructor(dir) { this.file = path.join(dir, 'accounts.json'); this.data = EMPTY(); this.mtime = 0; this.pending = 0; this.chain = Promise.resolve(); this.refresh(); }
  // Liest die Datei neu, wenn bin/admin.mjs sie geändert hat. Eine beschädigte Datei ist ein Fehler
  // und darf nie wie eine leere Installation wirken (sonst könnte sich jemand als Admin einrichten).
  refresh() {
    if (this.pending) return;
    let m;
    try { m = statSync(this.file).mtimeMs; } catch (e) { if (e.code === 'ENOENT' && !this.mtime) return; throw e; }
    if (m === this.mtime) return;
    this.data = { ...EMPTY(), ...JSON.parse(readFileSync(this.file, 'utf8')) };
    this.mtime = m;
  }
  save() {
    this.pending++;
    const run = this.chain.then(async () => {
      try { await writeAtomic(this.file, JSON.stringify(this.data), 0o600); this.mtime = statSync(this.file).mtimeMs; } finally { this.pending--; }
    });
    this.chain = run.catch(() => {});
    return run;
  }
  setting(key) { return this.data.settings[key] ?? DEFAULTS[key]; }
  get mail() { return { ...DEFAULTS.mail, ...this.data.settings.mail }; }
  log(actor, action, target = null, detail = '') {
    this.data.audit.push({ at: Date.now(), by: actor?.id || null, byName: actor?.name || 'System', action, target: target?.id || null, targetName: target?.email || '', detail });
    if (this.data.audit.length > 500) this.data.audit.splice(0, this.data.audit.length - 500);
  }
}
