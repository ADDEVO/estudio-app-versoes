// Versão 4: planos que se renovam, clientes ativos, aulas fixas, mudar aulas e instrutores.
import test from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../src/db.js';
import { makeApp } from '../src/app.js';
import { makeLogic } from '../src/logic.js';
import { hashPw } from '../src/auth.js';
import { addDays, addMonths, hour, monday, monthEnd, today } from '../src/time.js';

const pw = await hashPw('segredo123');
function setup() {
  const db = openDb(':memory:'), mails = [];
  const mailer = Object.assign((u, s, x, p) => mails.push({ to: u.email, s, x, p }), { ready: true });
  const L = makeLogic(db, mailer);
  const add = (n, role) => Number(L.run('INSERT INTO users (name,email,pw,role) VALUES (?,?,?,?)', n, `${n.toLowerCase()}@x.pt`, pw, role).lastInsertRowid);
  const ids = { admin: add('Admin', 'admin'), prof: add('Prof', 'professor'), outro: add('Outro', 'professor'), ana: add('Ana', 'aluno'), rui: add('Rui', 'aluno'), eva: add('Eva', 'aluno') };
  const user = (id) => L.one('SELECT * FROM users WHERE id=?', id), admin = user(ids.admin);
  // Uma aula fixa a partir da próxima segunda-feira. Devolve as aulas criadas.
  const next = addDays(monday(today()), 7);
  const fixed = (o = {}) => {
    const from = L.one('SELECT coalesce(max(id),0) id FROM classes').id;
    L.createClasses({ day: next, time: '10:00', duration: 50, modality: 'pilates', format: 'grupo', capacity: 2, instructor_id: ids.prof, sempre: '1', ...o }, admin);
    return L.all('SELECT * FROM classes WHERE id>? ORDER BY starts', from);
  };
  const cls = (id) => L.one('SELECT * FROM classes WHERE id=?', id);
  const inside = (userId, status = 'confirmada') => L.one(`SELECT count(*) n FROM bookings b JOIN classes c ON c.id=b.class_id WHERE b.user_id=? AND b.status=? AND c.cancelled=0`, userId, status).n;
  return { db, L, mails, ids, user, admin, next, fixed, cls, inside };
}
const month = today().slice(0, 7), first = `${month}-01`;
const months = (L, id) => L.all(`SELECT * FROM passes WHERE user_id=? AND month IS NOT NULL ORDER BY starts`, id);

test('plano: pessoas, regras, preço de cada pessoa e renovação no início do mês', () => {
  const { L, ids, user } = setup();
  L.savePlan({ name: 'Plano 3', kind: 'mensal', price: '60', people: '3', rules: 'Pagar até dia 8.' });
  assert.throws(() => L.savePlan({ name: 'X', kind: 'mensal', price: '60', people: '0' }), /pessoas por aula/);
  L.setPlan(ids.ana, { plan_id: 1, price: '50', starts: first, first_price: '20', method: 'dinheiro' });
  L.setPlan(ids.rui, { plan_id: 1, starts: first });
  let [a] = months(L, ids.ana), [r] = months(L, ids.rui);
  assert.deepEqual([a.price, a.ends, a.people, a.rules, !!a.paid_on], [2000, monthEnd(first), 3, 'Pagar até dia 8.', true]);
  assert.deepEqual([r.price, r.paid_on], [6000, null]);
  // Até ao dia 24 não cria nada; a partir de 25 cria o mês seguinte, uma só vez.
  assert.equal(L.renewMonths(`${month}-20`), 0);
  assert.equal(L.renewMonths(`${month}-25`), 2);
  assert.equal(L.renewMonths(`${month}-28`), 0);
  a = months(L, ids.ana)[1];
  assert.deepEqual([a.month, a.starts, a.price, a.paid_on], [addMonths(month, 1), `${addMonths(month, 1)}-01`, 5000, null]);
  // O preço novo não mexe no que já foi pago.
  L.setPrice(ids.ana, '45');
  assert.deepEqual(months(L, ids.ana).map((p) => p.price), [2000, 4500]);
  assert.equal(user(ids.ana).plan_price, 4500);
  assert.throws(() => L.planAction(1, 'apagar'), /Já houve clientes/);
  L.endPlan(ids.ana);
  assert.equal(months(L, ids.ana).length, 1);
  assert.equal(L.renewMonths(`${addMonths(month, 1)}-01`), 0);
});

test('plano para N pessoas só serve em aulas desse tamanho', () => {
  const { L, ids, fixed } = setup();
  L.savePlan({ name: 'Plano 3', kind: 'mensal', price: '60', people: '3' });
  L.setPlan(ids.ana, { plan_id: 1, starts: first });
  L.renewMonths(`${month}-25`);
  const small = fixed({ capacity: 3 })[0], big = fixed({ capacity: 6, time: '12:00' })[0];
  assert.ok(L.check(ids.ana, small).pass);
  assert.ok(L.check(ids.ana, big).why);
});

test('cliente não ativo: sai das aulas, não marca, não paga e pode voltar', () => {
  const { L, ids, fixed, inside, user } = setup(), list = fixed();
  L.savePlan({ name: 'Livre', kind: 'mensal', price: '90' });
  L.setPlan(ids.ana, { plan_id: 1, starts: first, method: 'mbway' });
  L.renewMonths(`${month}-25`);
  L.bookWeekly(list[0].id, ids.ana);
  assert.equal(L.setActive(ids.ana, false), list.length);
  assert.equal(inside(ids.ana), 0);
  assert.equal(L.one('SELECT count(*) n FROM weekly_people').n, 0);
  assert.throws(() => L.book(list[0].id, ids.ana), /em pausa/);
  assert.throws(() => L.book(list[0].id, ids.ana, { byStaff: true }), /não está ativo/);
  assert.equal(L.renewMonths(`${month}-28`), 0);
  assert.equal(months(L, ids.ana).length, 1);
  L.setActive(ids.ana, true);
  assert.equal(user(ids.ana).active, 1);
  L.renewMonths(`${month}-10`);
  const back = months(L, ids.ana);
  assert.deepEqual([back.length, back[0].ends], [1, monthEnd(first)], 'o mês já pago não é cobrado outra vez');
  assert.equal(L.book(list[0].id, ids.ana), 'confirmada');
});

test('aula fixa: repete-se sem fim e leva as pessoas', () => {
  const { L, mails, ids, fixed, inside } = setup(), list = fixed();
  assert.ok(list.length >= 11);
  assert.ok(list.every((c, i) => i === 0 || c.starts === `${addDays(list[0].starts.slice(0, 10), 7 * i)}T10:00`));
  assert.equal(L.bookWeekly(list[0].id, ids.ana).booked, list.length);
  assert.equal(mails.filter((m) => m.to === 'ana@x.pt').length, 1, 'um só email');
  L.bookWeekly(list[0].id, ids.rui);
  assert.equal(L.bookWeekly(list[0].id, ids.eva).waiting, list.length);
  // Criar as semanas seguintes leva quem tem lugar fixo.
  const last = list.at(-1);
  L.run('DELETE FROM bookings WHERE class_id=?', last.id); L.run('DELETE FROM classes WHERE id=?', last.id);
  L.run('UPDATE weekly SET next=?', last.starts.slice(0, 10));
  assert.equal(L.extendAll(), 1);
  assert.equal(L.extendAll(), 0);
  assert.equal(inside(ids.ana), list.length);
  assert.equal(inside(ids.eva, 'espera'), list.length);
  // Quem sai de todas dá o lugar a quem estava à espera.
  const b = L.one('SELECT id FROM bookings WHERE class_id=? AND user_id=?', list[2].id, ids.ana);
  L.staffAction(b.id, L.one('SELECT * FROM users WHERE id=?', ids.prof), 'sair');
  assert.deepEqual([inside(ids.ana), inside(ids.eva)], [2, list.length - 2]);
});

test('mudar uma aula: só essa semana ou todas as seguintes, sem conflitos', () => {
  const { L, mails, ids, user, admin, next, fixed, cls } = setup(), list = fixed();
  L.bookWeekly(list[0].id, ids.ana);
  mails.length = 0;
  assert.equal(L.moveClass(list[1].id, admin, { day: addDays(next, 9), time: '11:30' }), 1);
  assert.deepEqual([cls(list[1].id).starts, cls(list[1].id).ends, cls(list[2].id).starts], [`${addDays(next, 9)}T11:30`, `${addDays(next, 9)}T12:20`, list[2].starts]);
  assert.equal(mails.length, 1);
  // Todas: a semana já mudada à mão fica como está.
  const n = L.moveClass(list[2].id, admin, { day: addDays(next, 15), time: '09:00', todas: '1' });
  assert.equal(n, list.length - 2);
  assert.equal(mails.length, 2, 'um só email para todas as semanas');
  assert.equal(cls(list[3].id).starts, `${addDays(next, 22)}T09:00`);
  assert.equal(cls(list[0].id).starts, list[0].starts);
  assert.equal(L.one('SELECT time FROM weekly').time, '09:00');
  assert.equal(L.one(`SELECT count(*) n FROM bookings WHERE user_id=? AND status='confirmada'`, ids.ana).n, list.length);
  // Conflitos: o instrutor ou uma pessoa já ocupados. Nada muda.
  const other = fixed({ time: '15:00', instructor_id: ids.outro });
  L.bookWeekly(other[0].id, ids.ana);
  assert.throws(() => L.moveClass(list[0].id, admin, { day: next, time: '15:20' }), /Ana já tem outra aula/);
  const same = fixed({ time: '17:00' });
  assert.throws(() => L.moveClass(same[0].id, admin, { day: next, time: '10:30' }), /instrutor já tem outra aula/);
  assert.throws(() => L.moveClass(list[0].id, admin, { day: addDays(today(), -1), time: '10:00' }), /no futuro/);
  assert.throws(() => L.moveClass(list[0].id, admin, { day: 'x', time: '10:00' }), /Indica o dia/);
  assert.throws(() => L.moveClass(list[0].id, user(ids.outro), { day: next, time: '18:00' }));
  assert.equal(hour(cls(list[0].id).starts), '10:00');
});

test('cancelar a partir de uma semana termina a aula fixa', () => {
  const { L, mails, ids, admin, fixed, inside } = setup(), list = fixed();
  L.bookWeekly(list[0].id, ids.ana);
  mails.length = 0;
  L.cancelClass(list[3].id, admin, true);
  assert.deepEqual([inside(ids.ana), mails.length, L.extendAll()], [3, 1, 0]);
  assert.equal(L.weeklyOf(list[0]), undefined);
});

test('páginas: calendário, permissões, clientes e perfil', async (t) => {
  const { db, L, ids, next, fixed, cls } = setup(), list = fixed(), other = fixed({ instructor_id: ids.outro, title: 'Funcional' });
  const srv = makeApp(db, Object.assign(() => {}, { ready: false })).listen(0);
  t.after(() => srv.close());
  await new Promise((r) => srv.once('listening', r));
  const req = (p, body, cookie = '') => fetch(`http://localhost:${srv.address().port}${p}`, { redirect: 'manual', method: body ? 'POST' : 'GET', body: body && new URLSearchParams(body), headers: { cookie } });
  const enter = async (n) => (await req('/entrar', { email: `${n}@x.pt`, password: 'segredo123' })).headers.getSetCookie().find((c) => c.startsWith('sessao=')).split(';')[0];
  const page = async (p, c) => (await req(p, null, c)).text();
  const [adm, prof, ana] = [await enter('admin'), await enter('prof'), await enter('ana')];
  const week = `/equipa/semana?dia=${next}`;

  assert.equal((await req('/', null, adm)).headers.get('location'), '/equipa/semana');
  assert.match(await page(week, adm), /Funcional/);
  assert.doesNotMatch(await page(`${week}&instrutor=${ids.prof}`, adm), /Funcional/);
  // O instrutor vê só as suas aulas, mesmo que mexa no endereço.
  assert.doesNotMatch(await page(`${week}&instrutor=${ids.outro}`, prof), /Funcional/);
  assert.equal((await req('/equipa/semana', null, ana)).status, 403);
  await req(`/equipa/aulas/${other[0].id}/mover`, { day: next, time: '08:00' }, prof);
  assert.equal(cls(other[0].id).starts, other[0].starts);
  const r = await req(`/equipa/aulas/${list[0].id}/mover`, { day: addDays(next, 1), time: '08:00', volta: 'semana', vista: next }, prof);
  assert.equal(r.headers.get('location'), `/equipa/semana?dia=${addDays(next, 1)}`);
  assert.equal(cls(list[0].id).starts, `${addDays(next, 1)}T08:00`);

  // Associar com lugar fixo, a partir da página da aula.
  await req(`/equipa/aulas/${list[1].id}/inscrever`, { user_id: ids.ana, todas: '1' }, adm);
  assert.equal(L.one('SELECT count(*) n FROM weekly_people WHERE user_id=?', ids.ana).n, 1);
  assert.match(await page(`/equipa/aulas/${list[1].id}`, adm), /Retirar de todas/);

  await req('/admin/packs/planos', { name: 'Plano 3 pessoas', kind: 'mensal', price: '60', people: '3', rules: '<b>Pagar</b> até dia 8.' }, adm);
  await req(`/equipa/alunos/${ids.ana}/plano`, { plan_id: '1', price: '52,50', starts: first }, adm);
  const mine = await page('/perfil', ana);
  for (const x of [/Plano 3 pessoas/, /52,50/, /&(lt|#60);b&(gt|#62);Pagar/, /Por pagar/, /Renova-se no dia 1/]) assert.match(mine, x);
  // O instrutor vê o plano mas não o preço, e não o pode mudar.
  const seen = await page(`/equipa/alunos/${ids.ana}`, prof);
  assert.match(seen, /Plano 3 pessoas/);
  assert.doesNotMatch(seen + await page('/equipa/alunos', prof), /52,50|Por pagar/);
  for (const [p, b] of [['preco', { price: '1' }], ['estado', { ativo: '0' }], ['plano', { plan_id: '1' }], ['fim-do-plano', {}]]) assert.equal((await req(`/equipa/alunos/${ids.ana}/${p}`, b, prof)).status, 403);
  assert.equal((await req('/admin/instrutores', null, prof)).status, 403);

  await req(`/equipa/alunos/${ids.rui}/estado`, { ativo: '0' }, adm);
  assert.doesNotMatch(await page('/equipa/alunos', adm), /<b>Rui/);
  assert.match(await page('/equipa/alunos?ver=inativos', adm), /<b>Rui/);
  await req('/admin/professores', { name: 'Novo Instrutor', email: 'novo@x.pt', password: 'segredo123' }, adm);
  assert.match(await page('/admin/instrutores', adm), /Novo Instrutor/);
});
