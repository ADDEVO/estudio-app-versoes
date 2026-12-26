// O ritmo de cada cliente: a semana, o objetivo, as semanas seguidas e o horário habitual.
// Calcula-se sempre a partir das presenças registadas. Não há contadores guardados.
import { addDays, monday, now, today } from './time.js';
import { fail } from './tipos.js';

const MARKS = [1, 5, 10, 25, 50, 75, 100, 150, 200, 300, 400, 500, 750, 1000];

export function makeRhythm({ one, all, run }) {
  const FROM = `FROM bookings b JOIN classes c ON c.id=b.class_id WHERE b.user_id=? AND b.status='confirmada' AND c.cancelled=0`;

  // Semanas seguidas com pelo menos um treino. A semana em curso só conta quando já houve treino,
  // e as semanas em que o estúdio não teve aulas não quebram a sequência.
  function streak(userId, week) {
    const mine = new Set(all(`SELECT DISTINCT substr(c.starts,1,10) d ${FROM} AND b.attendance='realizada'`, userId).map((x) => monday(x.d)));
    if (!mine.size) return 0;
    const open = new Set(all('SELECT DISTINCT substr(starts,1,10) d FROM classes WHERE cancelled=0 AND starts<?', week).map((x) => monday(x.d)));
    const first = [...mine].sort()[0];
    let n = mine.has(week) ? 1 : 0;
    for (let w = addDays(week, -7); w >= first; w = addDays(w, -7)) {
      if (mine.has(w)) n++;
      else if (open.has(w)) break;
    }
    return n;
  }

  function rhythm(user) {
    const t = now(), day = today(), week = monday(day);
    const list = all(`SELECT c.starts, c.ends, b.attendance ${FROM} AND c.starts>=? AND c.starts<? ORDER BY c.starts`, user.id, week, addDays(week, 7));
    const days = Array.from({ length: 7 }, (_, i) => {
      const d = addDays(week, i), l = list.filter((x) => x.starts.startsWith(d));
      return { day: d, today: d === day, state: l.some((x) => x.attendance === 'realizada') ? 'feito' : l.some((x) => !x.attendance) ? 'marcado' : '' };
    });
    const total = one(`SELECT count(*) n ${FROM} AND b.attendance='realizada'`, user.id).n;
    const plan = one(`SELECT weekly FROM passes WHERE user_id=? AND status='ativo' AND kind='mensal' AND starts<=? AND ends>=? ORDER BY id DESC LIMIT 1`, user.id, day, day);
    // Aulas em que ainda dá para entrar nesta semana, para não pedir o impossível, e o que já está marcado para a seguinte.
    const open = one(`SELECT count(*) n FROM classes c WHERE c.cancelled=0 AND c.starts>? AND c.starts<? AND (SELECT count(*) FROM bookings b WHERE b.class_id=c.id AND b.status IN ('pendente','confirmada'))<c.capacity
      AND NOT EXISTS (SELECT 1 FROM bookings b WHERE b.class_id=c.id AND b.user_id=? AND b.status IN ('pendente','confirmada'))`, t, addDays(week, 7), user.id).n;
    const ahead = one(`SELECT count(*) n ${FROM} AND c.starts>=? AND c.starts<?`, user.id, addDays(week, 7), addDays(week, 14)).n;
    const next = MARKS.find((m) => m > total);
    return { days, total, open, ahead, done: list.filter((x) => x.attendance === 'realizada').length, booked: list.filter((x) => !x.attendance && x.starts > t).length,
      goal: user.goal || plan?.weekly || 2, streak: streak(user.id, week), next, missing: next ? next - total : 0 };
  }

  const setGoal = (userId, value) => {
    const n = Number(value);
    if (!Number.isInteger(n) || n < 1 || n > 7) fail('O objetivo tem de estar entre 1 e 7 treinos por semana.');
    run('UPDATE users SET goal=? WHERE id=?', n, userId);
  };

  // O dia da semana e a hora a que a pessoa mais treinou nas últimas 12 semanas (pelo menos duas vezes).
  function usual(userId) {
    const slot = one(`SELECT strftime('%w', substr(c.starts,1,10)) wd, substr(c.starts,12,5) time, c.modality, c.format, count(*) n ${FROM}
      AND c.starts<? AND c.starts>=? AND b.attendance IS NOT 'faltou' GROUP BY 1,2,3,4 HAVING n>1 ORDER BY n DESC, max(c.starts) DESC LIMIT 1`, userId, now(), addDays(today(), -84));
    return slot && one(`SELECT c.id FROM classes c WHERE c.cancelled=0 AND c.starts>? AND c.starts<? AND strftime('%w', substr(c.starts,1,10))=? AND substr(c.starts,12,5)=? AND c.modality=? AND c.format=?
      AND (SELECT count(*) FROM bookings b WHERE b.class_id=c.id AND b.status IN ('pendente','confirmada'))<c.capacity
      AND NOT EXISTS (SELECT 1 FROM bookings b JOIN classes k ON k.id=b.class_id WHERE b.user_id=? AND k.cancelled=0 AND b.status IN ('pendente','confirmada','espera') AND k.starts<c.ends AND k.ends>c.starts)
      ORDER BY c.starts LIMIT 1`, now(), addDays(today(), 15), slot.wd, slot.time, slot.modality, slot.format, userId)?.id;
  }

  // Planos a sugerir: a quem não tem nada, ou a quem já usou as aulas desta semana. Nunca com um pedido por tratar.
  function offer(user, passes) {
    if (passes.some((p) => p.state === 'pedido')) return null;
    const live = passes.filter((p) => ['ativo', 'futuro'].includes(p.state));
    const monthly = all(`SELECT * FROM plans WHERE active=1 AND kind='mensal' ORDER BY price`);
    if (!live.length) {
      const list = monthly.length ? monthly : all(`SELECT * FROM plans WHERE active=1 ORDER BY price`);
      return list.length ? { why: 'novo', plans: list.slice(0, 2) } : null;
    }
    const now1 = live.find((p) => p.kind === 'mensal' && p.state === 'ativo');
    if (!now1?.weekly || now1.week < now1.weekly) return null;
    const more = monthly.find((p) => (!p.weekly || p.weekly > now1.weekly) && (!p.modality || p.modality === now1.modality) && (!p.format || p.format === now1.format) && (!p.people || (now1.people && p.people >= now1.people)));
    return more ? { why: 'mais', plans: [more], used: now1.weekly } : null;
  }

  return { rhythm, setGoal, usual, offer };
}
