import test from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../src/db.js';
import { makeApp } from '../src/app.js';
import { makeLogic } from '../src/logic.js';
import { hashPw } from '../src/auth.js';
import { addDays, addMin, monday, now, today, wallToUtc } from '../src/time.js';
import { ics } from '../src/ics.js';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

async function setup() {
  const db = openDb(':memory:'), mails = [];
  const L = makeLogic(db, (u, s, t) => mails.push([u.email, s, t]));
  const pw = await hashPw('segredo123');
  const add = (n, role) => Number(L.run('INSERT INTO users (name,email,pw,role) VALUES (?,?,?,?)', n, `${n}@x.pt`, pw, role).lastInsertRowid);
  const ids = { admin: add('admin', 'admin'), prof: add('prof', 'professor'), prof2: add('prof2', 'professor'), a: add('a', 'aluno'), b: add('b', 'aluno'), c: add('c', 'aluno') };
  const cls = (min, cap = 1, o = {}) => Number(L.run('INSERT INTO classes (modality,format,instructor_id,starts,ends,capacity) VALUES (?,?,?,?,?,?)',
    o.modality || 'pilates', cap === 1 ? 'individual' : 'grupo', o.by || ids.prof, addMin(now(), min), addMin(now(), min + 50), cap).lastInsertRowid);
  const status = (id, u) => L.one('SELECT status FROM bookings WHERE class_id=? AND user_id=? ORDER BY id DESC', id, u)?.status;
  const bid = (id, u) => L.one('SELECT id FROM bookings WHERE class_id=? AND user_id=? ORDER BY id DESC', id, u).id;
  return { db, L, mails, ids, cls, status, bid, U: { prof: { id: ids.prof, role: 'professor' }, prof2: { id: ids.prof2, role: 'professor' } } };
}
const DAY = 1440;

test('individual aceita um aluno; o seguinte espera e é promovido', async () => {
  const { L, ids, cls, status, bid, mails } = await setup(), k = cls(3 * DAY);
  assert.equal(L.book(k, ids.a), 'confirmada');
  assert.equal(L.book(k, ids.b), 'espera');
  assert.throws(() => L.book(k, ids.a), /Já existe/);
  L.cancelOwn(bid(k, ids.a), ids.a);
  assert.equal(status(k, ids.b), 'confirmada');
  assert.equal(mails.at(-1)[1], 'Abriu uma vaga para ti');
});
test('prazo de cancelamento e reclamar vaga tardia', async () => {
  const { L, ids, cls, status, bid, U } = await setup(), k = cls(60);
  L.book(k, ids.a); L.book(k, ids.b);
  assert.throws(() => L.cancelOwn(bid(k, ids.a), ids.a), /12 horas/);
  L.staffAction(bid(k, ids.a), U.prof, 'recusar');
  assert.equal(status(k, ids.b), 'espera');
  assert.equal(L.book(k, ids.b), 'confirmada');
});
test('confirmação manual, sobreposição e permissões entre professores', async () => {
  const { L, ids, cls, status, bid, U } = await setup();
  L.run(`UPDATE settings SET value='0' WHERE key='auto_confirm'`);
  const k = cls(2 * DAY, 4), z = cls(2 * DAY + 10, 4, { by: ids.prof2, modality: 'pt' });
  assert.equal(L.book(k, ids.a), 'pendente');
  assert.throws(() => L.book(z, ids.a), /outra marcação/);
  assert.throws(() => L.staffAction(bid(k, ids.a), U.prof2, 'confirmar'), /próprias aulas/);
  L.staffAction(bid(k, ids.a), U.prof, 'confirmar');
  assert.equal(status(k, ids.a), 'confirmada');
  assert.throws(() => L.cancelOwn(bid(k, ids.a), ids.b), /não encontrada/);
});
test('treino realizado: só depois de começar; aluno só com a opção ligada', async () => {
  const { L, ids, cls, bid, U } = await setup(), k = cls(3 * DAY), id = (L.book(k, ids.a), bid(k, ids.a));
  assert.throws(() => L.staffAction(id, U.prof, 'realizada'), /ainda não começou/);
  L.run('UPDATE classes SET starts=?, ends=? WHERE id=?', addMin(now(), -60), addMin(now(), -10), k);
  assert.throws(() => L.markOwn(id, ids.a, true), /pelo estúdio/);
  L.run(`UPDATE settings SET value='1' WHERE key='student_marks'`);
  L.markOwn(id, ids.a, true);
  L.staffAction(id, U.prof, 'faltou');
  assert.throws(() => L.markOwn(id, ids.a, true), /já foi registada/);
});
test('séries: criação, conflito sem criar nada, cancelamento das seguintes', async () => {
  const { L, ids, U, mails } = await setup();
  const f = { modality: 'pt', format: 'individual', day: addDays(today(), 2), time: '09:00', duration: '60', slots: '3', weeks: '2', capacity: '9' };
  assert.equal(L.createClasses(f, U.prof), 6);
  const count = () => L.one('SELECT count(*) n, max(capacity) m FROM classes');
  assert.throws(() => L.createClasses({ ...f, time: '08:00', slots: '2' }, U.prof), /já tem uma aula/);
  assert.deepEqual({ ...count() }, { n: 6, m: 1 });
  const list = L.all('SELECT id FROM classes ORDER BY starts');
  L.book(list[3].id, ids.a);
  assert.equal(L.cancelClass(list[2].id, U.prof, true), 4);
  assert.equal(mails.at(-1)[1], 'Aula cancelada');
});
test('segunda-feira da semana', () => assert.equal(monday('2026-12-27'), '2026-12-21'));

async function serve(t, db, mailer) {
  const srv = makeApp(db, mailer).listen(0);
  t.after(() => srv.close());
  await new Promise((r) => srv.once('listening', r));
  const base = `http://localhost:${srv.address().port}`;
  const req = (p, body, cookie = '', h = {}) => fetch(base + p, { redirect: 'manual', method: body ? 'POST' : 'GET', body: body && new URLSearchParams(body), headers: { cookie, ...h } });
  const sess = (r) => r.headers.getSetCookie().find((c) => c.startsWith('sessao='))?.split(';')[0];
  const enter = async (n) => sess(await req('/entrar', { email: `${n}@x.pt`, password: 'segredo123' }));
  const text = async (p, cookie) => (await req(p, null, cookie)).text();
  return { base, req, sess, enter, text };
}

test('criar em vários dias da semana', async () => {
  const { L, U } = await setup(), mon = addDays(monday(today()), 7);
  // Começa numa quarta: a segunda dessa semana já passou, por isso são qua, seg, qua.
  const n = L.createClasses({ modality: 'pilates', format: 'grupo', title: ' Reformer ', day: addDays(mon, 2), time: '09:00', duration: '50', weeks: '2', capacity: '4', dias: ['0', '2'] }, U.prof);
  assert.equal(n, 3);
  assert.deepEqual(L.all('SELECT starts, title FROM classes ORDER BY starts').map((c) => [c.starts.slice(0, 10), c.title]),
    [[addDays(mon, 2), 'Reformer'], [addDays(mon, 7), 'Reformer'], [addDays(mon, 9), 'Reformer']]);
});
test('alterar aula: mais lotação promove quem espera; nunca abaixo dos inscritos', async () => {
  const { L, ids, cls, status, U } = await setup(), k = cls(3 * DAY, 2);
  L.book(k, ids.a); L.book(k, ids.b);
  assert.equal(L.book(k, ids.c), 'espera');
  assert.throws(() => L.editClass(k, U.prof2, { capacity: 5 }), /próprias aulas/);
  assert.throws(() => L.editClass(k, U.prof, { capacity: 1 }), /inscritos/);
  L.editClass(k, U.prof, { title: 'Mat', capacity: 3 });
  assert.equal(status(k, ids.c), 'confirmada');
});
test('marcar todos só mexe nas presenças por registar', async () => {
  const { L, ids, cls, bid, U } = await setup(), k = cls(3 * DAY, 3);
  for (const u of [ids.a, ids.b, ids.c]) L.book(k, u);
  assert.throws(() => L.markAll(k, U.prof), /ainda não começou/);
  L.run('UPDATE classes SET starts=?, ends=? WHERE id=?', addMin(now(), -60), addMin(now(), -10), k);
  L.staffAction(bid(k, ids.a), U.prof, 'faltou');
  assert.equal(L.markAll(k, U.prof), 2);
  assert.equal(L.one('SELECT attendance a FROM bookings WHERE id=?', bid(k, ids.a)).a, 'faltou');
});
test('apagar conta: liberta o lugar, anonimiza e mantém as presenças', async () => {
  const { L, ids, cls, status } = await setup(), k = cls(3 * DAY), old = cls(-DAY);
  L.run(`INSERT INTO bookings (class_id,user_id,status,attendance) VALUES (?,?,'confirmada','realizada')`, old, ids.a);
  L.book(k, ids.a); L.book(k, ids.b);
  L.deleteAccount(ids.a);
  assert.equal(status(k, ids.b), 'confirmada');
  const u = L.one('SELECT * FROM users WHERE id=?', ids.a);
  assert.deepEqual([u.name, u.email, u.phone, u.pw, u.deleted], ['Conta apagada', `apagada-${ids.a}`, '', '', 1]);
  assert.equal(L.one(`SELECT count(*) n FROM bookings WHERE user_id=? AND attendance='realizada'`, ids.a).n, 1);
  assert.throws(() => L.deleteAccount(ids.prof), /não pode ser apagada/);
});
test('lembretes: uma vez, só confirmadas, e respeita quem os desligou', async () => {
  const { L, ids, cls, mails } = await setup(), near = cls(4 * DAY, 3), far = cls(5 * DAY, 3);
  for (const u of [ids.a, ids.b]) { L.book(near, u); L.book(far, u); }
  // Passa o tempo: a primeira aula fica a 20 horas. Quem marca só agora não precisa de lembrete.
  L.run('UPDATE classes SET starts=?, ends=? WHERE id=?', addMin(now(), 1200), addMin(now(), 1250), near);
  L.book(near, ids.c);
  L.run('UPDATE users SET reminders=0 WHERE id=?', ids.b);
  mails.length = 0;
  assert.equal(L.dueReminders(), 1);
  assert.deepEqual(mails.map((m) => m.slice(0, 2)), [['a@x.pt', 'Lembrete da tua aula']]);
  assert.equal(L.dueReminders(), 0);
});
test('ficheiro de calendário: hora certa no inverno e no verão, texto protegido', () => {
  assert.equal(wallToUtc('2027-01-15T09:00').toISOString(), '2027-01-15T09:00:00.000Z');
  assert.equal(wallToUtc('2027-07-15T09:00').toISOString(), '2027-07-15T08:00:00.000Z');
  const f = ics({ id: 7, starts: '2027-07-15T09:00', ends: '2027-07-15T09:50', modality: 'pilates', format: 'grupo', title: 'Mat, nível 1', instructor: 'Zé' }, { studio: 'Estúdio', address: 'Rua A; Lisboa', url: 'https://x.pt/aulas/7' });
  assert.match(f, /DTSTART:20270715T080000Z\r\n/);
  assert.match(f, /Mat\\, nível 1/);
  assert.match(f, /LOCATION:Rua A\\; Lisboa/);
  assert.ok(f.split('\r\n').every((l) => Buffer.byteLength(l) <= 75));
});
test('uma base de dados da primeira versão é atualizada sem perder nada', () => {
  const file = join(mkdtempSync(join(tmpdir(), 'antiga-')), 'estudio.db'), old = new DatabaseSync(file);
  old.exec(`CREATE TABLE users (id INTEGER PRIMARY KEY, name TEXT NOT NULL, email TEXT NOT NULL UNIQUE, phone TEXT NOT NULL DEFAULT '', pw TEXT NOT NULL, role TEXT NOT NULL DEFAULT 'aluno', created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
    CREATE TABLE classes (id INTEGER PRIMARY KEY, modality TEXT NOT NULL, format TEXT NOT NULL, instructor_id INTEGER NOT NULL, starts TEXT NOT NULL, ends TEXT NOT NULL, capacity INTEGER NOT NULL, cancelled INTEGER NOT NULL DEFAULT 0, series TEXT);
    CREATE TABLE bookings (id INTEGER PRIMARY KEY, class_id INTEGER NOT NULL, user_id INTEGER NOT NULL, status TEXT NOT NULL, attendance TEXT, attendance_by TEXT, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
    CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    INSERT INTO settings VALUES ('cancel_hours','6'); INSERT INTO users (name,email,pw) VALUES ('Ana','ana@x.pt','x');
    INSERT INTO classes VALUES (1,'pt','individual',1,'2030-01-01T09:00','2030-01-01T10:00',1,0,NULL); INSERT INTO bookings (class_id,user_id,status) VALUES (1,1,'confirmada');`);
  old.close();
  openDb(file).close();
  const db = openDb(file), L = makeLogic(db, () => {});
  assert.equal(L.settings().cancelHours, 6);
  assert.equal(L.settings().theme, 'leve');
  assert.deepEqual({ ...L.one('SELECT u.name, u.reminders, u.deleted, c.title, b.reminded FROM bookings b JOIN users u ON u.id=b.user_id JOIN classes c ON c.id=b.class_id') }, { name: 'Ana', reminders: 1, deleted: 0, title: '', reminded: 0 });
  // Vinda da versão 9: o visual Core volta a Leve, mas outra cor escolhida pelo estúdio fica. Só acontece uma vez.
  for (const [before, visual, after] of [['core', '9', 'leve'], ['leve', '7', 'leve'], ['terra', '9', 'terra'], ['terra', '10', 'terra']]) {
    db.exec(`UPDATE settings SET value='${before}' WHERE key='theme'; UPDATE settings SET value='${visual}' WHERE key='visual'`);
    openDb(file).close();
    assert.equal(L.settings().theme, after);
  }
  db.close();
});

test('HTTP: registo, papéis, CSRF, escape e recuperação', async (t) => {
  const { db, L, ids, cls } = await setup(), sent = [];
  const { base, req, sess } = await serve(t, db, (u, s, x) => sent.push(x));
  const reg = await req('/registar', { name: '<script>x</script>', email: 'novo@x.pt', password: 'segredo123', role: 'admin', privacidade: 'on' });
  const cookie = sess(reg);
  assert.ok(cookie);
  assert.equal(L.one(`SELECT role FROM users WHERE email='novo@x.pt'`).role, 'aluno');
  for (const p of ['/equipa', '/equipa/alunos', '/admin']) assert.equal((await req(p, null, cookie)).status, 403);
  const k = cls(2 * DAY, 4);
  assert.equal((await req(`/aulas/${k}/marcar`, {}, cookie, { origin: 'https://mau.pt' })).status, 403);
  assert.equal((await req(`/aulas/${k}/marcar`, {}, cookie, { origin: base })).status, 303);
  assert.equal((await req('/horario', null, cookie)).status, 200);
  assert.equal((await req('/minhas', null, cookie)).status, 200);
  const adm = sess(await req('/entrar', { email: 'admin@x.pt', password: 'segredo123' }));
  const page = await (await req(`/equipa/aulas/${k}`, null, adm)).text();
  assert.ok(page.includes('&#60;script&#62;') && !page.includes('<script>'));
  for (const p of ['/equipa', '/equipa/nova', '/equipa/alunos', '/admin']) assert.equal((await req(p, null, adm)).status, 200);
  const p2 = sess(await req('/entrar', { email: 'prof2@x.pt', password: 'segredo123' }));
  assert.equal((await req(`/equipa/aulas/${k}`, null, p2)).status, 404);
  assert.equal((await req('/entrar', { email: 'admin@x.pt', password: 'errada' })).status, 401);
  await req('/recuperar', { email: 'novo@x.pt' });
  const token = sent.at(-1).match(/token=(\S+)/)[1];
  await req('/nova-palavra-passe', { token, password: 'outra-senha' });
  assert.equal(sess(await req('/horario', null, cookie)), undefined);
  assert.equal((await req('/horario', null, cookie)).status, 303);
  assert.ok(sess(await req('/entrar', { email: 'novo@x.pt', password: 'outra-senha' })));
  assert.equal(L.one('SELECT count(*) n FROM resets').n, 0);
});

test('HTTP: calendário só com aulas abertas, detalhe e ficheiro da aula', async (t) => {
  const { db, L, ids, cls } = await setup(), { req, enter, text } = await serve(t, db, () => {});
  const full = cls(2 * DAY), open = cls(4 * DAY, 3), gone = cls(6 * DAY, 3), past = cls(-60, 3);
  L.book(full, ids.b); L.book(open, ids.b);
  L.run('UPDATE classes SET cancelled=1 WHERE id=?', gone);
  L.run(`UPDATE users SET name='Beatriz Secreta' WHERE id=?`, ids.b);
  const day = (id) => L.one('SELECT starts FROM classes WHERE id=?', id).starts.slice(0, 10), a = await enter('a');
  const cal = await text('/horario', a);
  assert.match(cal, new RegExp(`dia=${day(open)}"[^>]*aria-current="date"`), 'abre no primeiro dia com vagas');
  assert.equal(cal.match(/class="cal"/g).length, 1);
  assert.ok(cal.includes(`href="/aulas/${open}"`));
  for (const id of [gone, past]) assert.ok(!(await text(`/horario?dia=${day(id)}`, a)).includes(`href="/aulas/${id}"`));
  assert.ok(!(await text('/horario?modalidade=pt', a)).includes(`/aulas/${open}`));
  for (const q of ['?mes=xx', '?dia=2026-99-99', '?modalidade=toString&tipo=__proto__', '?dia=a&dia=b']) assert.equal((await req(`/horario${q}`, null, a)).status, 200);
  const detail = await text(`/aulas/${open}`, a);
  assert.ok(detail.includes('Confirmar marcação') && !detail.includes('Beatriz'));
  assert.equal((await req(`/aulas/${open}/aula.ics`, null, a)).status, 404);
  assert.equal((await req(`/aulas/${open}/marcar`, {}, a)).headers.get('location'), `/aulas/${open}`);
  assert.match(await text(`/aulas/${open}/aula.ics`, a), /BEGIN:VEVENT/);
  await req(`/aulas/${full}/marcar`, {}, a);
  assert.match(await text(`/aulas/${full}`, a), /1\.º lugar na lista de espera/);
  assert.equal((await req('/aulas/999', null, a)).status, 404);
  assert.equal((await req(`/aulas/${open}`, null, await enter('prof'))).headers.get('location'), `/equipa/aulas/${open}`);
});
test('HTTP: perfil, dados e apagar conta', async (t) => {
  const { db, L, ids } = await setup(), { req, enter, text } = await serve(t, db, () => {});
  const a = await enter('a'), other = await enter('a'), user = () => L.one('SELECT * FROM users WHERE id=?', ids.a);
  await req('/perfil/dados', { name: 'Ana Nova', phone: '910000000', bio: 'x', role: 'admin' }, a);
  assert.deepEqual([user().name, user().phone, user().bio, user().reminders, user().role], ['Ana Nova', '910000000', '', 0, 'aluno']);
  await req('/perfil/email', { email: 'b@x.pt', atual: 'segredo123' }, a);
  await req('/perfil/email', { email: 'nova@x.pt', atual: 'errada' }, a);
  assert.equal(user().email, 'a@x.pt');
  await req('/perfil/email', { email: 'Nova@x.pt', atual: 'segredo123' }, a);
  assert.equal(user().email, 'nova@x.pt');
  const data = JSON.parse(await text('/perfil/dados.json', a));
  assert.equal(data.email, 'nova@x.pt');
  assert.ok(!JSON.stringify(data).includes(user().pw));
  L.run('INSERT INTO resets VALUES (?,?,?)', 'pedido-antigo', ids.a, Date.now() + 36e5);
  await req('/perfil/palavra-passe', { atual: 'segredo123', password: 'nova-segura' }, a);
  assert.equal(L.one('SELECT count(*) n FROM resets').n, 0, 'os links de recuperação já pedidos deixam de servir');
  assert.equal((await req('/perfil', null, a)).status, 200);
  assert.equal((await req('/perfil', null, other)).status, 303, 'as outras sessões terminam');
  await req('/perfil/apagar', { atual: 'segredo123' }, a);
  assert.equal(user().deleted, 0);
  await req('/perfil/apagar', { atual: 'nova-segura' }, a);
  assert.equal(user().deleted, 1);
  assert.equal((await req('/perfil', null, a)).status, 303);
  assert.equal((await req('/perfil/apagar', { atual: 'segredo123' }, await enter('admin'))).status, 403);
  assert.ok(!(await text('/equipa/alunos', await enter('admin'))).includes('Conta apagada'));
});
test('HTTP: link de palavra-passe só pela administração; registo exige a política', async (t) => {
  const { db, L, ids } = await setup(), { base, req, enter, text } = await serve(t, db, Object.assign(() => {}, { ready: false }));
  assert.equal((await req(`/equipa/alunos/${ids.a}/link`, {}, await enter('prof'))).status, 403);
  const adm = await enter('admin'), page = await (await req(`/equipa/alunos/${ids.a}/link`, {}, adm)).text();
  const link = page.match(/value="(http[^"]+token=[^"]+)"/)[1];
  assert.ok(link.startsWith(base));
  await req('/nova-palavra-passe', { token: link.split('token=')[1], password: 'escolhida-1' });
  assert.equal((await req('/entrar', { email: 'a@x.pt', password: 'escolhida-1' })).status, 303);
  assert.equal((await req(`/equipa/alunos/${ids.prof}/link`, {}, adm)).status, 404);
  assert.match(await text('/recuperar'), /Fala com o estúdio/);
  await req('/registar', { name: 'X', email: 'x@x.pt', password: 'segredo123' });
  assert.equal(L.one(`SELECT 1 x FROM users WHERE email='x@x.pt'`), undefined);
  await req('/admin/definicoes', { cancel_hours: '8', theme: 'terra', address: 'Rua <b>', nif: '123456789' }, adm);
  assert.equal(L.settings().theme, 'terra');
  await req('/admin/definicoes', { cancel_hours: '8', theme: 'x" onload="' }, adm);
  assert.equal(L.settings().theme, 'terra');
  const priv = await text('/privacidade');
  assert.ok(priv.includes('data-tema="terra"') && priv.includes('Rua &#60;b&#62;') && priv.includes('NIF 123456789'));
});
test('HTTP: tipo de conta no perfil, e só a administração o muda', async (t) => {
  const { db, L, ids, cls, bid } = await setup(), { req, enter, text } = await serve(t, db, () => {});
  const role = (id) => L.one('SELECT role FROM users WHERE id=?', id).role, a = await enter('a'), adm = await enter('admin');
  for (const [who, type] of [['a', 'cliente'], ['prof', 'instrutor'], ['admin', 'administração']]) assert.match(await text('/perfil', await enter(who)), new RegExp(`Conta de ${type}`));
  for (const who of [a, await enter('prof')]) assert.equal((await req(`/admin/contas/${ids.a}/tipo`, { tipo: 'admin' }, who)).status, 403);
  assert.match(await text(`/equipa/alunos/${ids.a}`, adm), /Mudar o tipo de conta/);
  assert.ok(!(await text(`/equipa/alunos/${ids.a}`, await enter('prof'))).includes('Mudar o tipo de conta'));
  await req(`/admin/contas/${ids.a}/tipo`, { tipo: 'dono' }, adm);
  assert.equal(role(ids.a), 'aluno');
  await req(`/admin/contas/${ids.a}/tipo`, { tipo: 'admin' }, adm);
  assert.equal(role(ids.a), 'admin');
  assert.equal((await req('/admin', null, a)).status, 200, 'vale logo, sem voltar a entrar');
  await req(`/admin/contas/${ids.admin}/tipo`, { tipo: 'aluno' }, adm);
  assert.equal(role(ids.admin), 'admin', 'ninguém muda o próprio tipo');
  const k = cls(3 * DAY, 4);
  L.book(k, ids.b);
  await req(`/admin/contas/${ids.b}/tipo`, { tipo: 'professor' }, adm);
  await req(`/admin/contas/${ids.prof}/tipo`, { tipo: 'aluno' }, adm);
  assert.deepEqual([role(ids.b), role(ids.prof)], ['aluno', 'professor'], 'com aulas marcadas não muda');
  L.cancelOwn(bid(k, ids.b), ids.b);
  await req(`/admin/contas/${ids.b}/tipo`, { tipo: 'professor' }, adm);
  await req(`/admin/contas/${ids.prof2}/tipo`, { tipo: 'aluno' }, adm);
  assert.deepEqual([role(ids.b), role(ids.prof2)], ['professor', 'aluno']);
});
