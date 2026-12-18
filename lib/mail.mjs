// Kleiner SMTP-Client (TLS oder STARTTLS, AUTH PLAIN/LOGIN) für kurze Textmails.
import net from 'node:net';
import tls from 'node:tls';
import { randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';

const clean = (s) => String(s).replace(/[\r\n]+/g, ' ').trim();
const word = (s) => (/^[\x20-\x7e]*$/.test(s) ? `"${s.replace(/["\\]/g, '')}"` : `=?UTF-8?B?${Buffer.from(s).toString('base64')}?=`);
const subjectLine = (s) => (/^[\x20-\x7e]*$/.test(s) ? s : (s.match(/.{1,20}/gu) || []).map((p) => `=?UTF-8?B?${Buffer.from(p).toString('base64')}?=`).join('\r\n '));
const address = (s) => { const a = clean(s); if (!/^[^\s<>@"]+@[^\s<>@"]+$/.test(a)) throw new Error('Ungültige Mailadresse.'); return a; };

export function buildMessage(cfg, to, subject, text) {
  const from = address(cfg.from), body = Buffer.from(text.replace(/\r?\n/g, '\r\n')).toString('base64').replace(/.{76}/g, '$&\r\n');
  return [`From: ${word(clean(cfg.fromName || 'Framewell'))} <${from}>`, `To: <${address(to)}>`, `Subject: ${subjectLine(clean(subject))}`, `Date: ${new Date().toUTCString().replace('GMT', '+0000')}`,
    `Message-ID: <${randomUUID()}@${from.split('@')[1]}>`, 'Auto-Submitted: auto-generated', 'MIME-Version: 1.0', 'Content-Type: text/plain; charset=utf-8', 'Content-Transfer-Encoding: base64', '', body, ''].join('\r\n');
}
function talker(socket) {
  let buf = '', lines = [], waiting = null, failed = null;
  const fail = (e) => { failed = e; waiting?.reject(e); waiting = null; };
  const onData = (d) => {
    buf += d.toString('utf8');
    if (buf.length > 65536) { socket.destroy(); fail(new Error('Unerwartete Antwort des Mailservers.')); return; }
    for (let i = buf.indexOf('\n'); i >= 0; i = buf.indexOf('\n')) {
      const line = buf.slice(0, i).trimEnd(); buf = buf.slice(i + 1); lines.push(line);
      if (/^\d{3}( |$)/.test(line)) { const r = { code: Number(line.slice(0, 3)), text: lines.join('\n') }; lines = []; const w = waiting; waiting = null; w?.resolve(r); }
    }
  };
  const onError = (e) => fail(e), onClose = () => fail(new Error('Der Mailserver hat die Verbindung beendet.')), onTimeout = () => { socket.destroy(); fail(new Error('Der Mailserver antwortet nicht.')); };
  socket.on('data', onData); socket.on('error', onError); socket.on('close', onClose); socket.setTimeout(15000, onTimeout);
  const reply = () => new Promise((resolve, reject) => { if (failed) reject(failed); else waiting = { resolve, reject }; });
  return {
    async cmd(line, ok, what) {
      const r = reply(); if (line !== null) socket.write(`${line}\r\n`);
      const a = await r; if (!ok.includes(a.code)) throw new Error(`Mailserver: ${what} fehlgeschlagen (${a.text.split('\n').pop().slice(0, 200)})`);
      return a.text;
    },
    // Vor STARTTLS empfangene Restdaten verwerfen wäre unsicher: dann lieber abbrechen.
    detach() { if (buf || lines.length) throw new Error('Unerwartete Daten vor STARTTLS.'); for (const [n, f] of [['data', onData], ['error', onError], ['close', onClose], ['timeout', onTimeout]]) socket.off(n, f); },
  };
}
const connected = (s, ev) => new Promise((ok, no) => { s.once(ev, ok); s.once('error', no); s.setTimeout(15000, () => s.destroy(new Error('Der Mailserver ist nicht erreichbar.'))); });
export async function smtpSend(cfg, to, message) {
  const name = 'framewell.local', opt = { host: cfg.host, port: Number(cfg.port), servername: net.isIP(cfg.host) ? undefined : cfg.host };
  let s = cfg.security === 'tls' ? tls.connect(opt) : net.connect(opt);
  try {
    await connected(s, cfg.security === 'tls' ? 'secureConnect' : 'connect');
    let t = talker(s);
    await t.cmd(null, [220], 'Begrüßung');
    await t.cmd(`EHLO ${name}`, [250], 'EHLO');
    if (cfg.security === 'starttls') {
      await t.cmd('STARTTLS', [220], 'STARTTLS'); t.detach();
      s = tls.connect({ socket: s, servername: opt.servername }); await connected(s, 'secureConnect');
      t = talker(s); await t.cmd(`EHLO ${name}`, [250], 'EHLO');
    }
    if (cfg.user) {
      await t.cmd('AUTH LOGIN', [334], 'Anmeldung'); await t.cmd(Buffer.from(cfg.user).toString('base64'), [334], 'Anmeldung'); await t.cmd(Buffer.from(cfg.pass).toString('base64'), [235], 'Anmeldung');
    }
    await t.cmd(`MAIL FROM:<${address(cfg.from)}>`, [250], 'Absender'); await t.cmd(`RCPT TO:<${address(to)}>`, [250, 251], 'Empfänger');
    await t.cmd('DATA', [354], 'DATA'); await t.cmd(`${message.replace(/^\./gm, '..')}\r\n.`, [250], 'Versand');
    s.write('QUIT\r\n');
  } finally { s.end(); setTimeout(() => s.destroy(), 1000).unref(); }
}
export async function sendMail(cfg, dataDir, to, subject, text) {
  if (cfg.transport === 'off') return false;
  if (cfg.transport === 'log') { await fs.appendFile(path.join(dataDir, 'mail.log'), `${JSON.stringify({ to, subject, text })}\n`, { mode: 0o600 }); return true; }
  await smtpSend(cfg, to, buildMessage(cfg, to, subject, text));
  return true;
}
