import test from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../src/db.js';
import { appUrl, dbPath } from '../src/config.js';
import { checkPw, firstAdmin } from '../src/auth.js';
import { makeMailer } from '../src/mail.js';

test('no Railway exige volume e usa-o', () => {
  assert.throws(() => dbPath({ RAILWAY_PROJECT_ID: 'x', DB_PATH: '/data/estudio.db' }), /volume/);
  assert.equal(dbPath({ RAILWAY_PROJECT_ID: 'x', RAILWAY_VOLUME_MOUNT_PATH: '/data' }), '/data/estudio.db');
  assert.equal(appUrl({ RAILWAY_PUBLIC_DOMAIN: 'a.up.railway.app' }), 'https://a.up.railway.app');
  assert.equal(appUrl({ PORT: '3080' }), 'http://localhost:3080');
});
test('primeira administração é criada uma só vez', async () => {
  const db = openDb(':memory:');
  assert.equal(await firstAdmin(db, {}), false);
  await assert.rejects(firstAdmin(db, { ADMIN_EMAIL: 'a@x.pt', ADMIN_PASSWORD: 'curta' }));
  assert.equal(await firstAdmin(db, { ADMIN_EMAIL: 'A@x.pt', ADMIN_PASSWORD: 'segredo123' }), true);
  assert.equal(await firstAdmin(db, { ADMIN_EMAIL: 'b@x.pt', ADMIN_PASSWORD: 'segredo123' }), false);
  const u = db.prepare('SELECT * FROM users').all();
  assert.equal(u.length, 1);
  assert.ok(u[0].email === 'a@x.pt' && await checkPw('segredo123', u[0].pw));
});
test('Resend: pedido correto e falha sem derrubar a app', async (t) => {
  assert.throws(() => makeMailer({ RESEND_API_KEY: 'k' }), /MAIL_FROM/);
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (u, o) => { calls.push([u, o]); return new Response('nao', { status: calls.length === 1 ? 200 : 403 }); });
  t.mock.method(console, 'error', () => {});
  const m = makeMailer({ RESEND_API_KEY: 'k', MAIL_FROM: 'E <e@x.pt>' });
  await m({ name: 'Ana', email: 'ana@x.pt' }, 'Olá', 'Texto');
  await m({ name: 'Ana', email: 'ana@x.pt' }, 'Olá', 'Texto');
  assert.equal(calls[0][0], 'https://api.resend.com/emails');
  assert.equal(calls[0][1].headers.Authorization, 'Bearer k');
  assert.equal(JSON.parse(calls[0][1].body).to, 'ana@x.pt');
  assert.equal(console.error.mock.callCount(), 1);
});
