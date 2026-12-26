// O que dá vontade de voltar: a semana, as semanas seguidas, o horário habitual e o plano certo.
import { goalRings, hidden, html, icon, post } from './ui.js';
import { aulas, covers, euro, terms } from './tipos.js';
import { fmtDay } from './time.js';

const LETTERS = ['S', 'T', 'Q', 'Q', 'S', 'S', 'D'];
const treinos = (n) => `${n} ${n === 1 ? 'treino' : 'treinos'}`;
const STATE = { feito: 'treino feito', marcado: 'aula marcada', '': 'sem aula' };

export function weekCard(r) {
  const left = r.goal - r.done - r.booked;
  const say = r.done >= r.goal ? 'Semana fechada: cumpriste o objetivo!'
    : left <= 0 ? 'Já tens a semana toda marcada.'
      : !r.open ? (r.ahead ? `Na próxima semana já tens ${treinos(r.ahead)} à tua espera.` : 'Prepara já a próxima semana: escolhe um dia no calendário.')
      : `${left === 1 ? 'Falta' : 'Faltam'}${r.booked ? ' marcar' : ''} ${left === 1 ? 'uma aula' : aulas(left)} para fechares a semana.`;
  return html`<section class="ritmo ${r.done >= r.goal ? 'cumprido' : ''}" aria-label="A tua semana">${goalRings(r.done, r.goal)}
<div class="ritmo-semana"><h2>A tua semana</h2><p class="conta"><b>${r.done}</b> de ${treinos(r.goal)}</p>
<ol class="passos">${r.days.map((d, i) => html`<li class="${d.state} ${d.today ? 'hoje' : ''}"><span class="oculto">${fmtDay(d.day)}: ${STATE[d.state]}</span><i aria-hidden="true">${d.state === 'feito' ? icon('certo') : LETTERS[i]}</i></li>`)}</ol>
<p class="dizer">${say}</p>
<details class="objetivo"><summary>Mudar objetivo</summary><form method="post" action="/objetivo"><div class="botoes">${[1, 2, 3, 4, 5].map((n) => html`<button name="objetivo" value="${n}" class="mini ${n === r.goal ? 'branco' : 'vidro'}" aria-label="${treinos(n)} por semana">${n}</button>`)}</div><small>Treinos por semana</small></form></details></div>
<dl class="marcos"><div><dt>${r.streak === 1 ? 'semana seguida a treinar' : 'semanas seguidas a treinar'}</dt><dd>${r.streak}</dd></div>
<div><dt>${r.next ? `treinos no total. ${r.missing === 1 ? 'Falta 1' : `Faltam ${r.missing}`} para ${r.next === 1 ? 'o primeiro' : `os ${r.next}`}.` : 'treinos no total'}</dt><dd>${r.total}</dd></div></dl></section>`;
}

export const usualCard = (c, row) => c && html`<section class="habitual"><h2>O teu horário habitual tem vaga</h2><p class="fino">${fmtDay(c.starts)}</p>${row(c)}</section>`;

export const offerCard = (o) => o && html`<section class="oferta"><h2>${o.why === 'mais' ? 'Queres treinar mais?' : 'Treina todas as semanas'}</h2>
<p>${o.why === 'mais' ? `Já usaste ${o.used === 1 ? 'a tua aula' : `as tuas ${aulas(o.used)}`} desta semana. Com este plano podes marcar mais.` : 'Com um plano tens as aulas incluídas e só pagas uma vez, no estúdio.'}</p>
${o.plans.map((p) => html`<div class="aula"><span class="info"><b>${p.name}</b><span>${terms(p)}</span><span>${covers(p)}</span></span><b class="preco">${euro(p.price)}${p.kind === 'mensal' && html`<small> por mês</small>`}</b>${post('/packs/pedir', 'Pedir', 'mini', hidden('plan_id', p.id))}</div>`)}
<p class="fino">Pedir não te obriga a nada: o estúdio confirma contigo. <a href="/packs">Ver todos os planos</a></p></section>`;
