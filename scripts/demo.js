// Cria uma base de dados de demonstração, separada da real.
import { existsSync } from 'node:fs';
import { openDb } from '../src/db.js';
import { makeLogic } from '../src/logic.js';
import { hashPw } from '../src/auth.js';
import { addDays, addMin, monday, today } from '../src/time.js';
const path = './data/demo.db';
if (existsSync(path)) { console.error('Já existe data/demo.db. Apaga esse ficheiro para recomeçar.'); process.exit(1); }
const db = openDb(path);
const L = makeLogic(db, () => {});
const pw = await hashPw('demo1234');
const user = (n, e, r) => Number(L.run('INSERT INTO users (name,email,pw,role) VALUES (?,?,?,?)', n, e, pw, r).lastInsertRowid);
user('Gestão', 'admin@demo.pt', 'admin');
const sofia = user('Sofia Matos', 'sofia@demo.pt', 'professor');
const rui = user('Rui Lopes', 'rui@demo.pt', 'professor');
const people = ['Ana Reis', 'Bruno Dias', 'Carla Pinto', 'Duarte Melo', 'Eva Costa', 'Filipe Sá', 'Inês Rocha']
  .map((n, i) => user(n, i ? `aluno${i + 1}@demo.pt` : 'ana@demo.pt', 'aluno'));
// Inscritos pelo estúdio que ainda não criaram conta.
for (const [i, n] of [[2, 'Marta Lima'], [5, 'Tomás Vaz']]) people.splice(i, 0, Number(L.run(`INSERT INTO users (name,email,phone,pw) VALUES (?,?,?,'')`, n, `${n.split(' ')[0].toLowerCase()}@demo.pt`, '910 000 00' + i).lastInsertRowid));
const start = addDays(monday(today()), -7);
let k = 0;
for (const [k, v] of Object.entries({ address: 'Rua do Exemplo 12, Lisboa', phone: '210 000 000', contact_email: 'ola@demo.pt' })) L.run('UPDATE settings SET value=? WHERE key=?', v, k);
L.run('UPDATE users SET bio=? WHERE id=?', 'Instrutora de Pilates clássico e reformer. Trabalha postura e mobilidade.', sofia);
L.run('UPDATE users SET bio=? WHERE id=?', 'Treinador de força e condição física, para todos os níveis.', rui);
const add = (day, time, modality, format, teacher, cap, n, title = '') => {
  const s = `${day}T${time}`;
  const id = L.run('INSERT INTO classes (modality,format,instructor_id,starts,ends,capacity,title) VALUES (?,?,?,?,?,?,?)',
    modality, format, teacher, s, addMin(s, 50), cap, title).lastInsertRowid;
  const past = s < today();
  for (let i = 0; i < n; i++) L.run('INSERT INTO bookings (class_id,user_id,status,attendance,attendance_by) VALUES (?,?,?,?,?)',
    id, people[(k + i) % people.length], 'confirmada', past ? (i === 3 ? 'faltou' : 'realizada') : null, past ? 'equipa' : null);
  k++;
};
// Uma semana já passada e, daqui para a frente, aulas fixas de todas as semanas.
for (let d = 0; d < 7; d++) {
  const day = addDays(start, d), wd = d % 7;
  if (wd === 6) continue;
  add(day, '09:00', 'pilates', 'grupo', sofia, 6, [6, 3, 4, 2, 5, 1][wd], wd % 2 ? 'Mat' : 'Reformer');
  add(day, '18:30', wd % 2 ? 'pt' : 'pilates', 'grupo', wd % 2 ? rui : sofia, 6, 3, wd % 2 ? 'Funcional' : 'Reformer');
}
for (const p of [
  { name: 'Pack 10 aulas', kind: 'pack', credits: 10, days: 90, price: '120', format: 'grupo' },
  { name: 'Aula de experiência', kind: 'pack', credits: 1, days: 30, price: '10' },
  { name: 'Plano 3 pessoas', kind: 'mensal', weekly: 2, price: '65', people: 3, rules: 'Pagamento até ao dia 8 de cada mês.\nAs faltas não passam para o mês seguinte.' },
  { name: 'Plano livre', kind: 'mensal', price: '95' },
]) L.savePlan(p);
const [ana, bruno, , carla, duarte, , eva] = people;
L.sell(ana, 1, { starts: addDays(today(), -5), method: 'mbway' });
// Na demonstração, a Ana tem muitas aulas marcadas: só quatro contam para o pack.
L.run('UPDATE bookings SET pass_id=NULL WHERE pass_id=1 AND id NOT IN (SELECT id FROM bookings WHERE pass_id=1 ORDER BY id LIMIT 4)');
const first = `${today().slice(0, 7)}-01`;
L.setPlan(bruno, { plan_id: 4, starts: first, method: 'dinheiro' });
L.setPlan(carla, { plan_id: 3, starts: first, price: '58' });
L.setPlan(duarte, { plan_id: 4, starts: first, method: 'transferencia' });
// A Eva treina há várias semanas, para se ver o calendário de um cliente com histórico.
for (let w = 1; w <= 7; w++) for (const [d, time, title] of [[1, '09:00', 'Mat'], [3, '09:00', 'Mat']]) {
  const s = `${addDays(monday(today()), d - 7 * w)}T${time}`;
  const id = L.one('SELECT id FROM classes WHERE starts=? AND instructor_id=?', s, sofia)?.id
    ?? L.run(`INSERT INTO classes (modality,format,instructor_id,starts,ends,capacity,title) VALUES ('pilates','grupo',?,?,?,3,?)`, sofia, s, addMin(s, 50), title).lastInsertRowid;
  L.run(`DELETE FROM bookings WHERE class_id=? AND user_id=?`, id, eva);
  L.run(`INSERT INTO bookings (class_id,user_id,status,attendance,attendance_by) VALUES (?,?,'confirmada','realizada','equipa')`, id, eva);
}
L.setPlan(eva, { plan_id: 3, starts: first, method: 'mbway' });
const staff = L.one('SELECT * FROM users WHERE id=1');
const fixed = (days, time, modality, format, teacher, cap, names, title = '') => {
  const from = L.one('SELECT max(id) id FROM classes').id;
  L.createClasses({ day: addDays(today(), 1), dias: days, time, duration: 50, slots: 1, modality, format, instructor_id: teacher, capacity: cap, title, sempre: '1' }, staff);
  for (const c of L.all('SELECT min(id) id FROM classes WHERE id>? GROUP BY series', from)) for (const p of names) L.bookWeekly(c.id, p, { quiet: true });
};
fixed(['0', '2', '4'], '09:00', 'pilates', 'grupo', sofia, 6, people.slice(0, 4), 'Reformer');
fixed(['1', '3'], '09:00', 'pilates', 'grupo', sofia, 3, [carla], 'Mat');
fixed(['0', '3'], '10:00', 'pilates', 'individual', sofia, 1, [duarte]);
fixed(['1', '3'], '18:30', 'pt', 'grupo', rui, 4, people.slice(5, 8), 'Funcional');
fixed(['0', '2'], '18:00', 'pt', 'individual', rui, 1, [bruno]);
fixed(['0', '2'], '18:30', 'pilates', 'grupo', sofia, 6, [ana, eva], 'Reformer');
L.ask(people[5], 1);
console.log('Demonstração criada. Palavra-passe de todas as contas: demo1234\n  admin@demo.pt, sofia@demo.pt (instrutora), ana@demo.pt (aluna)\nArrancar: DB_PATH=./data/demo.db npm start');
