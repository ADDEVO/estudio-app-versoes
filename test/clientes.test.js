import test from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../src/db.js';
import { makeApp } from '../src/app.js';
import { makeLogic, smsText } from '../src/logic.js';
import { makeSms } from '../src/sms.js';
import { hashPw, normPhone } from '../src/auth.js';
import { addMin, now } from '../src/time.js';

async function setup(t, { url = 'https://aulas.x.pt', ready = true } = {}) {
  const old = process.env.APP_URL;
  process.env.APP_URL = url;
  const db = openDb(':memory:'), mails = [];
  const mailer = Object.assign((u, s, x, p) => mails.push({ to: u.email, s, x, p }), { ready });
  const L = makeLogic(db, mailer), pw = await hashPw('segredo123');
  const add = (n, role, phone = '') => Number(L.run('INSERT INTO users (name,email,phone,pw,role) VALUES (?,?,?,?,?)', n, `${n.toLowerCase()}@x.pt`, phone, pw, role).lastInsertRowid);
  const ids = { admin: add('Admin', 'admin'), prof: add('Prof', 'professor'), ana: add('Ana', 'aluno', '912 345 678'), rui: add('Rui', 'aluno') };
  const cls = (min, cap = 4) => Number(L.run(`INSERT INTO classes (modality,format,instructor_id,starts,ends,capacity) VALUES ('pilates','grupo',?,?,?,?)`,
    ids.prof, addMin(now(), min), addMin(now(), min + 50), cap).lastInsertRowid);
  const srv = makeApp(db, mailer).listen(0);
  t.after(() => { srv.close(); if (old === undefined) delete process.env.APP_URL; else process.env.APP_URL = old; });
  await new Promise((r) => srv.once('listening', r));
  const req = (p, body, cookie = '') => fetch(`http://localhost:${srv.address().port}${p}`, { redirect: 'manual', method: body ? 'POST' : 'GET', body: body && new URLSearchParams(body), headers: { cookie } });
  const sess = (r) => r.headers.getSetCookie().find((c) => c.startsWith('sessao='))?.split(';')[0];
  const flash = (r) => JSON.parse(Buffer.from(r.headers.getSetCookie().find((c) => c.startsWith('aviso=')).split(';')[0].slice(6), 'base64url')).text;
  const enter = async (n) => sess(await req('/entrar', { email: `${n}@x.pt`, password: 'segredo123' }));
  const text = async (p, c) => (await req(p, null, c)).text();
  const user = (e) => L.one('SELECT * FROM users WHERE email=?', e);
  return { db, L, mails, ids, cls, req, sess, flash, enter, text, user };
}
const DAY = 1440;

test('telemóveis: formatos aceites', () => {
  for (const p of ['912345678', '912 345 678', '+351912345678', '00351 912-345-678', '351912345678']) assert.equal(normPhone(p), '+351912345678');
  assert.equal(normPhone('+44 7911 123456'), '+447911123456');
  for (const p of ['', '12', '612345678', 'abc']) assert.equal(normPhone(p), '');
});

test('cliente novo: fica na aula, recebe um só email e cria a conta', async (t) => {
  const { L, mails, cls, req, sess, flash, enter, text, user } = await setup(t), k = cls(3 * DAY), adm = await enter('admin');
  const r = await req(`/equipa/aulas/${k}/novo`, { name: 'Zé <b>', email: 'Ze@x.pt', phone: '913000000' }, adm), z = user('ze@x.pt');
  assert.match(flash(r), new RegExp(`N\\.º ${z.id}\\) ficou na aula\\. Enviámos`));
  assert.equal(L.one('SELECT status FROM bookings WHERE user_id=?', z.id).status, 'confirmada');
  assert.deepEqual(mails.map((m) => [m.to, m.s]), [['ze@x.pt', 'Cria a tua conta']]);
  const day = L.one('SELECT starts FROM classes WHERE id=?', k).starts.slice(0, 10);
  assert.match(await text(`/equipa?dia=${day}`, adm), /<span class="sem-conta">Zé &#60;b&#62;/);
  // Sem palavra-passe não se entra, e registar com o mesmo email não dá acesso.
  assert.equal((await req('/entrar', { email: 'ze@x.pt', password: '' })).status, 401);
  const reg = await req('/registar', { name: 'Outro', email: 'ze@x.pt', password: 'intruso123', privacidade: 'on' });
  assert.equal(sess(reg), undefined);
  assert.deepEqual([user('ze@x.pt').name, user('ze@x.pt').pw], ['Zé <b>', '']);
  const link = mails.at(-1).x.match(/https:\/\/aulas\.x\.pt(\/nova-palavra-passe\?token=(\S+))/);
  assert.match(await text(link[1]), /política de privacidade/);
  assert.equal((await req('/nova-palavra-passe', { token: link[2], password: 'segredo123' })).status, 400);
  const done = await req('/nova-palavra-passe', { token: link[2], password: 'segredo123', privacidade: 'on' });
  assert.ok(sess(done) && user('ze@x.pt').privacy_at);
  assert.equal((await req('/inicio', null, sess(done))).status, 200);
  const agenda = await text(`/equipa?dia=${day}`, adm);
  assert.ok(agenda.includes('Zé &#60;b&#62;') && !/<span class="sem-conta">Zé/.test(agenda));
  assert.equal((await req('/nova-palavra-passe', { token: link[2], password: 'outra-vez-1', privacidade: 'on' })).headers.get('location'), '/recuperar');
});

test('quem já existe é associado, sem duplicar', async (t) => {
  const { L, ids, cls, req, flash, enter, text } = await setup(t), k = cls(3 * DAY), adm = await enter('admin'), n = () => L.one('SELECT count(*) n FROM users').n, before = n();
  assert.match(flash(await req(`/equipa/aulas/${k}/novo`, { name: 'Ana Maria', email: 'ANA@x.pt' }, adm)), /Já existia com este email: Ana \(N\.º 3\) ficou na aula/);
  assert.equal(L.one('SELECT user_id u FROM bookings WHERE class_id=?', k).u, ids.ana);
  const same = await req(`/equipa/aulas/${k}/novo`, { name: 'Filho', email: 'filho@x.pt', phone: '+351912345678' }, adm), page = await same.text();
  assert.equal(same.status, 400);
  assert.ok(page.includes('Ana (N.º 3) já tem este telemóvel') && page.includes('name="mesmo"') && page.includes('filho@x.pt'));
  assert.equal(n(), before);
  await req(`/equipa/aulas/${k}/novo`, { name: 'Filho', email: 'filho@x.pt', phone: '912345678', mesmo: '1' }, adm);
  assert.equal(n(), before + 1);
  assert.equal((await req(`/equipa/aulas/${k}/novo`, { name: 'P', email: 'prof@x.pt' }, adm)).status, 400);
  const found = async (q) => (await text(`/equipa/aulas/${k}?q=${encodeURIComponent(q)}`, adm)).split('</datalist>')[1];
  for (const q of ['rui', 'RUI@x.pt', String(ids.rui), `Rui (N.º ${ids.rui})`]) assert.match(await found(q), new RegExp(`name="user_id" value="${ids.rui}"`), q);
  assert.match(await found('912 345 678'), /Já está na aula/);
  assert.match(await found('Marta'), /<details open><summary>Associar novo cliente[\s\S]*value="Marta"/);
});

test('só a administração cria clientes; professor pode associar quem existe', async (t) => {
  const { L, ids, cls, req, enter, text, user } = await setup(t), k = cls(3 * DAY), prof = await enter('prof');
  for (const p of [`/equipa/aulas/${k}/novo`, '/equipa/alunos', `/equipa/alunos/${ids.ana}/dados`, `/equipa/alunos/${ids.ana}/apagar`, `/equipa/alunos/${ids.ana}/convite`])
    assert.equal((await req(p, { name: 'X', email: 'x@x.pt' }, prof)).status, 403);
  assert.ok(!(await text(`/equipa/aulas/${k}`, prof)).includes('Associar novo cliente'));
  await req(`/equipa/aulas/${k}/inscrever`, { user_id: ids.rui }, prof);
  assert.equal(L.one('SELECT count(*) n FROM bookings').n, 1);
  // Quem já tem conta trata dos próprios dados.
  const adm = await enter('admin');
  await req(`/equipa/alunos/${ids.ana}/dados`, { name: 'X', email: 'x@x.pt' }, adm);
  await req(`/equipa/alunos/${ids.ana}/apagar`, {}, adm);
  assert.equal(user('ana@x.pt').name, 'Ana');
});

test('corrigir o email anula o convite antigo; apagar liberta o lugar', async (t) => {
  const { L, cls, mails, req, enter, user } = await setup(t), k = cls(3 * DAY), adm = await enter('admin');
  await req(`/equipa/aulas/${k}/novo`, { name: 'Eva', email: 'errado@x.pt' }, adm);
  const id = user('errado@x.pt').id;
  await req(`/equipa/alunos/${id}/dados`, { name: 'Eva', email: 'eva@x.pt', phone: '' }, adm);
  assert.equal(L.one('SELECT count(*) n FROM resets').n, 0);
  assert.equal(user('eva@x.pt').invited_at, null);
  await req(`/equipa/alunos/${id}/convite`, {}, adm);
  assert.equal(mails.at(-1).to, 'eva@x.pt');
  // Os outros avisos levam-na a pedir o link, não a uma página onde não consegue entrar.
  const k2 = cls(5 * DAY);
  await req(`/equipa/aulas/${k2}/inscrever`, { user_id: id }, adm);
  assert.equal(mails.at(-1).p, '/recuperar');
  await req(`/equipa/alunos/${id}/apagar`, {}, adm);
  assert.equal(L.one(`SELECT count(*) n FROM bookings WHERE status='confirmada'`).n, 0);
});

test('sem endereço na internet não sai convite, mas a pessoa fica na aula', async (t) => {
  const { L, cls, mails, req, flash, enter, text, user } = await setup(t, { url: 'http://localhost:3080', ready: false }), k = cls(3 * DAY), adm = await enter('admin');
  assert.match(flash(await req(`/equipa/aulas/${k}/novo`, { name: 'Eva', email: 'eva@x.pt' }, adm)), /ficou na aula\. O convite por email não saiu/);
  assert.ok(!mails.some((m) => m.s === 'Cria a tua conta'));
  assert.equal(user('eva@x.pt').invited_at, null);
  assert.match(await text('/equipa/alunos?semconta=1', adm), /Eva/);
  assert.equal(L.one('SELECT count(*) n FROM bookings').n, 1);
});

test('SMS: 24 horas antes, uma vez, só a quem tem telemóvel', async (t) => {
  const { L, ids, cls } = await setup(t), k = cls(3 * DAY), out = [], send = async (to, x) => out.push([to, x]);
  for (const u of [ids.ana, ids.rui]) L.book(k, u);
  assert.equal(await L.dueSms(send, 'Estúdio Ação'), 0);
  L.run('UPDATE classes SET starts=?, ends=? WHERE id=?', addMin(now(), DAY), addMin(now(), DAY + 50), k);
  assert.equal(await L.dueSms(send, 'Estúdio Ação'), 1);
  assert.equal(out[0][0], '+351912345678');
  assert.match(out[0][1], /^Estudio Acao: lembrete da tua aula de Pilates/);
  assert.equal(await L.dueSms(send, 'x'), 0);
  // Acrescentado o número, ainda sai. Um envio falhado fica assinalado e não se repete.
  L.run(`UPDATE users SET phone='913333333' WHERE id=?`, ids.rui);
  t.mock.method(console, 'error', () => {});
  await L.dueSms(async () => { throw new Error('sem saldo'); }, 'x');
  assert.equal(L.one('SELECT sms FROM bookings WHERE user_id=?', ids.rui).sms, 'falhou');
  assert.equal(await L.dueSms(send, 'x'), 0);
  // Inscrito em cima da hora: acabou de combinar, não recebe.
  const near = cls(120); L.book(near, ids.ana);
  assert.equal(await L.dueSms(send, 'x'), 0);
});
test('SMS: cabe numa mensagem e o pedido à Twilio está certo', async (t) => {
  const c = { title: 'Reabilitação e mobilidade avançada para todos os níveis', starts: '2027-02-24T18:30', modality: 'pilates', format: 'grupo' };
  const x = smsText(c, 'Estúdio de Pilates e Treino da Ana Maria', '210 000 000');
  assert.ok(x.length <= 160 && /^[\x20-\x7e]+$/.test(x) && x.includes('18:30'));
  assert.equal(makeSms({}), null);
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (u, o) => { calls.push([u, o]); return new Response('{"code":21211}', { status: calls.length === 1 ? 201 : 400 }); });
  const send = makeSms({ TWILIO_ACCOUNT_SID: 'AC1', TWILIO_AUTH_TOKEN: 't', STUDIO_NAME: 'PILATES SOL' });
  await send('+351912345678', 'Olá');
  assert.equal(calls[0][0], 'https://api.twilio.com/2010-04-01/Accounts/AC1/Messages.json');
  assert.deepEqual(Object.fromEntries(calls[0][1].body), { To: '+351912345678', From: 'PILATES SOL', Body: 'Olá' });
  await assert.rejects(send('+351912345678', 'Olá'), /400, código 21211/);
});
