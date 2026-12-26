// Calendário do cliente: semana, semanas seguidas, horário habitual, sugestão de plano e marcar com um toque.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { openDb } from '../src/db.js';
import { makeApp } from '../src/app.js';
import { makeLogic } from '../src/logic.js';
import { makeRhythm } from '../src/ritmo.js';
import { checkPw, hashPw } from '../src/auth.js';
import { addDays, addMin, monday, today } from '../src/time.js';

const pw = await hashPw('segredo123');
function setup() {
  const db = openDb(':memory:'), L = makeLogic(db, () => {}), R = makeRhythm(L);
  const add = (n, role) => Number(L.run('INSERT INTO users (name,email,pw,role) VALUES (?,?,?,?)', n, `${n.toLowerCase()}@x.pt`, pw, role).lastInsertRowid);
  const ids = { prof: add('Prof', 'professor'), ana: add('Ana', 'aluno'), rui: add('Rui', 'aluno') };
  const cls = (day, time = '10:00', cap = 4) => Number(L.run(`INSERT INTO classes (modality,format,instructor_id,starts,ends,capacity) VALUES ('pilates','grupo',?,?,?,?)`,
    ids.prof, `${day}T${time}`, addMin(`${day}T${time}`, 50), cap).lastInsertRowid);
  const trained = (day, attendance = 'realizada', time) => { const c = cls(day, time); L.run(`INSERT INTO bookings (class_id,user_id,status,attendance) VALUES (?,?,'confirmada',?)`, c, ids.ana, attendance); return c; };
  return { db, L, R, ids, cls, trained, ana: () => L.one('SELECT * FROM users WHERE id=?', ids.ana) };
}
const week = monday(today()), ago = (w, d = 0) => addDays(week, d - 7 * w);

test('semanas seguidas: contam presenças, param numa semana falhada e saltam férias do estúdio', () => {
  const { R, cls, trained, ana } = setup();
  assert.equal(R.rhythm(ana()).streak, 0);
  trained(ago(1)); trained(ago(1, 2)); trained(ago(2));
  assert.deepEqual([R.rhythm(ana()).streak, R.rhythm(ana()).total], [2, 3]);
  // Há 3 semanas o estúdio não teve aulas; há 4 treinou; há 5 faltou; há 6 treinou.
  trained(ago(4)); trained(ago(5), 'faltou'); trained(ago(6));
  assert.equal(R.rhythm(ana()).streak, 3);
  cls(ago(3));
  assert.equal(R.rhythm(ana()).streak, 2);
  const r = R.rhythm(ana());
  assert.deepEqual([r.total, r.next, r.missing], [5, 10, 5]);
});

test('objetivo: o do plano, até a pessoa escolher outro', () => {
  const { L, R, ids, ana } = setup();
  assert.equal(R.rhythm(ana()).goal, 2);
  L.savePlan({ name: 'Três', kind: 'mensal', price: '60', weekly: '3' });
  L.setPlan(ids.ana, { plan_id: 1 });
  assert.equal(R.rhythm(ana()).goal, 3);
  R.setGoal(ids.ana, '4');
  assert.equal(R.rhythm(ana()).goal, 4);
  for (const v of ['0', '8', '1.5', 'x', undefined]) assert.throws(() => R.setGoal(ids.ana, v), /entre 1 e 7/);
});

test('horário habitual: só com vaga, sem outra aula a essa hora e com hábito', () => {
  const { L, R, ids, cls, trained } = setup();
  trained(ago(1, 1));
  const next = cls(addDays(week, 8), '10:00', 1);
  cls(addDays(week, 9));
  assert.equal(R.usual(ids.ana), undefined, 'uma vez não é hábito');
  trained(ago(2, 1));
  // Se a aula desta semana ainda não tiver passado, não existe na base: a primeira é a da semana seguinte.
  assert.equal(R.usual(ids.ana), next);
  L.book(next, ids.rui);
  assert.equal(R.usual(ids.ana), undefined);
});

test('sugestão de plano: a quem não tem, a quem já usou a semana, e nunca com um pedido à espera', () => {
  const { L, R, ids, ana, trained } = setup(), offer = () => R.offer(ana(), L.passes('p.user_id=?', ids.ana));
  assert.equal(offer(), null, 'sem planos não sugere nada');
  L.savePlan({ name: 'Um', kind: 'mensal', price: '40', weekly: '1' });
  L.savePlan({ name: 'Livre', kind: 'mensal', price: '90' });
  assert.deepEqual([offer().why, offer().plans.map((p) => p.name)], ['novo', ['Um', 'Livre']]);
  L.ask(ids.ana, 1);
  assert.equal(offer(), null);
  L.accept(L.one(`SELECT id FROM passes WHERE status='pedido'`).id, {});
  assert.equal(offer(), null, 'ainda tem aulas esta semana');
  const c = trained(today());
  L.run('UPDATE bookings SET pass_id=(SELECT max(id) FROM passes) WHERE class_id=?', c);
  assert.deepEqual([offer().why, offer().plans.map((p) => p.name)], ['mais', ['Livre']]);
});

test('páginas: calendário com histórico, marcar com um toque e objetivo', async (t) => {
  const { db, L, ids, cls, trained } = setup();
  const done = trained(ago(5)), soon = cls(addDays(today(), 4)), late = cls(addDays(today(), 4), '15:00');
  const srv = makeApp(db, Object.assign(() => {}, { ready: false })).listen(0);
  t.after(() => srv.close());
  await new Promise((r) => srv.once('listening', r));
  const req = (p, body, cookie = '') => fetch(`http://localhost:${srv.address().port}${p}`, { redirect: 'manual', method: body ? 'POST' : 'GET', body: body && new URLSearchParams(body), headers: { cookie } });
  const c = (await req('/entrar', { email: 'ana@x.pt', password: 'segredo123' })).headers.getSetCookie().find((x) => x.startsWith('sessao=')).split(';')[0];
  const page = async (p) => (await req(p, null, c)).text(), day = addDays(today(), 4);
  let cal = await page(`/horario?dia=${day}`);
  assert.match(cal, /A tua semana/);
  assert.ok(cal.includes(`action="/aulas/${soon}/marcar"`));
  assert.match(cal, /Podes cancelar sem problema até 12 horas antes/);
  const r = await req(`/aulas/${soon}/marcar`, { volta: '1' }, c);
  assert.equal(r.headers.get('location'), `/horario?dia=${day}&nova=${soon}`);
  cal = await page(r.headers.get('location'));
  assert.match(cal, /cartao pilates confirmada nova/);
  assert.ok(!cal.includes(`action="/aulas/${soon}/marcar"`));
  // Um dia com treino feito mostra-o, sem botão para marcar.
  cal = await page(`/horario?dia=${ago(5)}`);
  assert.match(cal, /Treino feito/);
  assert.ok(!cal.includes(`action="/aulas/${done}/marcar"`));
  // Com planos à venda e sem plano, marcar passa pela página da aula, que explica como se paga.
  L.savePlan({ name: 'Livre', kind: 'mensal', price: '90' });
  cal = await page(`/horario?dia=${day}`);
  assert.ok(!cal.includes(`action="/aulas/${late}/marcar"`));
  assert.match(cal, /Treina todas as semanas/);
  assert.equal((await req('/objetivo', { objetivo: '5' }, c)).headers.get('location'), '/horario');
  assert.match(await page('/inicio'), /de 5 treinos/);
  assert.equal((await req('/objetivo', { objetivo: '3' })).headers.get('location'), '/');
});

test('mudar a palavra-passe da administração não toca em clientes', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'admin-')), file = join(dir, 'x.db'), db = openDb(file);
  t.after(() => { db.close(); rmSync(dir, { recursive: true }); });
  const add = (e, role) => db.prepare('INSERT INTO users (name,email,pw,role) VALUES (?,?,?,?)').run('X', e, pw, role);
  add('dono@x.pt', 'admin'); add('ana@x.pt', 'aluno');
  const run = (...a) => execFileSync(process.execPath, ['--disable-warning=ExperimentalWarning', new URL('../scripts/admin.js', import.meta.url).pathname, ...a], { env: { ...process.env, DB_PATH: file, ADMIN_PASSWORD: 'nova-palavra-1' }, stdio: 'pipe' }).toString();
  const user = (e) => db.prepare('SELECT * FROM users WHERE email=?').get(e);
  assert.match(run('--lista'), /dono@x\.pt/);
  assert.doesNotMatch(run('--lista'), /ana@x\.pt/);
  assert.throws(() => run('--mudar', 'ana@x.pt'));
  assert.deepEqual([user('ana@x.pt').role, user('ana@x.pt').pw === pw], ['aluno', true]);
  run('--mudar');
  assert.ok(await checkPw('nova-palavra-1', user('dono@x.pt').pw));
  add('outro@x.pt', 'admin');
  assert.throws(() => run('--mudar'), 'com duas é preciso dizer qual');
  run('--mudar', 'outro@x.pt');
});
