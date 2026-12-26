import { randomUUID } from 'node:crypto';
import { tx } from './db.js';
import { normPhone } from './auth.js';
import { makePacks } from './packs.js';
import { FORMAT, MODALITY, ROLES, UserError, classLabel, fail } from './tipos.js';
import { addDays, addMin, fmtDay, hour, isDay, isTime, minutes, monday, now, today, weekday } from './time.js';

export * from './tipos.js';
const SMS_HOURS = 24;
const WEEKS_AHEAD = 12; // semanas que as aulas fixas têm sempre criadas
const when = (c) => `${fmtDay(c.starts)}, às ${hour(c.starts)}`;

// Sem acentos: com eles, cada SMS leva menos letras e custa mais.
export function smsText(c, studio, phone) {
  const plain = (s) => s.normalize('NFD').replace(/\p{M}/gu, '').replace(/[^\x20-\x7e]/g, '');
  const text = `${studio.slice(0, 30)}: lembrete da tua aula de ${(c.title || classLabel(c)).slice(0, 40)}, ${fmtDay(c.starts)}, as ${hour(c.starts)}.`;
  return plain(text + (phone ? ` Se nao puderes vir, avisa: ${phone}` : '')).slice(0, 160);
}

export function makeLogic(db, notify) {
  const one = (sql, ...a) => db.prepare(sql).get(...a);
  const all = (sql, ...a) => db.prepare(sql).all(...a);
  const run = (sql, ...a) => db.prepare(sql).run(...a);

  // As notificações só saem depois de a transação ficar gravada.
  function atomic(fn) {
    const mails = [];
    const r = tx(db, () => fn((userId, subject, text, path = '/minhas') => mails.push([userId, subject, text, path])));
    for (const [id, subject, text, path] of mails) {
      const u = one('SELECT * FROM users WHERE id=?', id);
      // Quem ainda não criou conta não consegue abrir a aula: o botão leva-o a pedir o link.
      if (u.pw) notify(u, subject, text, path);
      else notify(u, subject, `${text}\n\nAinda não tens conta. Pede o link com este email para a criares e veres as tuas aulas.`, '/recuperar');
    }
    return r;
  }

  const setting = (k) => one('SELECT value FROM settings WHERE key=?', k).value;
  const settings = () => ({
    autoConfirm: setting('auto_confirm') === '1', cancelHours: Number(setting('cancel_hours')), studentMarks: setting('student_marks') === '1',
    theme: setting('theme'), address: setting('address'), phone: setting('phone'), contactEmail: setting('contact_email'),
    legalName: setting('legal_name'), nif: setting('nif'),
    packs: !!one('SELECT 1 x FROM plans'), requirePass: setting('require_pass') === '1', noShowCharges: setting('no_show_charges') === '1' });
  const P = makePacks({ one, all, run, atomic, settings });
  // O lembrete chega sempre a tempo de ainda se poder cancelar.
  const reminderHours = () => Math.max(24, settings().cancelHours + 12);
  const taken = (id) => one(`SELECT count(*) n FROM bookings WHERE class_id=? AND status IN ('pendente','confirmada')`, id).n;
  const clash = (userId, c) => one(`SELECT 1 x FROM bookings b JOIN classes k ON k.id=b.class_id
    WHERE b.user_id=? AND k.id<>? AND k.cancelled=0 AND b.status IN ('pendente','confirmada')
    AND k.starts < ? AND k.ends > ?`, userId, c.id, c.ends, c.starts);
  const deadline = (c) => addMin(c.starts, -60 * settings().cancelHours);

  const book = (classId, userId, o) => atomic((mail) => enrol(mail, classId, userId, o));
  function enrol(mail, classId, userId, { byStaff = false, quiet = false } = {}) {
      if (!one('SELECT active FROM users WHERE id=?', userId)?.active) fail(byStaff ? 'Este cliente não está ativo. Ativa-o primeiro na ficha.' : 'A tua conta está em pausa. Fala com o estúdio.');
      const c = one('SELECT * FROM classes WHERE id=?', classId);
      if (!c || c.cancelled) fail('Esta aula já não está disponível.');
      if (c.starts <= now()) fail('Esta aula já começou.');
      const mine = one(`SELECT * FROM bookings WHERE class_id=? AND user_id=? AND status IN ('pendente','confirmada','espera')`, classId, userId);
      if (mine && mine.status !== 'espera') fail('Já existe uma marcação nesta aula.');
      if (clash(userId, c)) fail('Já existe outra marcação a essa hora.');
      const { pass, why } = P.check(userId, c);
      if (!pass && !byStaff && settings().requirePass) fail(why);
      const full = taken(classId) >= c.capacity;
      if (mine && full) fail('A aula continua cheia. O lugar na lista de espera mantém-se.');
      const status = full ? 'espera' : byStaff || settings().autoConfirm ? 'confirmada' : 'pendente';
      // Quem marca em cima da hora acabou de receber a confirmação: não precisa de lembrete.
      const reminded = c.starts <= addMin(now(), 60 * reminderHours()) ? 1 : 0;
      const sms = c.starts <= addMin(now(), 60 * SMS_HOURS) ? 'nao' : '';
      // Na lista de espera ainda não se desconta nada.
      const passId = full ? null : pass?.id ?? null;
      if (mine) run('UPDATE bookings SET status=?, reminded=?, sms=?, pass_id=? WHERE id=?', status, reminded, sms, passId, mine.id);
      else run('INSERT INTO bookings (class_id,user_id,status,reminded,sms,pass_id) VALUES (?,?,?,?,?,?)', classId, userId, status, reminded, sms, passId);
      const [subject, text] = {
        confirmada: ['Marcação confirmada', 'A tua marcação está confirmada.'],
        pendente: ['Pedido de marcação recebido', 'Recebemos o teu pedido. Avisamos quando o estúdio confirmar.'],
        espera: ['Estás na lista de espera', 'A aula está cheia. Avisamos se abrir uma vaga.'],
      }[status];
      if (!quiet) mail(userId, subject, `${text}\n\n${classLabel(c)}\n${when(c)}`, `/aulas/${c.id}`);
      return status;
  }

  // Promove a lista de espera, mas só enquanto a pessoa ainda pode cancelar sem penalização.
  function promote(c, mail) {
    if (c.cancelled || deadline(c) <= now()) return;
    const queue = all(`SELECT * FROM bookings WHERE class_id=? AND status='espera' ORDER BY id`, c.id);
    for (const b of queue) {
      if (taken(c.id) >= c.capacity) return;
      if (clash(b.user_id, c)) continue;
      const { pass } = P.check(b.user_id, c);
      if (!pass && settings().requirePass) continue;
      const status = settings().autoConfirm ? 'confirmada' : 'pendente';
      run('UPDATE bookings SET status=?, pass_id=? WHERE id=?', status, pass?.id ?? null, b.id);
      mail(b.user_id, 'Abriu uma vaga para ti',
        `${status === 'confirmada' ? 'A tua marcação está confirmada.' : 'O estúdio vai confirmar a tua marcação.'}\n\n${classLabel(c)}\n${when(c)}`, `/aulas/${c.id}`);
    }
  }

  const load = (id) => {
    const b = one('SELECT * FROM bookings WHERE id=?', id);
    if (!b) fail('Marcação não encontrada.');
    return [b, one('SELECT * FROM classes WHERE id=?', b.class_id)];
  };

  function cancelOwn(id, userId) {
    return atomic((mail) => {
      const [b, c] = load(id);
      if (b.user_id !== userId) fail('Marcação não encontrada.');
      if (!['pendente', 'confirmada', 'espera'].includes(b.status)) fail('Esta marcação já não está ativa.');
      if (c.starts <= now()) fail('Esta aula já começou.');
      if (b.status === 'confirmada' && deadline(c) <= now())
        fail(`Só é possível cancelar até ${settings().cancelHours} horas antes. Fala com o estúdio.`);
      run(`UPDATE bookings SET status='cancelada' WHERE id=?`, id);
      if (b.status !== 'espera') promote(c, mail);
    });
  }

  function markOwn(id, userId, done) {
    return atomic(() => {
      const [b, c] = load(id);
      if (b.user_id !== userId) fail('Marcação não encontrada.');
      if (!settings().studentMarks) fail('A presença é registada pelo estúdio.');
      if (b.status !== 'confirmada' || c.cancelled) fail('Esta marcação não está confirmada.');
      if (c.starts > now()) fail('Só podes marcar o treino como realizado depois de começar.');
      if (b.attendance_by === 'equipa') fail('A presença já foi registada pelo estúdio.');
      run('UPDATE bookings SET attendance=?, attendance_by=? WHERE id=?', done ? 'realizada' : null, done ? 'aluno' : null, id);
    });
  }

  const canManage = (user, c) => user.role === 'admin' || (user.role === 'professor' && c.instructor_id === user.id);

  function staffAction(id, user, action) {
    return atomic((mail) => {
      const [b, c] = load(id);
      if (!canManage(user, c)) fail('Só podes gerir as tuas próprias aulas.');
      if (c.cancelled) fail('Esta aula foi cancelada.');
      const info = `${classLabel(c)}\n${when(c)}`;
      if (action === 'confirmar') {
        if (b.status !== 'pendente') fail('Esta marcação não está pendente.');
        run(`UPDATE bookings SET status='confirmada' WHERE id=?`, id);
        mail(b.user_id, 'Marcação confirmada', `A tua marcação está confirmada.\n\n${info}`, `/aulas/${c.id}`);
      } else if (action === 'recusar') {
        if (!['pendente', 'confirmada', 'espera'].includes(b.status)) fail('Esta marcação já não está ativa.');
        if (c.starts <= now()) fail('A aula já começou. Regista a presença ou a falta.');
        run(`UPDATE bookings SET status='recusada' WHERE id=?`, id);
        mail(b.user_id, 'Marcação não confirmada', `O estúdio não pôde manter a tua marcação.\n\n${info}`);
        if (b.status !== 'espera') promote(c, mail);
      } else if (action === 'sair') {
        leave(b.user_id, c, mail);
        mail(b.user_id, 'Deixaste de ter lugar fixo', `O estúdio retirou-te desta aula semanal a partir de ${fmtDay(c.starts)}.\n\n${classLabel(c)}\n${hour(c.starts)}`);
      } else if (['realizada', 'faltou', 'limpar'].includes(action)) {
        if (b.status !== 'confirmada') fail('Esta marcação não está confirmada.');
        if (c.starts > now()) fail('A aula ainda não começou.');
        const v = action === 'limpar' ? null : action;
        run('UPDATE bookings SET attendance=?, attendance_by=? WHERE id=?', v, v && 'equipa', id);
      } else fail('Ação desconhecida.');
    });
  }

  function createClasses(f, user) {
    const instructorId = user.role === 'admin' ? Number(f.instructor_id) : user.id;
    const teacher = one(`SELECT id FROM users WHERE id=? AND role IN ('professor','admin')`, instructorId || 0);
    if (!teacher) fail('Escolhe um instrutor.');
    if (!Object.hasOwn(MODALITY, f.modality) || !Object.hasOwn(FORMAT, f.format)) fail('Escolhe a modalidade e o tipo de aula.');
    if (!isDay(f.day) || !isTime(f.time)) fail('Indica o dia e a hora.');
    const int = (v, min, max, m) => { const n = Number(v); return Number.isInteger(n) && n >= min && n <= max ? n : fail(m); };
    const duration = int(f.duration, 10, 240, 'A duração tem de estar entre 10 e 240 minutos.');
    const forever = !!f.sempre;
    const weeks = forever ? 1 : int(f.weeks || 1, 1, 52, 'Repete entre 1 e 52 semanas.');
    const slots = int(f.slots || 1, 1, 20, 'Cria entre 1 e 20 horários seguidos.');
    const capacity = f.format === 'individual' ? 1 : int(f.capacity, 1, 100, 'A lotação tem de estar entre 1 e 100.');
    const title = String(f.title || '').trim().slice(0, 60);
    if (addMin(`${f.day}T${f.time}`, duration * slots) > `${addDays(f.day, 1)}T00:00`) fail('Os horários passam da meia-noite. Reduz o número de horários seguidos.');
    const chosen = [f.dias ?? []].flat().map(Number).filter((d) => Number.isInteger(d) && d >= 0 && d <= 6);
    const weekdays = chosen.length ? [...new Set(chosen)].sort() : [weekday(f.day)];
    const days = [];
    for (let w = 0; w < weeks; w++) for (const d of weekdays) {
      const day = addDays(monday(f.day), 7 * w + d);
      // Numa aula fixa, um dia que já passou nesta semana começa na seguinte.
      if (day >= f.day) days.push(day);
      else if (forever) days.push(addDays(day, 7));
    }
    days.sort();
    if (!days.length) fail('Nesta semana já não há nenhum desses dias. Aumenta o número de semanas.');
    if (`${days[0]}T${f.time}` <= now()) fail('A primeira aula tem de ser no futuro.');
    if (forever) return atomic((mail) => {
      for (const day of days) for (let s = 0; s < slots; s++) {
        const id = randomUUID(), at = addMin(`${day}T${f.time}`, s * duration);
        run('INSERT INTO weekly (id,modality,format,title,instructor_id,capacity,time,minutes,next) VALUES (?,?,?,?,?,?,?,?,?)',
          id, f.modality, f.format, title, instructorId, capacity, hour(at), duration, day);
        extend(one('SELECT * FROM weekly WHERE id=?', id), mail, true);
      }
      return days.length * slots;
    });
    return atomic(() => {
      const n = days.length * slots, series = n > 1 ? randomUUID() : null;
      for (const day of days) for (let s = 0; s < slots; s++) {
        const starts = addMin(`${day}T${f.time}`, s * duration);
        const ends = addMin(starts, duration);
        if (one('SELECT 1 x FROM classes WHERE instructor_id=? AND cancelled=0 AND starts<? AND ends>?', instructorId, ends, starts))
          fail(`O instrutor já tem uma aula em ${fmtDay(starts)} às ${hour(starts)}. Não foi criada nenhuma aula.`);
        run('INSERT INTO classes (modality,format,title,instructor_id,starts,ends,capacity,series) VALUES (?,?,?,?,?,?,?,?)',
          f.modality, f.format, title, instructorId, starts, ends, capacity, series);
      }
      return n;
    });
  }

  // ---------- Aulas fixas de todas as semanas ----------
  const weeklyOf = (c) => c.series ? one('SELECT * FROM weekly WHERE id=? AND ended=0', c.series) : undefined;
  const busy = (instructorId, starts, ends, except = []) => all('SELECT * FROM classes WHERE instructor_id=? AND cancelled=0 AND starts<? AND ends>?', instructorId, ends, starts).find((k) => !except.includes(k.id));
  // Cria as semanas que faltam. Na criação, um conflito impede tudo; depois, essa semana fica sem aula.
  function extend(w, mail, strict = false) {
    const limit = addDays(today(), 7 * WEEKS_AHEAD), people = all('SELECT user_id FROM weekly_people WHERE weekly_id=? ORDER BY rowid', w.id);
    let day = w.next, n = 0;
    for (; day <= limit; day = addDays(day, 7)) {
      const starts = `${day}T${w.time}`, ends = addMin(starts, w.minutes);
      if (starts <= now()) continue;
      if (busy(w.instructor_id, starts, ends)) {
        if (strict) fail(`O instrutor já tem uma aula em ${fmtDay(starts)} às ${hour(starts)}. Não foi criada nenhuma aula.`);
        console.log(`Aula fixa não criada em ${starts}: o instrutor já tem outra.`);
        continue;
      }
      const id = Number(run('INSERT INTO classes (modality,format,title,instructor_id,starts,ends,capacity,series) VALUES (?,?,?,?,?,?,?,?)',
        w.modality, w.format, w.title, w.instructor_id, starts, ends, w.capacity, w.id).lastInsertRowid);
      n++;
      for (const p of people) try { enrol(mail, id, p.user_id, { byStaff: true, quiet: true }); } catch (e) { if (!(e instanceof UserError)) throw e; }
    }
    run('UPDATE weekly SET next=? WHERE id=?', day, w.id);
    return n;
  }
  const extendAll = () => atomic((mail) => all('SELECT * FROM weekly WHERE ended=0 AND next<=?', addDays(today(), 7 * WEEKS_AHEAD)).reduce((n, w) => n + extend(w, mail), 0));
  const following = (c) => all('SELECT * FROM classes WHERE series=? AND cancelled=0 AND starts>=? AND starts>? ORDER BY starts', c.series, c.starts, now());

  // Dá a uma pessoa lugar fixo nesta aula e em todas as seguintes. Um só aviso.
  function bookWeekly(classId, userId, { quiet = false } = {}) {
    return atomic((mail) => {
      const c = one('SELECT * FROM classes WHERE id=?', classId), w = c && weeklyOf(c);
      if (!w) fail('Esta aula não se repete todas as semanas.');
      const r = { booked: 0, waiting: 0, skipped: [] };
      for (const k of following(c)) {
        const has = one(`SELECT status FROM bookings WHERE class_id=? AND user_id=? AND status IN ('pendente','confirmada','espera')`, k.id, userId)?.status;
        try { (has || enrol(mail, k.id, userId, { byStaff: true, quiet: true })) === 'espera' ? r.waiting++ : r.booked++; }
        catch (e) { if (!(e instanceof UserError)) throw e; if (k.id === classId) throw e; r.skipped.push(k.starts); }
      }
      run('INSERT OR IGNORE INTO weekly_people VALUES (?,?)', w.id, userId);
      if (!quiet) mail(userId, 'Tens lugar fixo nesta aula', `Todas as semanas, a partir de ${when(c)}.\n\n${classLabel(c)}`, `/aulas/${c.id}`);
      return r;
    });
  }
  function leave(userId, c, mail) {
    if (!c.series) fail('Esta aula não se repete.');
    run('DELETE FROM weekly_people WHERE weekly_id=? AND user_id=?', c.series, userId);
    for (const k of following(c)) dropOut(k, userId, 'recusada', mail);
  }
  function dropOut(c, userId, status, mail) {
    const b = one(`SELECT * FROM bookings WHERE class_id=? AND user_id=? AND status IN ('pendente','confirmada','espera')`, c.id, userId);
    if (!b) return;
    run('UPDATE bookings SET status=? WHERE id=?', status, b.id);
    if (b.status !== 'espera') promote(c, mail);
  }

  // Muda o dia e a hora. Com `todas`, muda também as semanas seguintes que ainda estão no horário fixo.
  function moveClass(id, user, f) {
    return atomic((mail) => {
      const c = managed(id, user);
      if (c.starts <= now()) fail('Esta aula já começou.');
      if (!isDay(f.day) || !isTime(f.time)) fail('Indica o dia e a hora.');
      const to = `${f.day}T${f.time}`, length = minutes(c.starts, c.ends);
      if (to <= now()) fail('A aula tem de ficar no futuro.');
      if (addMin(to, length) > `${addDays(f.day, 1)}T00:00`) fail('A aula passa da meia-noite.');
      if (to === c.starts && !f.todas) return 0;
      const w = f.todas && weeklyOf(c), wd = weekday(f.day), usual = w && weekday(w.next);
      if (f.todas && !w) fail('Esta aula não se repete todas as semanas.');
      const inWeek = (day) => addDays(monday(day), wd);
      const list = [[c, to], ...(w ? following(c).filter((k) => k.id !== c.id && weekday(k.starts.slice(0, 10)) === usual && hour(k.starts) === w.time)
        .map((k) => [k, `${inWeek(k.starts.slice(0, 10))}T${f.time}`]).filter(([, t]) => t > now()) : [])];
      const ids = list.map(([k]) => k.id), told = new Set();
      for (const [k, starts] of list) {
        const ends = addMin(starts, minutes(k.starts, k.ends)), other = busy(k.instructor_id, starts, ends, ids);
        if (other) fail(`O instrutor já tem outra aula em ${when(other)}. Nada foi mudado.`);
        const people = all(`SELECT b.*, u.name FROM bookings b JOIN users u ON u.id=b.user_id WHERE b.class_id=? AND b.status IN ('pendente','confirmada','espera')`, k.id);
        for (const b of people) {
          const x = b.status !== 'espera' && all(`SELECT k.* FROM bookings b JOIN classes k ON k.id=b.class_id WHERE b.user_id=? AND k.cancelled=0 AND b.status IN ('pendente','confirmada')
            AND k.starts<? AND k.ends>?`, b.user_id, ends, starts).find((o) => !ids.includes(o.id));
          if (x) fail(`${b.name} já tem outra aula em ${when(x)}. Nada foi mudado.`);
        }
        run('UPDATE classes SET starts=?, ends=? WHERE id=?', starts, ends, k.id);
        for (const b of people) {
          // O mês ou a semana podem ser outros: volta a escolher o pack e a preparar os lembretes.
          run(`UPDATE bookings SET pass_id=NULL, reminded=0, sms='' WHERE id=?`, b.id);
          if (b.status !== 'espera') run('UPDATE bookings SET pass_id=? WHERE id=?', P.check(b.user_id, { ...k, starts, ends }).pass?.id ?? null, b.id);
          if (told.has(b.user_id)) continue;
          told.add(b.user_id);
          mail(b.user_id, 'A tua aula mudou de hora', `${classLabel(k)}\n\nAntes: ${when(k)}\nAgora: ${fmtDay(starts)}, às ${hour(starts)}${w ? '\n\nA mudança vale também para as semanas seguintes.' : ''}`, `/aulas/${k.id}`);
        }
      }
      if (w) run('UPDATE weekly SET time=?, next=? WHERE id=?', f.time, inWeek(w.next), w.id);
      return list.length;
    });
  }

  // Um cliente não ativo não ocupa lugares nem gera mensalidades. A ficha e o histórico ficam.
  function setActive(userId, on) {
    return atomic((mail) => {
      const u = one(`SELECT * FROM users WHERE id=? AND role='aluno' AND deleted=0`, userId) || fail('Cliente não encontrado.');
      if (!!u.active === !!on) return 0;
      if (on) { run('UPDATE users SET active=1 WHERE id=?', userId); P.reopenMonths(userId); return 0; }
      const n = freePlaces(userId, mail);
      P.closeMonths(userId, addDays(today(), 1));
      run('UPDATE users SET active=0 WHERE id=?', userId);
      return n;
    });
  }
  function freePlaces(userId, mail) {
    run('DELETE FROM weekly_people WHERE user_id=?', userId);
    const list = all(`SELECT c.* FROM bookings b JOIN classes c ON c.id=b.class_id WHERE b.user_id=? AND b.status IN ('pendente','confirmada','espera') AND c.starts>?`, userId, now());
    for (const c of list) dropOut(c, userId, 'cancelada', mail);
    return list.length;
  }

  // Muda o tipo de conta. Ninguém muda o próprio, por isso há sempre pelo menos uma administração.
  function setRole(userId, role, by) {
    return atomic(() => {
      const u = one('SELECT * FROM users WHERE id=? AND deleted=0', userId) || fail('Conta não encontrada.');
      if (!Object.hasOwn(ROLES, role)) fail('Escolhe o tipo de conta.');
      if (u.id === by) fail('Não podes mudar o tipo da tua própria conta. Pede a outra pessoa da administração.');
      if (!u.pw) fail('Esta pessoa ainda não criou conta.');
      if (u.role === role) return u;
      if (u.role === 'aluno') {
        if (one(`SELECT 1 x FROM weekly_people WHERE user_id=?`, u.id) || one(`SELECT 1 x FROM bookings b JOIN classes c ON c.id=b.class_id
          WHERE b.user_id=? AND b.status IN ('pendente','confirmada','espera') AND c.cancelled=0 AND c.starts>?`, u.id, now())) fail('Esta pessoa ainda tem aulas marcadas. Tira-a primeiro das aulas.');
        if (u.plan_id || one(`SELECT 1 x FROM passes WHERE user_id=? AND (status='pedido' OR (status='ativo' AND ends>=?))`, u.id, today())) fail('Esta pessoa ainda tem um plano ou pack. Termina-o ou anula-o primeiro.');
      } else if (role === 'aluno' && (one(`SELECT 1 x FROM classes WHERE instructor_id=? AND cancelled=0 AND ends>?`, u.id, now())
        || one(`SELECT 1 x FROM weekly WHERE instructor_id=? AND ended=0`, u.id))) fail('Esta pessoa ainda dá aulas. Passa primeiro as aulas para outro instrutor.');
      run('UPDATE users SET role=?, active=1 WHERE id=?', role, u.id);
      return u;
    });
  }

  const managed = (id, user) => {
    const c = one('SELECT * FROM classes WHERE id=?', id);
    if (!c || !canManage(user, c)) fail('Só podes gerir as tuas próprias aulas.');
    if (c.cancelled) fail('Esta aula foi cancelada.');
    return c;
  };

  function editClass(id, user, f) {
    return atomic((mail) => {
      const c = managed(id, user);
      if (c.starts <= now()) fail('Esta aula já começou.');
      const capacity = c.format === 'individual' ? 1 : Number(f.capacity);
      if (!Number.isInteger(capacity) || capacity < 1 || capacity > 100) fail('A lotação tem de estar entre 1 e 100.');
      const title = String(f.title || '').trim().slice(0, 60), w = f.todas && weeklyOf(c), list = w ? following(c) : [c], ids = list.map((k) => k.id);
      const teacher = user.role === 'admin' && f.instructor_id ? one(`SELECT id FROM users WHERE id=? AND role IN ('professor','admin')`, Number(f.instructor_id) || 0)?.id ?? fail('Escolhe um instrutor.') : c.instructor_id;
      for (const k of list) {
        const n = taken(k.id), other = teacher !== k.instructor_id && busy(teacher, k.starts, k.ends, ids);
        if (capacity < n) fail(`Já há ${n} inscritos${list.length > 1 ? ` em ${fmtDay(k.starts)}` : ''}. A lotação não pode ser menor.`);
        if (other) fail(`Esse instrutor já tem uma aula em ${when(other)}. Nada foi mudado.`);
        run('UPDATE classes SET title=?, capacity=?, instructor_id=? WHERE id=?', title, capacity, teacher, k.id);
        promote({ ...k, capacity }, mail);
      }
      if (w) run('UPDATE weekly SET title=?, capacity=?, instructor_id=? WHERE id=?', title, capacity, teacher, w.id);
    });
  }

  function markAll(id, user) {
    return atomic(() => {
      const c = managed(id, user);
      if (c.starts > now()) fail('A aula ainda não começou.');
      return Number(run(`UPDATE bookings SET attendance='realizada', attendance_by='equipa' WHERE class_id=? AND status='confirmada' AND attendance IS NULL`, id).changes);
    });
  }

  // Apaga os dados pessoais. As presenças ficam sem nome, para as contas do estúdio baterem certo.
  function deleteAccount(userId) {
    return atomic((mail) => {
      const u = one(`SELECT * FROM users WHERE id=? AND role='aluno' AND deleted=0`, userId);
      if (!u) fail('Esta conta não pode ser apagada aqui.');
      freePlaces(userId, mail);
      run('DELETE FROM logins WHERE user_id=?', userId);
      run('DELETE FROM resets WHERE user_id=?', userId);
      run(`DELETE FROM passes WHERE user_id=? AND status='pedido'`, userId);
      run(`UPDATE users SET name='Conta apagada', email=?, phone='', bio='', pw='', invited_at=NULL, plan_id=NULL, plan_price=NULL, plan_from=NULL, reminders=0, deleted=1 WHERE id=?`, `apagada-${userId}`, userId);
    });
  }

  // Devolve os lembretes a enviar e marca-os logo, para nunca saírem em duplicado.
  function dueReminders() {
    const list = all(`SELECT b.id bid, b.user_id, c.* FROM bookings b JOIN classes c ON c.id=b.class_id JOIN users u ON u.id=b.user_id
      WHERE b.status='confirmada' AND b.reminded=0 AND c.cancelled=0 AND u.reminders=1 AND u.deleted=0 AND c.starts>? AND c.starts<=?`,
      now(), addMin(now(), 60 * reminderHours()));
    return atomic((mail) => {
      for (const c of list) {
        run('UPDATE bookings SET reminded=1 WHERE id=?', c.bid);
        const late = deadline(c) <= now() ? '' : `\n\nSe não puderes vir, cancela até ${fmtDay(deadline(c))}, às ${hour(deadline(c))}, para dar o lugar a outra pessoa.`;
        mail(c.user_id, 'Lembrete da tua aula', `Tens aula marcada:\n\n${classLabel(c)}\n${when(c)}${late}`, `/aulas/${c.id}`);
      }
      return list.length;
    });
  }

  // Envia um SMS 24 horas antes. Cada marcação é assinalada antes do envio, para nunca sair em duplicado.
  async function dueSms(send, studio) {
    const list = all(`SELECT b.id bid, u.phone, c.* FROM bookings b JOIN classes c ON c.id=b.class_id JOIN users u ON u.id=b.user_id
      WHERE b.status='confirmada' AND b.sms='' AND c.cancelled=0 AND u.reminders=1 AND u.deleted=0 AND c.starts>? AND c.starts<=? ORDER BY c.starts`,
      now(), addMin(now(), 60 * SMS_HOURS));
    let sent = 0;
    for (const c of list) {
      const to = normPhone(c.phone);
      if (!to || to.startsWith('+3512')) continue; // sem telemóvel; se for acrescentado a tempo, ainda sai
      if (!run(`UPDATE bookings SET sms='enviado' WHERE id=? AND sms='' AND status='confirmada'`, c.bid).changes) continue;
      try { await send(to, smsText(c, studio, settings().phone)); sent++; }
      catch (e) {
        run(`UPDATE bookings SET sms='falhou' WHERE id=?`, c.bid);
        console.error('Falhou o envio de um SMS:', e.message);
      }
    }
    return sent;
  }

  function cancelClass(id, user, next) {
    return atomic((mail) => {
      const c = one('SELECT * FROM classes WHERE id=?', id);
      if (!c || !canManage(user, c)) fail('Só podes gerir as tuas próprias aulas.');
      if (c.starts <= now()) fail('Esta aula já começou.');
      if (next && c.series) {
        run('UPDATE weekly SET ended=1 WHERE id=?', c.series);
        run('DELETE FROM weekly_people WHERE weekly_id=?', c.series);
      }
      const list = next && c.series
        ? all('SELECT * FROM classes WHERE series=? AND starts>=? AND cancelled=0', c.series, c.starts)
        : c.cancelled ? [] : [c];
      const told = new Set();
      for (const k of list) {
        const people = all(`SELECT * FROM bookings WHERE class_id=? AND status IN ('pendente','confirmada','espera')`, k.id);
        run('UPDATE classes SET cancelled=1 WHERE id=?', k.id);
        run(`UPDATE bookings SET status='cancelada' WHERE class_id=? AND status IN ('pendente','confirmada','espera')`, k.id);
        for (const b of people) if (!told.has(b.user_id)) mail(b.user_id, 'Aula cancelada', `O estúdio cancelou esta aula${list.length > 1 ? ' e as das semanas seguintes' : ''}:\n\n${classLabel(k)}\n${when(k)}\n\nPodes escolher outra no calendário.`, '/horario');
        for (const b of people) told.add(b.user_id);
      }
      return list.length;
    });
  }

  return { bookWeekly, moveClass, setActive, setRole, extendAll, weeklyOf, one, all, run, settings, book, cancelOwn, markOwn, staffAction, createClasses, editClass, markAll, cancelClass, deleteAccount, dueReminders, dueSms, canManage, deadline, clash, ...P };
}
