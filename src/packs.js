// Packs (N aulas com validade) e mensalidades (1 mês, com ou sem limite por semana).
// plans: o que o estúdio vende. passes: o que cada aluno tem, com as condições do dia da compra.
import { FORMAT, METHODS, MODALITY, aulas, euro, fail, terms } from './tipos.js';
import { addDays, addMonths, fmtDate, fmtMonth, isDay, monday, monthEnd, monthLater, now, today } from './time.js';

export function makePacks({ one, all, run, atomic, settings }) {
  // Não há contador guardado: as aulas usadas contam-se pelas marcações. Assim, uma marcação cancelada devolve a aula sozinha.
  const COUNTS = `b.status IN ('pendente','confirmada') AND c.cancelled=0
    AND (b.attendance IS NOT 'faltou' OR (SELECT value FROM settings WHERE key='no_show_charges')='1')`;
  const USED = `(SELECT count(*) FROM bookings b JOIN classes c ON c.id=b.class_id WHERE b.pass_id=p.id AND ${COUNTS})`;
  // Conta por plano, e não por passe, para uma renovação a meio da semana não dar aulas a dobrar.
  const usedInWeek = (p, day) => one(`SELECT count(*) n FROM bookings b JOIN classes c ON c.id=b.class_id JOIN passes q ON q.id=b.pass_id
    WHERE q.user_id=? AND q.plan_id=? AND ${COUNTS} AND c.starts>=? AND c.starts<?`, p.user_id, p.plan_id, monday(day), addDays(monday(day), 7)).n;

  function passes(where, ...args) {
    const t = today();
    return all(`SELECT p.*, u.name student, ${USED} used FROM passes p JOIN users u ON u.id=p.user_id WHERE ${where} ORDER BY p.ends DESC, p.id DESC`, ...args).map((p) => {
      const left = p.credits === null ? null : Math.max(0, p.credits - p.used);
      const state = p.status !== 'ativo' ? p.status : p.ends < t ? 'terminado' : p.starts > t ? 'futuro' : left === 0 ? 'gasto' : 'ativo';
      return { ...p, left, state, week: p.weekly && state === 'ativo' ? usedInWeek(p, t) : 0 };
    });
  }

  // Que passe paga esta aula? Devolve { pass } ou { why } com a razão, para mostrar ao aluno.
  function check(userId, c) {
    const day = c.starts.slice(0, 10);
    let list = passes(`p.user_id=? AND p.status='ativo' AND p.modality IN ('',?) AND p.format IN ('',?)
      AND (p.people IS NULL OR p.people>=?)`, userId, c.modality, c.format, c.capacity);
    if (!list.length) return { why: 'Não tens um pack ou mensalidade para esta aula.' };
    list = list.filter((p) => p.starts <= day && p.ends >= day);
    if (!list.length) return { why: 'O teu pack ou mensalidade não está válido no dia desta aula.' };
    list = list.filter((p) => p.left !== 0);
    if (!list.length) return { why: 'Já usaste todas as aulas do teu pack.' };
    list = list.filter((p) => !p.weekly || usedInWeek(p, day) < p.weekly);
    if (!list.length) return { why: 'Já usaste as aulas da tua mensalidade nessa semana.' };
    // Primeiro a mensalidade, depois o pack que acaba mais cedo.
    return { pass: list.sort((a, b) => (a.credits !== null) - (b.credits !== null) || a.ends.localeCompare(b.ends) || a.id - b.id)[0] };
  }

  // Desconta as aulas já marcadas que ainda não tinham passe.
  function attach(id) {
    const p = one('SELECT * FROM passes WHERE id=?', id);
    let n = 0;
    for (const b of all(`SELECT c.*, b.id bid FROM bookings b JOIN classes c ON c.id=b.class_id WHERE b.user_id=? AND b.pass_id IS NULL
      AND b.status IN ('pendente','confirmada') AND c.cancelled=0 AND c.starts>=? AND c.starts<? ORDER BY c.starts`, p.user_id, p.starts, addDays(p.ends, 1)))
      if (check(p.user_id, b).pass?.id === id) { run('UPDATE bookings SET pass_id=? WHERE id=?', id, b.bid); n++; }
    return n;
  }

  const int = (v, min, max, m) => { const n = Number(v); return String(v ?? '').trim() && Number.isInteger(n) && n >= min && n <= max ? n : fail(m); };
  const cents = (v) => {
    const s = String(v ?? '').trim().replace(',', '.');
    return /^\d{1,5}(\.\d{1,2})?$/.test(s) ? Math.round(Number(s) * 100) : fail('Indica o preço em euros, por exemplo 45 ou 45,50.');
  };
  function savePlan(f, id = null) {
    const name = String(f.name || '').trim().slice(0, 60);
    if (!name) fail('Dá um nome ao pack.');
    if (!['pack', 'mensal'].includes(f.kind)) fail('Escolhe pack ou mensalidade.');
    const price = cents(f.price);
    const people = String(f.people || '').trim() ? int(f.people, 1, 100, 'As pessoas por aula têm de estar entre 1 e 100. Deixa vazio para servir em qualquer aula.') : null;
    const pack = f.kind === 'pack', has = (o, v) => Object.hasOwn(o, v ?? '') ? v : '';
    const v = [name, f.kind, pack ? int(f.credits, 1, 200, 'Indica quantas aulas tem o pack, entre 1 e 200.') : null,
      pack || !String(f.weekly || '').trim() ? null : int(f.weekly, 1, 14, 'As aulas por semana têm de estar entre 1 e 14. Deixa vazio para não haver limite.'),
      pack ? int(f.days, 1, 730, 'A validade tem de estar entre 1 e 730 dias.') : null,
      price, has(MODALITY, f.modality), people ? (people === 1 ? 'individual' : 'grupo') : has(FORMAT, f.format), people, String(f.rules || '').trim().slice(0, 1000)];
    if (id) { if (!run('UPDATE plans SET name=?, kind=?, credits=?, weekly=?, days=?, price=?, modality=?, format=?, people=?, rules=? WHERE id=?', ...v, id).changes) fail('Pack não encontrado.'); }
    else run('INSERT INTO plans (name,kind,credits,weekly,days,price,modality,format,people,rules) VALUES (?,?,?,?,?,?,?,?,?,?)', ...v);
  }

  const planAction = (id, action) => atomic(() => {
    if (action === 'apagar') {
      if (one('SELECT 1 x FROM passes WHERE plan_id=? UNION SELECT 1 FROM users WHERE plan_id=?', id, id)) fail('Já houve clientes com este pack, por isso não dá para apagar. Podes deixar de o vender.');
      run('DELETE FROM plans WHERE id=?', id);
    } else if (['parar', 'vender'].includes(action)) run('UPDATE plans SET active=? WHERE id=?', action === 'vender' ? 1 : 0, id);
    else fail('Ação desconhecida.');
  });

  const insert = (userId, planId) => {
    const plan = one('SELECT * FROM plans WHERE id=? AND active=1', Number(planId) || 0) || fail('Escolhe um pack.');
    return Number(run(`INSERT INTO passes (user_id,plan_id,name,kind,credits,weekly,days,price,modality,format,people,rules,status) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,'pedido')`,
      userId, plan.id, plan.name, plan.kind, plan.credits, plan.weekly, plan.days, plan.price, plan.modality, plan.format, plan.people, plan.rules).lastInsertRowid);
  };
  const pay = (id, method) => {
    if (method && !Object.hasOwn(METHODS, method)) fail('Escolhe a forma de pagamento.');
    run('UPDATE passes SET paid_on=?, method=? WHERE id=?', method ? today() : null, method || null, id);
  };
  // Sem data indicada, uma mensalidade renovada começa quando a anterior acaba.
  function start(id, { starts, method }, mail) {
    const p = one('SELECT * FROM passes WHERE id=?', id);
    if (starts && !isDay(starts)) fail('Indica o dia em que começa.');
    const last = p.kind === 'mensal' && one(`SELECT max(ends) d FROM passes WHERE user_id=? AND plan_id=? AND status='ativo' AND ends>=?`, p.user_id, p.plan_id, today()).d;
    const from = starts || (last ? addDays(last, 1) : today()), ends = p.kind === 'mensal' ? monthLater(from) : addDays(from, p.days - 1);
    if (ends < today()) fail('Com essa data, a validade já tinha terminado.');
    run(`UPDATE passes SET status='ativo', starts=?, ends=? WHERE id=?`, from, ends, id);
    pay(id, method);
    const n = attach(id);
    mail(p.user_id, `${p.name}: já podes usar`, `Válido de ${fmtDate(from)} a ${fmtDate(ends)}.${n ? `\n\nDescontámos ${aulas(n)} que já tinhas marcado.` : ''}${method || !p.price ? '' : `\n\nFica por pagar: ${euro(p.price)}.`}`, '/packs');
    return { from, ends, n };
  }

  // ---------- Mensalidade que se renova ----------
  // Vale de um dia até ao fim do mês. Fica por pagar até o estúdio registar o pagamento.
  function monthPass(userId, planId, from, price) {
    const p = one('SELECT * FROM plans WHERE id=?', planId);
    const id = Number(run(`INSERT INTO passes (user_id,plan_id,name,kind,weekly,price,modality,format,people,rules,status,starts,ends,month) VALUES (?,?,?,'mensal',?,?,?,?,?,?,'ativo',?,?,?)`,
      userId, p.id, p.name, p.weekly, price, p.modality, p.format, p.people, p.rules, from, monthEnd(from), from.slice(0, 7)).lastInsertRowid);
    attach(id);
    return id;
  }
  // Fecha o que está em vigor a partir de um dia, para não haver dois planos ao mesmo tempo.
  function closeMonths(userId, from) {
    for (const p of all(`SELECT * FROM passes WHERE user_id=? AND month IS NOT NULL AND status='ativo' AND ends>=?`, userId, from)) {
      if (p.starts >= from) {
        run('UPDATE bookings SET pass_id=NULL WHERE pass_id=?', p.id);
        // Um mês já pago fica no histórico; um por pagar deixa de existir.
        run(p.paid_on ? `UPDATE passes SET status='anulado' WHERE id=?` : 'DELETE FROM passes WHERE id=?', p.id);
      }
      else { run('UPDATE passes SET ends=? WHERE id=?', addDays(from, -1), p.id); release(p.id, `${from}T00:00`); }
    }
  }
  // Ao reativar um cliente, recupera o mês que já tinha, para não o cobrar duas vezes.
  function reopenMonths(userId) {
    const u = one('SELECT * FROM users WHERE id=?', userId), m = today().slice(0, 7);
    if (!u.plan_id) return;
    const list = all(`SELECT * FROM passes WHERE user_id=? AND plan_id=? AND ((month=? AND status='ativo') OR (month>? AND status='anulado' AND paid_on IS NOT NULL))`, userId, u.plan_id, m, m);
    for (const p of list) { run(`UPDATE passes SET status='ativo', ends=? WHERE id=?`, monthEnd(p.starts), p.id); attach(p.id); }
    if (!list.some((p) => p.month === m)) run('UPDATE users SET plan_from=max(plan_from, ?) WHERE id=?', today(), userId);
  }
  function putPlan(userId, f, mail) {
    if (!one(`SELECT 1 x FROM users WHERE id=? AND role='aluno' AND deleted=0 AND active=1`, userId)) fail('Só um cliente ativo pode ter um plano.');
    const plan = one(`SELECT * FROM plans WHERE id=? AND active=1 AND kind='mensal'`, Number(f.plan_id) || 0) || fail('Escolhe um plano mensal.');
    const price = String(f.price ?? '').trim() ? cents(f.price) : plan.price, from = f.starts || today();
    if (!isDay(from) || from < `${today().slice(0, 7)}-01` || from > addDays(today(), 365)) fail('O plano pode começar neste mês ou no próximo ano, no máximo.');
    const first = String(f.first_price ?? '').trim() ? cents(f.first_price) : price;
    closeMonths(userId, from);
    run('UPDATE users SET plan_id=?, plan_price=?, plan_from=? WHERE id=?', plan.id, price, from, userId);
    const id = monthPass(userId, plan.id, from, first);
    if (f.method) pay(id, f.method);
    mail(userId, `O teu plano: ${plan.name}`, `Começa em ${fmtDate(from)} e renova-se no início de cada mês.\n\nPreço: ${euro(price)} por mês.${first !== price ? ` No primeiro mês: ${euro(first)}.` : ''}${plan.rules ? `\n\n${plan.rules}` : ''}`, '/perfil');
    return from;
  }
  const setPlan = (userId, f) => atomic((mail) => putPlan(userId, f, mail));
  const member = (userId) => one(`SELECT * FROM users WHERE id=? AND role='aluno' AND deleted=0 AND plan_id IS NOT NULL`, userId) || fail('Esta pessoa não tem um plano mensal.');
  // O preço novo vale para os meses seguintes e para os que ainda não foram pagos com o preço antigo.
  const setPrice = (userId, value) => atomic(() => {
    const u = member(userId), price = cents(value);
    run(`UPDATE passes SET price=? WHERE user_id=? AND month IS NOT NULL AND status='ativo' AND paid_on IS NULL AND price=?`, price, userId, u.plan_price);
    run('UPDATE users SET plan_price=? WHERE id=?', price, userId);
  });
  const endPlan = (userId) => atomic(() => {
    member(userId);
    closeMonths(userId, addDays(monthEnd(today()), 1));
    run('UPDATE users SET plan_id=NULL, plan_price=NULL, plan_from=NULL WHERE id=?', userId);
  });
  // Cria a mensalidade do mês e, a partir do dia 25, a do mês seguinte. Pode correr as vezes que for preciso.
  const renewMonths = (t = today()) => atomic((mail) => {
    let n = 0;
    for (const u of all(`SELECT * FROM users WHERE plan_id IS NOT NULL AND active=1 AND deleted=0`))
      for (const m of [t.slice(0, 7), ...(Number(t.slice(8)) >= 25 ? [addMonths(t.slice(0, 7), 1)] : [])]) {
        const from = u.plan_from > `${m}-01` ? u.plan_from : `${m}-01`;
        if (from.slice(0, 7) !== m || one('SELECT 1 x FROM passes WHERE user_id=? AND month=? AND plan_id=? AND starts>=?', u.id, m, u.plan_id, from)) continue;
        const p = one('SELECT * FROM passes WHERE id=?', monthPass(u.id, u.plan_id, from, u.plan_price));
        n++;
        mail(u.id, `Mensalidade de ${fmtMonth(from)}`, `${p.name}, de ${fmtDate(p.starts)} a ${fmtDate(p.ends)}.${p.price ? `\n\nValor: ${euro(p.price)}. Paga no estúdio, no início do mês.` : ''}`, '/perfil');
      }
    return n;
  });

  const sell = (userId, planId, f) => atomic((mail) => {
    if (!one(`SELECT 1 x FROM users WHERE id=? AND role='aluno' AND deleted=0`, userId)) fail('Cliente não encontrado.');
    return start(insert(userId, planId), f, mail);
  });
  const ask = (userId, planId) => atomic((mail) => {
    if (one(`SELECT count(*) n FROM passes WHERE user_id=? AND status='pedido'`, userId).n) fail('Já tens um pedido à espera do estúdio.');
    const p = one('SELECT * FROM passes WHERE id=?', insert(userId, planId)), u = one('SELECT name FROM users WHERE id=?', userId);
    for (const a of all(`SELECT id FROM users WHERE role='admin'`)) mail(a.id, `Pedido: ${p.name}`, `${u.name} pediu ${p.name} (${terms(p)}), ${euro(p.price)}.`, '/admin/packs');
  });
  const requested = (id) => one(`SELECT * FROM passes WHERE id=? AND status='pedido'`, id) || fail('Este pedido já foi tratado.');
  const accept = (id, f) => atomic((mail) => {
    const p = requested(id);
    if (p.kind !== 'mensal') return start(id, f, mail);
    // Um pedido de mensalidade passa a ser o plano do cliente, com o preço que ele viu.
    run('DELETE FROM passes WHERE id=?', id);
    const from = putPlan(p.user_id, { plan_id: p.plan_id, price: String(p.price / 100), method: f.method }, mail);
    return { from, ends: monthEnd(from), n: 0 };
  });
  const refuse = (id, userId = null) => atomic((mail) => {
    const p = requested(id);
    if (userId && p.user_id !== userId) fail('Este pedido já foi tratado.');
    run('DELETE FROM passes WHERE id=?', id);
    if (!userId) mail(p.user_id, `${p.name}: pedido não aceite`, 'O estúdio não aceitou este pedido. Fala connosco para saberes mais.', '/packs');
  });

  const active = (id) => one(`SELECT * FROM passes WHERE id=? AND status='ativo'`, id) || fail('Pack não encontrado.');
  // Solta as marcações futuras de um passe. A pessoa mantém o lugar, mas a aula fica sem pack.
  const release = (id, after) => Number(run(`UPDATE bookings SET pass_id=NULL WHERE pass_id=? AND class_id IN (SELECT id FROM classes WHERE starts>=?)`, id, after).changes);
  const editPass = (id, f) => atomic(() => {
    const p = active(id), used = passes('p.id=?', id)[0].used;
    if (!isDay(f.ends) || f.ends < p.starts) fail('A validade tem de ser depois do início.');
    const credits = p.credits === null ? null : int(f.credits, 1, 200, 'O número de aulas tem de estar entre 1 e 200.');
    const weekly = p.kind !== 'mensal' || !String(f.weekly || '').trim() ? null : int(f.weekly, 1, 14, 'As aulas por semana têm de estar entre 1 e 14. Deixa vazio para não haver limite.');
    if (credits !== null && credits < used) fail(`Já foram usadas ${aulas(used)}. O total não pode ser menor.`);
    run('UPDATE passes SET ends=?, credits=?, weekly=?, price=?, warned=0 WHERE id=?', f.ends, credits, weekly, cents(f.price ?? p.price / 100), id);
    release(id, `${addDays(f.ends, 1)}T00:00`);
    attach(id);
  });
  const payPass = (id, method) => atomic(() => { active(id); pay(id, method); });
  const voidPass = (id) => atomic(() => { active(id); run(`UPDATE passes SET status='anulado' WHERE id=?`, id); return release(id, now()); });

  // Aviso único, uma semana antes de acabar. Não vai a quem já renovou nem a quem já usou tudo.
  const warnPasses = () => atomic((mail) => {
    const t = today(), list = passes(`p.status='ativo' AND p.month IS NULL AND p.warned=0 AND p.ends>=? AND p.ends<=? AND julianday(p.ends)-julianday(p.starts)>14 AND u.reminders=1 AND u.deleted=0
      AND NOT EXISTS (SELECT 1 FROM passes n WHERE n.user_id=p.user_id AND n.plan_id=p.plan_id AND n.status='ativo' AND n.ends>p.ends)`, t, addDays(t, 7)).filter((p) => p.left !== 0);
    for (const p of list) {
      run('UPDATE passes SET warned=1 WHERE id=?', p.id);
      mail(p.user_id, `${p.name}: termina em breve`, `É válido até ${fmtDate(p.ends)}.${p.left ? ` Ainda tens ${aulas(p.left)} por usar.` : ''}`, '/packs');
    }
    return list.length;
  });

  const money = () => ({
    received: one(`SELECT coalesce(sum(price),0) n FROM passes WHERE status='ativo' AND paid_on>=?`, `${today().slice(0, 7)}-01`).n,
    owed: one(`SELECT coalesce(sum(price),0) n FROM passes WHERE status='ativo' AND paid_on IS NULL`).n,
  });
  const saveRules = (f) => atomic(() => {
    if (f.require_pass && !settings().packs) fail('Cria primeiro um pack ou mensalidade.');
    for (const k of ['require_pass', 'no_show_charges']) run('UPDATE settings SET value=? WHERE key=?', f[k] ? '1' : '0', k);
  });

  return { setPlan, setPrice, endPlan, renewMonths, closeMonths, reopenMonths, passes, check, savePlan, planAction, sell, ask, accept, refuse, editPass, payPass, voidPass, warnPasses, money, saveRules };
}
