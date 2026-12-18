// Notfall: Link zum Zurücksetzen eines Passworts ausgeben, z. B. wenn der einzige Admin seins vergessen hat.
//   docker compose exec framewell node bin/admin.mjs mail@example.org
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Store } from '../lib/store.mjs';
import { Accounts } from '../lib/accounts.mjs';
const dir = process.env.DATA_DIR || path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'data');
const store = new Store(dir), accounts = new Accounts(store, dir, process.env.BASE_URL || 'http://localhost:8095');
const u = accounts.byEmail(process.argv[2] || '');
if (!u || u.status !== 'active') { console.error('Kein aktives Konto mit dieser Adresse. Aufruf: node bin/admin.mjs mail@example.org'); process.exit(1); }
const link = accounts.link('reset', accounts.token(u.id, 'reset'));
store.log(null, 'Passwort-Link auf der Kommandozeile erstellt', u); await store.save();
console.log(`Link für ${u.email} (1 Stunde gültig):\n${link}`);
