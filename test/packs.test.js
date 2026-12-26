import test from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../src/db.js';
import { makeApp } from '../src/app.js';
import { makeLogic } from '../src/logic.js';
import { hashPw } from '../src/auth.js';
import { addDays, addMin, monday, monthLater, now, today } from '../src/time.js';

async function setup() {
  const db = openDb(':memory:'), mails = [], L = makeLogic(db, (u, s, t) => mails.push([u.email, s, t])), pw = await hashPw('segredo123');
  const add = (n, role) => Number(L.run('INSERT INTO users (name,email,pw,role) VALUES (?,?,?,?)', n, `${n}@x.pt`, pw, role).lastInsertRowid);
  const ids = { admin: add('admin', 'admin'), prof: add('prof', 'professor'), a: add('a', 'aluno'), b: add('b', 'aluno') };
  // Aula às `time` do dia de hoje + n
  const cls = (n, { cap = 5, modality = 'pilates', format = 'grupo', time = '10:00' } = {}) => Number(L.run('INSERT INTO classes (modality,format,instructor_id,starts,ends,capacity) VALUES (?,?,?,?,?,?)',
    modality, format, ids.prof, `${addDays(today(), n)}T${time}`, addMin(`${addDays(today(), n)}T${time}`, 50), cap).lastInsertRowid);
  const plan = (f) => { L.savePlan({ name: 'P', kind: 'pack', credits: 3, days: 30, price: '30', ...f }); return L.one('SELECT max(id) id FROM plans').id; };
  const bk = (k, u = ids.a) => L.one('SELECT * FROM bookings WHERE class_id=? AND user_id=? ORDER BY id DESC', k, u);
  const pass = (u = ids.a) => L.passes('p.user_id=?', u)[0];
  const rule = (k, v) => L.run('UPDATE settings SET value=? WHERE key=?', v, k);
  return { db, L, mails, ids, cls, plan, bk, pass, rule, admin: { id: ids.admin, role: 'admin' } };
}
const past = (L, k) => L.run('UPDATE classes SET starts=?, ends=? WHERE id=?', addMin(now(), -90), addMin(now(), -40), k);

test('um mês acaba no dia certo', () => {
  assert.deepEqual(['2027-01-15', '2027-01-31', '2027-01-28', '2027-12-10', '2028-01-31'].map(monthLater), ['2027-02-14', '2027-02-28', '2027-02-27', '2028-01-09', '2028-02-29']);
});
test('pack: desconta ao marcar, devolve ao cancelar, esgota e respeita a obrigação', async () => {
  const { L, ids, cls, plan, bk, pass, rule } = await setup(), [k1, k2, k3] = [3, 4, 5].map((n) => cls(n));
  L.sell(ids.a, plan({ credits: 2 }), { method: 'mbway' });
  L.book(k1, ids.a); L.book(k2, ids.a);
  assert.deepEqual([pass().left, pass().state], [0, 'gasto']);
  L.book(k3, ids.a);
  assert.equal(bk(k3).pass_id, null, 'sem obrigação, marca à parte');
  L.cancelOwn(bk(k3).id, ids.a);
  rule('require_pass', '1');
  assert.throws(() => L.book(k3, ids.a), /Já usaste todas/);
  L.cancelOwn(bk(k1).id, ids.a);
  assert.equal(pass().left, 1);
  L.book(k3, ids.a);
  assert.equal(bk(k3).pass_id, pass().id);
  assert.throws(() => L.book(k3, ids.b), /Não tens um pack/);
  assert.equal(L.book(k3, ids.b, { byStaff: true }), 'confirmada', 'a equipa pode inscrever sem pack');
});
test('aula cancelada pelo estúdio devolve; falta conta conforme a regra', async () => {
  const { L, ids, cls, plan, bk, pass, rule, admin } = await setup(), k = cls(3), z = cls(4);
  L.sell(ids.a, plan({ days: 60 }), {});
  L.run('UPDATE passes SET starts=?', addDays(today(), -10));
  L.book(k, ids.a); L.book(z, ids.a);
  L.cancelClass(z, admin);
  assert.equal(pass().left, 2);
  past(L, k);
  L.staffAction(bk(k).id, admin, 'faltou');
  assert.equal(pass().left, 2);
  rule('no_show_charges', '0');
  assert.equal(pass().left, 3);
});
test('cada pack só paga as aulas que cobre, dentro da validade', async () => {
  const { L, ids, cls, plan } = await setup();
  L.sell(ids.a, plan({ modality: 'pilates', format: 'grupo', days: 10 }), {});
  const why = (k) => L.check(ids.a, L.one('SELECT * FROM classes WHERE id=?', k)).why;
  assert.equal(why(cls(9)), undefined);
  assert.match(why(cls(10)), /não está válido/);
  assert.match(why(cls(3, { modality: 'pt' })), /Não tens um pack/);
  assert.match(why(cls(3, { format: 'individual', cap: 1 })), /Não tens um pack/);
});
test('mensalidade: limite por semana, renovação sem dar a dobrar, e tem prioridade sobre o pack', async () => {
  const { L, ids, cls, plan, bk } = await setup(), toMon = (n) => Math.round((new Date(addDays(monday(today()), 7 * n)) - new Date(today())) / 864e5);
  const m = plan({ kind: 'mensal', weekly: '2', price: '65' });
  L.sell(ids.a, m, {});
  const w1 = [0, 1, 2].map((d) => cls(toMon(1) + d)), w2 = cls(toMon(2));
  L.book(w1[0], ids.a); L.book(w1[1], ids.a);
  assert.match(L.check(ids.a, L.one('SELECT * FROM classes WHERE id=?', w1[2])).why, /nessa semana/);
  L.sell(ids.a, plan({ credits: 5, days: 10 }), {});
  L.book(w2, ids.a);
  assert.equal(L.one('SELECT kind FROM passes WHERE id=?', bk(w2).pass_id).kind, 'mensal');
  L.book(w1[2], ids.a);
  assert.equal(L.one('SELECT kind FROM passes WHERE id=?', bk(w1[2]).pass_id).kind, 'pack', 'passado o limite, usa o pack');
  const first = L.passes(`p.user_id=? AND p.kind='mensal'`, ids.a)[0], r = L.sell(ids.a, m, {});
  assert.equal(r.from, addDays(first.ends, 1), 'a renovação começa quando a anterior acaba');
  // Semana em que uma mensalidade acaba e a outra começa: o limite é da semana, não de cada uma.
  L.run('UPDATE passes SET ends=? WHERE id=?', addDays(today(), toMon(1)), first.id);
  L.run(`UPDATE passes SET starts=? WHERE user_id=? AND kind='mensal' AND id<>?`, addDays(today(), toMon(1) + 1), ids.a, first.id);
  L.run(`UPDATE passes SET status='anulado' WHERE kind='pack'`);
  assert.match(L.check(ids.a, L.one('SELECT * FROM classes WHERE id=?', cls(toMon(1) + 4))).why, /nessa semana/);
});
test('lista de espera só desconta quando entra; sem pack obrigatório, passa ao seguinte', async () => {
  const { L, ids, cls, plan, bk, pass, rule } = await setup(), k = cls(5, { cap: 1, format: 'individual' }), other = cls(6);
  const c = Number(L.run(`INSERT INTO users (name,email,pw) VALUES ('c','c@x.pt','x')`).lastInsertRowid), one = plan({ credits: 1 });
  rule('require_pass', '1');
  for (const u of [ids.a, ids.b, c]) L.sell(u, one, {});
  L.book(k, ids.a); L.book(k, ids.b); L.book(k, c);
  assert.equal(pass(ids.b).left, 1);
  L.book(other, ids.b);
  L.cancelOwn(bk(k).id, ids.a);
  assert.deepEqual([bk(k, ids.b).status, bk(k, c).status], ['espera', 'confirmada']);
  assert.equal(pass(c).left, 0);
});
test('vender desconta as aulas já marcadas; editar e anular', async () => {
  const { L, ids, cls, plan, bk, pass } = await setup(), ks = [2, 3, 20].map((n) => cls(n));
  for (const k of ks) L.book(k, ids.a);
  assert.equal(L.sell(ids.a, plan({ days: 10 }), {}).n, 2);
  const id = pass().id;
  assert.throws(() => L.editPass(id, { ends: addDays(today(), 30), credits: '1' }), /Já foram usadas 2 aulas/);
  L.editPass(id, { ends: addDays(today(), 30), credits: '3', price: '27,50' });
  assert.equal(pass().price, 2750);
  assert.equal(bk(ks[2]).pass_id, id, 'mais validade apanha a aula seguinte');
  L.editPass(id, { ends: addDays(today(), 2), credits: '3' });
  assert.deepEqual([bk(ks[1]).pass_id, bk(ks[2]).pass_id], [null, null]);
  assert.equal(L.voidPass(id), 1);
  assert.deepEqual([bk(ks[0]).pass_id, bk(ks[0]).status], [null, 'confirmada'], 'mantém o lugar');
});
test('editar o que se vende não muda o que já foi comprado; só se apaga o que nunca foi vendido', async () => {
  const { L, ids, plan, pass } = await setup(), id = plan({ name: 'Pack 3' }), unused = plan({});
  L.sell(ids.a, id, {});
  L.savePlan({ name: 'Pack 5', kind: 'pack', credits: '5', days: '60', price: '45,50' }, id);
  assert.deepEqual([pass().name, pass().credits, pass().price], ['Pack 3', 3, 3000]);
  assert.equal(L.one('SELECT price FROM plans WHERE id=?', id).price, 4550);
  assert.throws(() => L.planAction(id, 'apagar'), /não dá para apagar/);
  L.planAction(unused, 'apagar');
  L.planAction(id, 'parar');
  assert.throws(() => L.ask(ids.b, id), /Escolhe um pack/);
  for (const [f, e] of [[{ price: '-5' }, /preço/], [{ price: '1e3' }, /preço/], [{ credits: '0' }, /quantas aulas/], [{ days: '' }, /validade/], [{ kind: 'x' }, /pack ou mensalidade/]]) assert.throws(() => plan(f), e);
});
test('dinheiro e avisos de fim', async () => {
  const { L, ids, plan, mails } = await setup(), id = plan({ price: '30' });
  L.sell(ids.a, id, { method: 'dinheiro' }); L.sell(ids.b, id, {});
  assert.deepEqual(L.money(), { received: 3000, owed: 3000 });
  assert.equal(L.warnPasses(), 0);
  L.run('UPDATE passes SET starts=?, ends=?', addDays(today(), -25), addDays(today(), 5));
  mails.length = 0;
  assert.equal(L.warnPasses(), 2);
  assert.match(mails[0][2], /3 aulas por usar/);
  assert.equal(L.warnPasses(), 0);
});
test('HTTP: pedir, ativar, editar e permissões', async (t) => {
  const { db, L, ids, cls, plan, pass } = await setup(), id = plan({ name: 'Pack <b>3</b>' }), k = cls(3);
  const srv = makeApp(db, () => {}).listen(0);
  t.after(() => srv.close());
  await new Promise((r) => srv.once('listening', r));
  const base = `http://localhost:${srv.address().port}`;
  const req = (p, body, cookie = '') => fetch(base + p, { redirect: 'manual', method: body ? 'POST' : 'GET', body: body && new URLSearchParams(body), headers: { cookie } });
  const enter = async (n) => (await req('/entrar', { email: `${n}@x.pt`, password: 'segredo123' })).headers.getSetCookie().find((c) => c.startsWith('sessao=')).split(';')[0];
  const text = async (p, c) => { const r = await req(p, null, c); assert.equal(r.status, 200, p); return r.text(); };
  const [a, b, prof, adm] = await Promise.all(['a', 'b', 'prof', 'admin'].map(enter));
  for (const c of [a, prof]) {
    assert.equal((await req('/admin/packs', null, c)).status, 403);
    for (const p of [`/equipa/alunos/${ids.a}/packs`, '/admin/packs/planos', `/admin/packs/planos/${id}`, `/admin/packs/planos/${id}/apagar`, '/admin/packs/regras', '/admin/packs/1/aceitar']) assert.equal((await req(p, { plan_id: id }, c)).status, 403, p);
  }
  await req('/admin/packs/regras', { require_pass: 'on', no_show_charges: 'on' }, adm);
  assert.match(await text(`/aulas/${k}`, a), /Não tens um pack/);
  assert.match(await text('/horario', a), /precisas de um pack/);
  await req('/packs/pedir', { plan_id: id }, a);
  await req('/packs/pedir', { plan_id: id }, a);
  assert.equal(L.passes('p.user_id=?', ids.a).length, 1, 'um pedido de cada vez');
  const ask = pass().id;
  await req(`/packs/${ask}/desistir`, {}, b);
  assert.equal(pass().state, 'pedido', 'ninguém mexe nos pedidos dos outros');
  assert.match(await text('/equipa', adm), /1 pedido de pack/);
  assert.ok((await text('/admin/packs', adm)).includes('Pack &#60;b&#62;3&#60;/b&#62;'));
  await req(`/admin/packs/${ask}/aceitar`, { method: 'mbway' }, adm);
  await req(`/admin/packs/${ask}/aceitar`, { method: 'mbway' }, adm);
  assert.deepEqual([pass().state, pass().paid_on], ['ativo', today()]);
  assert.match(await text(`/aulas/${k}`, a), /Desconta 1 aula/);
  await req(`/aulas/${k}/marcar`, {}, a);
  assert.match(await text(`/aulas/${k}`, a), /Descontada em/);
  await req(`/admin/packs/${ask}/editar`, { ends: pass().ends, credits: '8' }, adm);
  assert.equal(pass().left, 7);
  assert.match(await text('/packs', a), /de 8 aulas por usar/);
  await text('/inicio', a);
  assert.ok(!(await text('/packs', b)).includes('de 8 aulas'));
  const seenByProf = await text(`/equipa/alunos/${ids.a}`, prof);
  assert.ok(seenByProf.includes('7 de 8 aulas por usar') && !seenByProf.includes('€') && !seenByProf.includes('Editar'), 'o professor não vê valores');
  assert.ok((await text(`/equipa/alunos/${ids.a}`, adm)).includes('MB Way'));
  assert.equal(JSON.parse(await text('/perfil/dados.json', a)).packs[0].aulas_usadas, 1);
  const bad = await req('/admin/packs/planos', { name: 'Meu', kind: 'pack', credits: '4', days: '20', price: 'abc' }, adm);
  assert.equal(bad.status, 400);
  assert.match(await bad.text(), /value="Meu"/);
  await req(`/admin/packs/${ask}/pagar`, {}, adm);
  assert.equal(pass().paid_on, null);
  await req(`/admin/packs/${ask}/anular`, {}, adm);
  assert.equal(pass().state, 'anulado');
});
