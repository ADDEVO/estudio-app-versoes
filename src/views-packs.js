import { FORMAT, METHODS, MODALITY, aulas, covers, euro, terms } from './tipos.js';
import { avatar, check, field, hidden, html, icon, post, spring } from './ui.js';
import { addDays, fmtDate, fmtMonth, monthEnd, today } from './time.js';

const STATE = { pedido: ['À espera do estúdio', 'espera'], futuro: ['Começa em breve', ''], ativo: ['Ativo', 'bom'], gasto: ['Sem aulas', 'espera'], terminado: ['Terminado', ''], anulado: ['Anulado', 'mau'] };
const typed = (cents) => String(cents / 100).replace('.', ',');
const chip = (p) => html`<span class="estado ${STATE[p.state][1]}">${STATE[p.state][0]}</span>`;
const dates = (p) => p.state === 'futuro' ? `De ${fmtDate(p.starts)} a ${fmtDate(p.ends)}` : p.state === 'terminado' ? `Terminou em ${fmtDate(p.ends)}` : `Até ${fmtDate(p.ends)}`;
const left = (p) => p.kind === 'pack' ? `${p.left} de ${aulas(p.credits)} por usar` : p.weekly ? `${p.week} de ${aulas(p.weekly)} esta semana` : 'Sem limite de aulas';

// Cartão do passe do aluno. A mola mostra as aulas por usar (pack) ou as desta semana (mensalidade).
export const passCard = (p) => {
  const [n, total, unit] = p.kind === 'pack' ? [p.left, p.credits, `de ${aulas(p.credits)} por usar`] : p.weekly ? [p.week, p.weekly, `de ${aulas(p.weekly)} esta semana`] : [null, 0, ''];
  return html`<article class="passe"><header><div><h3>${p.name}</h3><p>${covers(p)}</p></div>${chip(p)}</header>
${p.state === 'pedido' ? html`<p>Paga no estúdio: ${euro(p.price)}. Fica ativo quando o estúdio confirmar.</p>${post(`/packs/${p.id}/desistir`, 'Desistir do pedido', 'claro mini')}`
    : html`${n === null ? html`<p class="num">Sem limite<span>de aulas</span></p>` : html`<p class="num">${n}<span>${unit}</span></p>${total <= 20 && spring(total, Math.min(n, total))}`}
<p class="fino">${dates(p)}${!p.paid_on && p.price > 0 && html` · <b>por pagar: ${euro(p.price)}</b>`}</p>`}</article>`;
};

export function packsPage({ list, plans, s }) {
  const live = list.filter((p) => ['pedido', 'futuro', 'ativo', 'gasto'].includes(p.state)), old = list.filter((p) => p.state === 'terminado');
  const waiting = list.some((p) => p.state === 'pedido');
  return html`<h1>Plano e packs</h1>${live.length ? html`<div class="passes">${live.map(passCard)}</div>` : html`<p class="nada">Ainda não tens nenhum pack ou mensalidade.</p>`}
${plans.length > 0 && html`<section class="painel"><h2>Comprar</h2><p class="fino">${waiting ? 'Já tens um pedido à espera. Podes fazer outro depois de o estúdio o tratar.' : 'Pedes aqui e pagas no estúdio.'}</p>
${plans.map((p) => html`<div class="aula plano"><span class="info"><b>${p.name}</b><span>${terms(p)}</span><span>${covers(p)}</span>${rulesText(p)}</span><b class="preco">${euro(p.price)}</b>${!waiting && post('/packs/pedir', 'Pedir', 'mini', hidden('plan_id', p.id))}</div>`)}</section>`}
${s.noShowCharges && live.length > 0 && html`<p class="fino">Se cancelares dentro do prazo, a aula volta ao teu pack. Se faltares, conta como usada.</p>`}
${old.length > 0 && html`<h2 class="sep">Anteriores</h2>${old.map((p) => html`<div class="aula"><span class="info"><b>${p.name}</b><span>${dates(p)}</span></span><span class="estado">${p.kind === 'pack' ? `${p.used} de ${p.credits} usadas` : `${p.used} usadas`}</span></div>`)}`}`;
}

// Na página da aula: o que vai acontecer ao pack se a pessoa marcar.
export const passNote = ({ pass, why }, s) => !s.packs ? '' : pass
  ? html`<p class="fino">${pass.kind === 'pack' ? `Desconta 1 aula: ${pass.name}, ${aulas(pass.left)} por usar.` : `Incluída em: ${pass.name}.`}</p>`
  : html`<p class="fino">${why} ${s.requirePass ? '' : 'Podes marcar e pagar à parte no estúdio. '}<a href="/packs">Ver packs</a></p>`;

// ---------- Administração ----------
const pick = (name, o, first, sel = '') => html`<select name="${name}">${first !== null && html`<option value="">${first}</option>`}${Object.entries(o).map(([k, l]) => html`<option value="${k}" ${k === sel && 'selected'}>${l}</option>`)}</select>`;
const payForm = (p) => html`<form class="emlinha" method="post" action="/admin/packs/${p.id}/pagar"><label class="campo">Pago por${pick('method', METHODS, null)}</label><button class="mini">Registar pagamento</button></form>`;

const rulesText = (p) => p.rules && html`<p class="regras">${p.rules}</p>`;
// O plano mensal na ficha do cliente. Os instrutores veem o plano e as regras, mas não os valores.
export function planBox({ x, plan: p, plans, admin }) {
  const monthly = plans.filter((k) => k.kind === 'mensal'), next = addDays(monthEnd(today()), 1);
  return html`<section class="painel" id="plano"><h2>Plano mensal</h2>
${p ? html`<div class="aula"><span class="info"><b>${p.name}</b><span>${terms(p)}</span><span>${covers(p)}</span></span>${admin && html`<b class="preco">${euro(p.price)}<small> por mês</small></b>`}</div>${rulesText(p)}
${admin && html`${p.price !== p.base && html`<p class="fino">Preço base do plano: ${euro(p.base)}.</p>`}${p.owed.map((m) => html`<div class="aula"><span class="info"><b>${fmtMonth(m.starts)}</b><span>${euro(m.price)} por pagar</span></span>${payForm(m)}</div>`)}
${!p.owed.length && p.current && html`<p class="nota bom">${fmtMonth(p.current.starts)}: ${p.current.price ? 'pago' : 'sem valor a pagar'}.</p>`}
<details><summary>Mudar o preço desta pessoa</summary><form class="emlinha" method="post" action="/equipa/alunos/${x.id}/preco">${field('Preço por mês (€)', 'price', html`required inputmode="decimal" maxlength="8" value="${typed(p.price)}"`)}<button>Guardar preço</button></form><p class="fino">Vale para os meses por pagar e para os seguintes. O que já foi pago não muda.</p></details>`}`
    : html`<p class="nada">Sem plano mensal.</p>`}
${admin && (!x.active ? html`<p class="fino">Ativa o cliente para lhe dares um plano.</p>` : monthly.length ? html`<details ${!p && 'open'}><summary>${p ? 'Mudar de plano' : 'Escolher plano'}</summary><form class="form" method="post" action="/equipa/alunos/${x.id}/plano">
<label class="campo">Plano${pick('plan_id', Object.fromEntries(monthly.map((k) => [k.id, `${k.name}, ${euro(k.price)}`])), null, p?.id)}</label>
<div class="par">${field('Preço por mês para esta pessoa (€)', 'price', html`inputmode="decimal" maxlength="8"`, 'Vazio: usa o preço base.')}${field('Começa em', 'starts', html`type="date" required value="${p ? next : today()}"`)}</div>
<div class="par">${field('Valor do primeiro mês (€)', 'first_price', html`inputmode="decimal" maxlength="8"`, 'Só se for diferente, por começar a meio.')}<label class="campo">Pagamento do primeiro mês${pick('method', METHODS, 'Ainda por pagar')}</label></div>
<button>Guardar plano</button></form></details>` : html`<p class="fino"><a href="/admin/packs">Cria primeiro um plano mensal.</a></p>`)}
${admin && p && html`<details><summary>Terminar o plano</summary><p>Continua válido até ao fim deste mês e deixa de se renovar.</p>${post(`/equipa/alunos/${x.id}/fim-do-plano`, 'Terminar no fim do mês', 'perigo')}</details>`}</section>`;
}
// No perfil do próprio cliente.
export const myPlan = (p) => html`<section class="painel"><h2>O teu plano</h2><div class="aula"><span class="info"><b>${p.name}</b><span>${terms(p)}</span><span>${covers(p)}</span></span><b class="preco">${euro(p.price)}<small> por mês</small></b></div>
${rulesText(p)}${p.owed.length ? html`<p class="nota espera">Por pagar: ${p.owed.map((m) => `${fmtMonth(m.starts)}, ${euro(m.price)}`).join('; ')}</p>` : p.current && html`<p class="nota bom">${fmtMonth(p.current.starts)}: em dia.</p>`}
<p class="fino">${p.from > today() ? `Começa em ${fmtDate(p.from)}. ` : ''}Renova-se no dia 1 de cada mês e é pago no estúdio, no início do mês.</p></section>`;

const planForm = (v, action, label) => html`<form class="form plano-form" method="post" action="${action}">
<div class="escolha">${[['mensal', 'Plano mensal'], ['pack', 'Pack de aulas']].map(([k, l]) => html`<label><input type="radio" name="kind" value="${k}" ${(v.kind || 'mensal') === k && 'checked'}><span>${l}</span></label>`)}</div>
${field('Nome', 'name', html`required maxlength="60" value="${v.name}" placeholder="Por exemplo, Plano 3 pessoas, 2x por semana"`)}
<div class="par"><div class="so-pack">${field('Número de aulas', 'credits', html`type="number" min="1" max="200" value="${v.credits ?? 10}"`)}</div>
<div class="so-pack">${field('Validade (dias)', 'days', html`type="number" min="1" max="730" value="${v.days ?? 90}"`)}</div>
<div class="so-mensal">${field('Aulas por semana', 'weekly', html`type="number" min="1" max="14" value="${v.weekly}"`, 'Vazio: sem limite.')}</div>
${field('Pessoas por aula', 'people', html`type="number" min="1" max="100" value="${v.people}"`, 'Por exemplo, 3. Vazio: qualquer aula.')}
${field('Preço base (€)', 'price', html`required inputmode="decimal" maxlength="8" value="${v.price}"`)}</div>
<div class="par"><label class="campo">Modalidade${pick('modality', MODALITY, 'Todas', v.modality)}</label><label class="campo">Tipo${pick('format', FORMAT, 'Grupo e individual', v.format)}</label></div>
<label class="campo">Regras<textarea name="rules" rows="4" maxlength="1000" placeholder="Por exemplo: pagamento até ao dia 8. As faltas não passam para o mês seguinte.">${v.rules}</textarea><small>O cliente lê este texto no perfil.</small></label><button>${label}</button></form>`;

export function packsAdminPage({ plans, requests, unpaid, ending, money, active, s, v = {} }) {
  const who = (p, extra) => html`<span class="info"><b><a href="/equipa/alunos/${p.user_id}">${p.student}</a></b><span>${p.name}${extra}</span></span>`;
  return html`<h1>Planos e packs</h1>
<dl class="numeros"><div><dt>Recebido este mês</dt><dd>${euro(money.received)}</dd></div><div><dt>Por pagar</dt><dd>${euro(money.owed)}</dd></div><div><dt>Ativos</dt><dd>${active}</dd></div></dl>
${requests.length > 0 && html`<section class="painel destaque"><h2>Pedidos dos clientes</h2>${requests.map((p) => html`<div class="aula">${who(p, `, ${euro(p.price)}`)}
<form class="emlinha" method="post" action="/admin/packs/${p.id}/aceitar"><label class="campo">Pagamento${pick('method', METHODS, 'Ainda por pagar')}</label><button class="mini">Ativar</button></form>${post(`/admin/packs/${p.id}/recusar`, 'Recusar', 'claro mini')}</div>`)}</section>`}
${unpaid.length > 0 && html`<section class="painel"><h2>Por pagar</h2>${unpaid.map((p) => html`<div class="aula">${who(p, `${p.month ? `, ${fmtMonth(p.starts)}` : ''}, ${euro(p.price)}`)}${payForm(p)}</div>`)}</section>`}
${ending.length > 0 && html`<section class="painel"><h2>A acabar</h2><p class="fino">Terminam nos próximos 7 dias ou já não têm aulas.</p>${ending.map((p) => html`<div class="aula">${who(p, `. ${left(p)}. ${dates(p)}`)}${renew(p)}</div>`)}</section>`}
<section class="painel"><h2>O que vendes</h2>${plans.length ? plans.map((p) => html`<div class="aula plano ${p.active ? '' : 'anulada'}"><span class="info"><b>${p.name}</b><span>${terms(p)}</span><span>${covers(p)}</span>${rulesText(p)}</span><b class="preco">${euro(p.price)}</b>${!p.active && html`<span class="estado">Não está à venda</span>`}
<details class="largo"><summary>Editar</summary><p class="fino">O que já foi comprado mantém as condições. Nos planos mensais, as regras novas valem na renovação seguinte e o preço de cada pessoa não muda.</p>${planForm({ ...p, price: typed(p.price) }, `/admin/packs/planos/${p.id}`, 'Guardar')}
<div class="botoes">${post(`/admin/packs/planos/${p.id}/${p.active ? 'parar' : 'vender'}`, p.active ? 'Deixar de vender' : 'Voltar a vender', 'claro mini')}${!p.sold && post(`/admin/packs/planos/${p.id}/apagar`, 'Apagar', 'perigo mini')}</div></details></div>`)
    : html`<p class="nada">Ainda não criaste nenhum. Uma aula avulsa ou de experiência também pode ser um pack de 1 aula.</p>`}</section>
<section class="painel"><h2>Criar plano ou pack</h2>${planForm(v, '/admin/packs/planos', 'Criar')}</section>
<section class="painel"><h2>Regras</h2><form class="form" method="post" action="/admin/packs/regras">
${check('require_pass', s.requirePass, 'Só pode marcar quem tem pack ou mensalidade válida', 'Desligado, quem não tem marca na mesma e paga à parte.')}
${check('no_show_charges', s.noShowCharges, 'Uma falta conta como aula usada', 'Quem cancela dentro do prazo recebe sempre a aula de volta.')}<button>Guardar regras</button></form></section>
<p class="fino">Aqui só fica o registo dos pagamentos. As faturas são passadas à parte.</p>`;
}
const renew = (p) => post(`/equipa/alunos/${p.user_id}/packs`, 'Renovar', 'claro mini', hidden('plan_id', p.plan_id));

// Na ficha do aluno. Os professores veem o que resta; os valores e as alterações são só da administração.
export const studentPacks = ({ x, list, plans, admin }) => html`<section class="painel"><h2>Packs e meses</h2>
${list.length ? list.map((p) => html`<div class="aula"><span class="info"><b>${p.name}</b>${p.state === 'pedido' ? html`<span>Pedido por tratar</span>` : html`<span>${left(p)}</span><span>${dates(p)}</span>`}
${admin && p.state !== 'pedido' && html`<span>${euro(p.price)}, ${p.paid_on ? `pago em ${fmtDate(p.paid_on)} (${METHODS[p.method]})` : 'por pagar'}</span>`}</span>${chip(p)}
${admin && p.state === 'pedido' && html`<a class="btn claro mini" href="/admin/packs">Tratar pedido</a>`}
${admin && p.status === 'ativo' && html`<details class="largo"><summary>Editar</summary>${p.paid_on ? post(`/admin/packs/${p.id}/pagar`, 'Anular o registo de pagamento', 'claro mini') : payForm(p)}
<form class="emlinha" method="post" action="/admin/packs/${p.id}/editar">${field('Válido até', 'ends', html`type="date" required value="${p.ends}"`)}${p.kind === 'pack' && field('Total de aulas', 'credits', html`type="number" required min="1" max="200" value="${p.credits}"`)}${p.kind === 'mensal' && field('Aulas por semana (vazio: sem limite)', 'weekly', html`type="number" min="1" max="14" value="${p.weekly}"`)}${field('Valor (€)', 'price', html`required inputmode="decimal" maxlength="8" value="${typed(p.price)}"`)}<button class="mini">Guardar</button></form>
${!p.month && renew(p)}<details><summary>Anular pack</summary><p class="fino">Não dá para desfazer. As aulas já marcadas mantêm o lugar, mas ficam sem pack.</p>${post(`/admin/packs/${p.id}/anular`, 'Sim, anular', 'perigo mini')}</details></details>`}</div>`) : html`<p class="nada">Sem packs.</p>`}
${admin && plans.some((p) => p.kind === 'pack') && html`<details><summary>Vender pack de aulas</summary><form class="form" method="post" action="/equipa/alunos/${x.id}/packs">
<label class="campo">Pack${pick('plan_id', Object.fromEntries(plans.filter((p) => p.kind === 'pack').map((p) => [p.id, `${p.name}, ${euro(p.price)}`])), null)}</label>
<div class="par">${field('Começa em', 'starts', html`type="date" value="${today()}"`)}<label class="campo">Pagamento${pick('method', METHODS, 'Ainda por pagar')}</label></div>
<p class="fino">As aulas já marcadas dentro da validade são descontadas.</p><button>Ativar</button></form></details>`}</section>`;
