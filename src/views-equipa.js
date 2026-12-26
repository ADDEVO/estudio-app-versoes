import { FORMAT, MODALITY, ROLES, THEMES, euro, kind } from './logic.js';
import { avatar, calendar, check, field, hidden, html, icon, num, parts, post, pwNew } from './ui.js';
import { chip, name, seats, tile } from './views.js';
import { planBox, studentPacks } from './views-packs.js';
import { fmtDate, fmtDay, fmtShort, hour, minutes, now, today } from './time.js';

const SHOWN = 8;
export const nameTags = (l = []) => l.length > 0 && html`<span class="nomes">${l.slice(0, SHOWN).map((b) => html`<span class="${b.account ? '' : 'sem-conta'}">${b.name}${!b.account && html`<span class="oculto"> (sem conta)</span>`}</span>`)}${l.length > SHOWN && html`<span>+${l.length - SHOWN}</span>`}</span>`;
export const noAccount = (x) => !x && html`<span class="estado sem-conta">Sem conta</span>`;
// Dados de uma pessoa nova. `same` é quem já tem o mesmo telemóvel.
const clientForm = (action, v = {}, label, extra = '') => html`<form class="form" method="post" action="${action}">${field('Nome', 'name', html`required maxlength="80" value="${v.name}"`)}
<div class="par">${field('Email', 'email', html`type="email" required maxlength="200" value="${v.email}"`, 'Recebe aqui o convite para criar conta.')}
${field('Telemóvel', 'phone', html`type="tel" maxlength="20" value="${v.phone}"`, 'Opcional.')}</div>
${v.same && html`<label class="opcao"><input type="checkbox" name="mesmo" value="1"><span>É outra pessoa com o mesmo telemóvel<small>Por exemplo, mãe e filho.</small></span></label>`}${extra}<button>${label}</button></form>`;
// Aproveita o que foi escrito na procura.
const guess = (q) => q.includes('@') ? { email: q } : /^[+\d ]{6,}$/.test(q) ? { phone: q } : /\d/.test(q) ? {} : { name: q };

export function agendaPage({ month, day, days, names, list, pending, unmarked, week, packRequests }) {
  const card = (c) => html`<a class="aula ${c.cancelled ? 'anulada' : ''}" href="/equipa/aulas/${c.id}"><span class="hora">${hour(c.starts)}<small>${minutes(c.starts, c.ends)} min</small></span>${tile(c)}
<span class="info"><b>${name(c)}</b><span>${c.title && `${kind(c)} · `}${c.instructor}</span>${c.cancelled ? '' : seats(c)}${!c.cancelled && nameTags(names[c.id])}</span>
${c.cancelled ? html`<span class="estado mau">Cancelada</span>` : c.pending ? html`<span class="estado espera">${c.pending} por confirmar</span>` : c.unmarked ? html`<span class="estado espera">${c.unmarked} por registar</span>`
    : c.format === 'individual' ? html`<span class="estado ${c.taken ? 'bom' : ''}">${c.taken ? 'Ocupada' : c.starts > now() ? 'Livre' : 'Sem marcação'}</span>` : ''}</a>`;
  return html`<header class="cabeca"><h1>Dia</h1><a class="btn" href="/equipa/nova${day >= today() ? `?dia=${day}` : ''}">Criar aulas</a></header>
<dl class="numeros"><div><dt>Aulas esta semana</dt><dd>${week.n}</dd></div><div><dt>Ocupação esta semana</dt><dd>${week.cap ? Math.round(100 * week.taken / week.cap) : 0}%</dd></div><div><dt>Presenças por registar</dt><dd>${unmarked.reduce((a, c) => a + c.n, 0)}</dd></div></dl>
${packRequests > 0 && html`<a class="seguinte aviso-pack" href="/admin/packs">${packRequests === 1 ? '1 pedido de pack por tratar' : `${packRequests} pedidos de packs por tratar`}${icon('direita')}</a>`}
${pending.length > 0 && html`<section class="painel destaque"><h2>Pedidos por confirmar</h2>${pending.map((b) => html`<div class="aula"><span class="info"><b>${b.student}</b><span>${name(b)}, ${fmtDay(b.starts)}, ${hour(b.starts)}</span></span>
${post(`/equipa/marcacoes/${b.id}/confirmar`, 'Confirmar', 'mini')}${post(`/equipa/marcacoes/${b.id}/recusar`, 'Recusar', 'claro mini')}</div>`)}</section>`}
<div class="marcar">${calendar({ base: '/equipa', month, day, days, legend: 'equipa' })}
<section class="lista" aria-live="polite"><h2>${fmtDay(day)}</h2>${list.some((c) => !c.cancelled && names[c.id]) && html`<p class="legenda nomes"><span>Com conta</span><span class="sem-conta">Ainda sem conta</span></p>`}${list.length ? parts(list).map(([part, l]) => html`<h3>${part}</h3>${l.map(card)}`)
    : html`<div class="nada"><p>Sem aulas neste dia.</p>${day >= today() && html`<a class="btn" href="/equipa/nova?dia=${day}">Criar aula neste dia</a>`}</div>`}
${unmarked.length > 0 && html`<h3>Presenças por registar</h3>${unmarked.slice(0, 5).map((c) => html`<a class="aula" href="/equipa/aulas/${c.id}"><span class="info"><b>${name(c)}</b><span>${fmtDay(c.starts)}, ${hour(c.starts)}</span></span><span class="estado espera">${c.n}</span></a>`)}`}</section></div>`;
}

export function classPage({ c, weekly, teachers, people, everyone, found, q, v, admin, s }) {
  const past = c.starts <= now();
  const u = (b, a) => `/equipa/marcacoes/${b.id}/${a}`;
  const actions = (b) => c.cancelled ? '' : b.status === 'pendente' && !past ? [post(u(b, 'confirmar'), 'Confirmar', 'mini'), post(u(b, 'recusar'), 'Recusar', 'claro mini')]
    : b.status === 'confirmada' && past ? (b.attendance ? post(u(b, 'limpar'), 'Alterar', 'claro mini') : [post(u(b, 'realizada'), 'Treino realizado', 'mini'), post(u(b, 'faltou'), 'Faltou', 'claro mini')])
    : !past && ['confirmada', 'espera'].includes(b.status) ? [post(u(b, 'recusar'), b.fixed ? 'Retirar só desta' : 'Retirar', 'claro mini'), b.fixed ? post(u(b, 'sair'), 'Retirar de todas', 'claro mini') : ''] : '';
  const every = (on) => weekly && check('todas', on, 'Todas as semanas', 'Fica com lugar fixo nesta aula.');
  const toMark = past && !c.cancelled ? people.filter((b) => b.status === 'confirmada' && !b.attendance).length : 0;
  return html`<p class="voltar"><a href="/equipa/semana?dia=${c.starts.slice(0, 10)}">${icon('esquerda')}Calendário</a></p>
<header class="cabeca">${tile(c)}<div><h1>${name(c)}</h1><p>${fmtDay(c.starts)}, ${hour(c.starts)} às ${hour(c.ends)}, com ${c.instructor}</p>${weekly && !c.cancelled && html`<p class="repete">${icon('repetir')}Todas as semanas</p>`}</div></header>
${c.cancelled ? html`<p class="nota mau">Aula cancelada.</p>` : ''}
<section class="painel"><header><h2>Inscritos: ${c.taken} de ${c.capacity}</h2>${toMark > 1 && post(`/equipa/aulas/${c.id}/todos`, 'Todos realizaram', 'mini')}</header>
${people.length ? people.map((b) => html`<div class="aula">${avatar(b.name, b.account ? '' : 'sem-conta')}<span class="info"><b><a href="/equipa/alunos/${b.user_id}">${b.name}</a></b><span>${num(b.user_id)} · ${b.phone || b.email}${b.fixed && ' · lugar fixo'}${b.attendance_by === 'aluno' && ' · registado pelo aluno'}</span>${s.packs && b.status !== 'espera' && html`<span>${b.pass || 'Sem pack: paga à parte'}</span>`}${b.sms === 'enviado' ? html`<span>Lembrete por SMS enviado</span>` : b.sms === 'falhou' && html`<span>O SMS não foi enviado</span>`}</span>${noAccount(b.account)}${chip(b)}${actions(b)}</div>`)
    : html`<p class="nada">Ainda ninguém marcou.</p>`}</section>
${!past && !c.cancelled && html`<section class="painel" id="associar"><h2>Associar pessoa</h2>
<form class="emlinha" method="get" action="/equipa/aulas/${c.id}#associar"><label class="campo">Procurar quem já existe<input type="search" name="q" value="${q}" list="pessoas" required autocomplete="off" placeholder="Nome, email, telemóvel ou número"></label><button>Procurar</button></form>
<datalist id="pessoas">${everyone.map((x) => html`<option value="${x.name} (${num(x.id)})">`)}</datalist>
${found.map((x) => html`<div class="aula">${avatar(x.name, x.pw ? '' : 'sem-conta')}<span class="info"><b>${x.name}</b><span>${num(x.id)} · ${x.phone || x.email}</span></span>${noAccount(x.pw)}
${x.inside ? html`<span class="estado">Já está na aula</span>` : !x.active ? html`<a class="estado" href="/equipa/alunos/${x.id}">Não ativo</a>` : post(`/equipa/aulas/${c.id}/inscrever`, 'Associar', 'mini', html`${hidden('user_id', x.id)}${every(true)}`)}</div>`)}
${q && !found.length && html`<p class="nota">Ninguém encontrado com "${q}".${admin ? ' Podes criar um novo cliente.' : ' Pede à administração para criar o cliente.'}</p>`}
${admin && html`<details ${(v || (q && !found.length)) && 'open'}><summary>Associar novo cliente</summary><p>Fica logo na aula. Se o email já existir na app, é associada essa pessoa.</p>${clientForm(`/equipa/aulas/${c.id}/novo`, v || guess(q), 'Criar e associar', every(!v || v.todas))}</details>`}</section>`}
${!past && !c.cancelled && html`<section class="painel"><h2>Mudar dia ou hora</h2><form class="form" method="post" action="/equipa/aulas/${c.id}/mover">
<div class="par">${field('Dia', 'day', html`type="date" required min="${today()}" value="${c.starts.slice(0, 10)}"`)}${field('Hora de início', 'time', html`type="time" required value="${hour(c.starts)}"`)}</div>
<p class="fino">Quem está inscrito é avisado por email, se os emails estiverem ativos.</p>
<div class="botoes"><button>${weekly ? 'Mudar só esta aula' : 'Mudar'}</button>${weekly && html`<button class="claro" name="todas" value="1">Mudar esta e as seguintes</button>`}</div></form></section>
<section class="painel"><h2>Alterar aula</h2><form class="form" method="post" action="/equipa/aulas/${c.id}/editar">
${field('Nome da aula (opcional)', 'title', html`maxlength="60" value="${c.title}" placeholder="${kind(c)}"`)}
${admin && html`<label class="campo">Instrutor<select name="instructor_id">${teachers.map((t) => html`<option value="${t.id}" ${t.id === c.instructor_id && 'selected'}>${t.name}</option>`)}</select></label>`}
${c.format === 'grupo' && field('Lotação', 'capacity', html`type="number" required min="${Math.max(1, c.taken)}" max="100" value="${c.capacity}"`)}
<div class="botoes"><button>${weekly ? 'Guardar só nesta' : 'Guardar'}</button>${weekly && html`<button class="claro" name="todas" value="1">Guardar nesta e nas seguintes</button>`}</div></form>
<details><summary>Cancelar aula</summary><p>${people.length ? 'Os inscritos são avisados por email, se os emails estiverem ativos.' : 'Ainda não há inscritos.'}</p><div class="botoes">${post(`/equipa/aulas/${c.id}/cancelar`, 'Cancelar só esta aula', 'perigo')}
${c.series && post(`/equipa/aulas/${c.id}/cancelar`, 'Cancelar esta e as seguintes', 'perigo', hidden('seguintes', '1'))}</div></details></section>`}`;
}

export function newClassPage({ user, teachers, v = {} }) {
  const radios = (nameAttr, o, sel) => html`<div class="escolha">${Object.entries(o).map(([k, l], i) => html`<label><input type="radio" name="${nameAttr}" value="${k}" ${(sel ? sel === k : i === 0) && 'checked'}><span>${l}</span></label>`)}</div>`;
  const days = [v.dias ?? []].flat().map(String);
  return html`<h1>Criar aulas</h1><form class="form criar" method="post" action="/equipa/nova">
<fieldset class="painel"><legend>Aula</legend>${radios('modality', MODALITY, v.modality)}${radios('format', FORMAT, v.format)}
${field('Nome da aula (opcional)', 'title', html`maxlength="60" value="${v.title}" placeholder="Por exemplo, Reformer ou Funcional"`)}
${user.role === 'admin' && html`<label class="campo">Instrutor<select name="instructor_id" required><option value="">Escolher</option>${teachers.map((t) => html`<option value="${t.id}" ${String(t.id) === v.instructor_id && 'selected'}>${t.name}</option>`)}</select></label>`}
${field('Lotação', 'capacity', html`type="number" min="1" max="100" value="${v.capacity || 6}"`, 'Nas aulas individuais é sempre 1.')}</fieldset>
<fieldset class="painel"><legend>Quando</legend><div class="par">${field('Primeiro dia', 'day', html`type="date" required min="${today()}" value="${v.day}"`)}
${field('Hora de início', 'time', html`type="time" required value="${v.time}"`)}</div>
<div class="par">${field('Duração (minutos)', 'duration', html`type="number" required min="10" max="240" value="${v.duration || 50}"`)}
${field('Horários seguidos', 'slots', html`type="number" min="1" max="20" value="${v.slots || 1}"`)}</div><p class="fino">Horários seguidos: 4 cria quatro aulas, umas a seguir às outras.</p></fieldset>
<fieldset class="painel"><legend>Repetir</legend>${check('sempre', v.sempre, 'Todas as semanas, sem data de fim', 'As pessoas que associares podem ficar com lugar fixo.')}<div class="escolha dias" role="group" aria-label="Dias da semana">${['seg', 'ter', 'qua', 'qui', 'sex', 'sáb', 'dom'].map((d, i) => html`<label><input type="checkbox" name="dias" value="${i}" ${days.includes(String(i)) && 'checked'}><span>${d}</span></label>`)}</div>
<p class="fino">Sem nenhum dia escolhido, repete no dia da semana da primeira aula.</p>
<div class="so-limite">${field('Durante quantas semanas', 'weeks', html`type="number" min="1" max="52" value="${v.weeks || 1}"`)}</div></fieldset><button>Criar aulas</button></form>`;
}

export const studentsPage = ({ students, q, v, admin, tab, n }) => html`<h1>Clientes</h1>
${admin && html`<section class="painel"><details ${v && 'open'}><summary>Novo cliente</summary>${clientForm('/equipa/alunos', v, 'Criar cliente')}</details></section>`}
<form class="emlinha" method="get" action="/equipa/alunos"><label class="campo">Procurar<input type="search" name="q" value="${q}" placeholder="Nome, email, telemóvel ou número"></label>${tab && hidden('ver', tab)}<button>Procurar</button></form>
<div class="filtros">${[['', 'Ativos'], ['inativos', 'Não ativos'], ['semconta', 'Sem conta']].map(([k, l]) => html`<a class="filtro" href="/equipa/alunos?ver=${k}&q=${encodeURIComponent(q)}" ${tab === k && html`aria-current="true"`}>${l} (${n[k]})</a>`)}</div>
${students.length ? students.map((x) => html`<a class="aula" href="/equipa/alunos/${x.id}">${avatar(x.name, x.pw ? '' : 'sem-conta')}<span class="info"><b>${x.name}</b><span>${num(x.id)} · ${x.phone || x.email}</span>${x.plan ? html`<span>${x.plan.name}${admin && `, ${euro(x.plan.price)} por mês`}</span>` : html`<span>Sem plano mensal</span>`}</span>${admin && x.plan?.owed.length > 0 && html`<span class="estado espera">Por pagar</span>`}${!x.active && html`<span class="estado">Não ativo</span>`}${noAccount(x.pw)}
<span class="resumo"><b>${x.month}</b>este mês</span><span class="resumo ${x.missed ? 'mau' : ''}"><b>${x.missed}</b>${x.missed === 1 ? 'falta' : 'faltas'}</span></a>`)
  : html`<p class="nada">${q || tab || n.inativos ? 'Não há clientes nesta lista.' : 'Ainda não há clientes. Cria um cliente ou partilha o endereço da app.'}</p>`}`;

const waitingBox = ({ x, link, canInvite }) => html`<section class="painel aguarda"><header><h2>Ainda não criou conta</h2>${noAccount(false)}</header>
<p>${x.invited_at ? `Último convite enviado em ${fmtDate(x.invited_at)}.` : 'Ainda não recebeu convite.'} Pode estar nas aulas na mesma.</p>
${canInvite ? post(`/equipa/alunos/${x.id}/convite`, x.invited_at ? 'Enviar outra vez' : 'Enviar convite por email', 'claro') : html`<p class="fino">Para enviar convites, configura o email e o endereço na internet em "Configurar a app".</p>`}
${link ? html`<label class="campo">Link para criar conta<input readonly value="${link}"><small>Envia-o só a esta pessoa. É válido durante 7 dias e só funciona uma vez.</small></label>`
    : html`<details><summary>Enviar o link por mensagem</summary><p>Cria um link para lhe enviares, por exemplo por WhatsApp.</p>${post(`/equipa/alunos/${x.id}/link`, 'Criar link', 'claro')}</details>`}
<details><summary>Corrigir dados</summary>${clientForm(`/equipa/alunos/${x.id}/dados`, x, 'Guardar')}</details>
<details><summary>Apagar cliente</summary><p>Sai das aulas marcadas e os dados são apagados. Não dá para voltar atrás.</p>${post(`/equipa/alunos/${x.id}/apagar`, 'Sim, apagar', 'perigo')}</details></section>`;

// As próximas aulas (só as primeiras, porque os lugares fixos têm semanas à frente) e depois as passadas.
const shown = (list, row) => {
  const next = list.filter((b) => b.starts > now()).reverse(), past = list.filter((b) => b.starts <= now());
  return html`${next.slice(0, 5).map(row)}${next.length > 5 && html`<details><summary>Ver mais ${next.length - 5} aulas marcadas</summary>${next.slice(5).map(row)}</details>`}${past.map(row)}`;
};
export const studentPage = ({ x, plan, list, done, month, missed, admin, link, canInvite, s, passes, plans }) => html`<p class="voltar"><a href="/equipa/alunos">${icon('esquerda')}Clientes</a></p>
<header class="cabeca">${avatar(x.name, x.pw ? 'grande' : 'grande sem-conta')}<div><h1>${x.name}</h1><p>${num(x.id)} · ${x.pw ? 'Conta criada' : 'Inscrito(a)'} em ${fmtDate(x.created_at.slice(0, 10))}</p></div><span class="estado ${x.active ? 'bom' : ''}">${x.active ? 'Ativo' : 'Não ativo'}</span></header>
<dl class="numeros"><div><dt>Este mês</dt><dd>${month}</dd></div><div><dt>Total realizado</dt><dd>${done}</dd></div><div><dt>Faltas</dt><dd>${missed}</dd></div></dl>
<section class="painel"><h2>Contacto</h2><p><a href="mailto:${x.email}">${x.email}</a></p>${x.phone && html`<p><a href="tel:${x.phone.replace(/[^\d+]/g, '')}">${x.phone}</a></p>`}
${admin && x.pw && html`${resetBox(`/equipa/alunos/${x.id}/link`, link)}${typeBox(x)}`}</section>
${admin && !x.pw && waitingBox({ x, link, canInvite })}
${(admin || plan) && planBox({ x, plan, plans, admin })}
${(admin || s.packs) && studentPacks({ x, list: passes, plans, admin })}
<section class="painel"><h2>Aulas</h2>${list.length ? shown(list, (b) => html`<div class="aula"><span class="data"><b>${Number(b.starts.slice(8, 10))}</b>${fmtDate(b.starts).split(' de ')[1].slice(0, 3)}</span><span class="info"><b>${name(b)}</b><span>${hour(b.starts)} · ${b.instructor}</span></span>${chip(b)}</div>`) : html`<p class="nada">Ainda não marcou nenhuma aula.</p>`}</section>
${admin && html`<section class="painel"><h2>${x.active ? 'Cliente ativo' : 'Cliente não ativo'}</h2><p class="fino">${x.active ? 'Se deixar de estar ativo, sai já das aulas marcadas, deixa de poder marcar e a mensalidade não se renova. A ficha e o histórico ficam guardados.' : 'Ao ativar, volta a poder marcar aulas. Se tinha um plano, a mensalidade volta a renovar-se. Os lugares fixos têm de ser dados outra vez.'}</p>
${x.active ? html`<details><summary>Passar a não ativo</summary>${post(`/equipa/alunos/${x.id}/estado`, 'Sim, passar a não ativo', 'perigo', hidden('ativo', '0'))}</details>` : post(`/equipa/alunos/${x.id}/estado`, 'Ativar cliente', '', hidden('ativo', '1'))}</section>`}`;

const typeBox = (u) => html`<details><summary>Mudar o tipo de conta</summary><p>Entra com o mesmo email e a mesma palavra-passe. A administração vê e muda tudo, incluindo preços e pagamentos.</p>
<form class="form" method="post" action="/admin/contas/${u.id}/tipo"><label class="campo">Tipo de conta<select name="tipo">${Object.entries(ROLES).map(([k, l]) => html`<option value="${k}" ${u.role === k && 'selected'}>${l}</option>`)}</select></label><button>Mudar tipo de conta</button></form></details>`;
const resetBox = (action, link) => link
  ? html`<label class="campo">Link para nova palavra-passe<input readonly value="${link}"><small>Envia-o só a esta pessoa. É válido durante 24 horas e só funciona uma vez.</small></label>`
  : html`<details><summary>Esqueceu-se da palavra-passe?</summary><p>Cria um link para lhe enviares, por exemplo por mensagem.</p>${post(action, 'Criar link', 'claro')}</details>`;

const versionBox = ({ version: v, updates: u }) => v && html`<section class="painel"><h2>Versão</h2><p>Versão ${v.numero}, de ${fmtDate(v.data)}.</p>
${u?.estado === 'falhou' && html`<p class="aviso espera">A versão ${u.numero} não arrancou neste computador. Ficou a anterior, que está a funcionar. A app volta a atualizar-se quando sair a seguinte.</p>`}
${u?.estado === 'instalador' && html`<p class="aviso espera">A versão ${u.numero} precisa de ser instalada por ti. <a href="${u.instalador}">Descarrega o instalador</a> no computador do estúdio e abre-o. Os dados mantêm-se.</p>`}
${u && html`<p class="fino">${u.automatica === false ? 'As atualizações automáticas estão desligadas.' : 'A app atualiza-se sozinha durante a noite.'} ${u.verificado && `Última verificação: ${fmtDate(u.verificado)}, às ${hour(u.verificado)}.`}</p>`}
${u?.configurar && html`<p class="fino">Para mudar o nome do estúdio, o endereço na internet, o email ou as cópias de segurança, abre "Configurar a app" no ambiente de trabalho do computador do estúdio.</p>`}</section>`;

export const adminPage = ({ s, about = {}, mailReady, sms }) => html`<h1>Definições</h1><form class="form criar" method="post" action="/admin/definicoes">
<fieldset class="painel"><legend>Estúdio</legend>${field('Morada', 'address', html`maxlength="160" value="${s.address}"`, 'Aparece nas aulas, com ligação ao mapa.')}
<div class="par">${field('Telefone', 'phone', html`type="tel" maxlength="20" value="${s.phone}"`)}${field('Email de contacto', 'contact_email', html`type="email" maxlength="120" value="${s.contactEmail}"`)}</div>
<div class="par">${field('Nome da empresa ou titular', 'legal_name', html`maxlength="120" value="${s.legalName}"`)}${field('NIF', 'nif', html`inputmode="numeric" maxlength="9" value="${s.nif}"`)}</div>
<p class="fino">O nome e o NIF aparecem na política de privacidade.</p></fieldset>
<fieldset class="painel"><legend>Cor</legend><div class="escolha cores">${Object.entries(THEMES).map(([k, l]) => html`<label data-tema="${k}"><input type="radio" name="theme" value="${k}" ${s.theme === k && 'checked'}><span><i></i>${l}</span></label>`)}</div></fieldset>
<fieldset class="painel"><legend>Marcações</legend>${check('auto_confirm', s.autoConfirm, 'Confirmar automaticamente quando há vaga', 'Desligado, cada marcação espera pela aprovação do estúdio.')}
${check('student_marks', s.studentMarks, 'O cliente também pode marcar o treino como realizado')}
${field('Prazo para cancelar (horas antes)', 'cancel_hours', html`type="number" min="0" max="168" required value="${s.cancelHours}"`)}</fieldset><button>Guardar definições</button></form>
<section class="painel"><h2>Instrutores</h2><p>Adicionar instrutores e ver as aulas de cada um.</p><a class="btn claro" href="/admin/instrutores">Abrir instrutores</a></section>
<section class="painel"><h2>Avisos aos clientes</h2><p>Email: ${mailReady ? 'ligado' : 'por configurar'}.</p>${sms && html`<p>SMS 24 horas antes da aula: ligado.</p>`}
${about.updates?.configurar && !mailReady && html`<p class="fino">Configura-se em "Configurar a app", no ambiente de trabalho do computador do estúdio.</p>`}</section>
${versionBox(about)}`;

export const teamPage = ({ team, me, links = {} }) => html`<h1>Instrutores</h1>
${team.map((t) => html`<section class="painel"><div class="aula">${avatar(t.name)}<span class="info"><b>${t.name}</b><span>${ROLES[t.role]} · ${t.email}</span>
<span>${t.next ? `Próxima aula: ${fmtShort(t.next)}, às ${hour(t.next)}` : 'Sem próximas aulas'}</span></span>
<span class="resumo"><b>${t.week}</b>${t.week === 1 ? 'aula esta semana' : 'aulas esta semana'}</span><span class="resumo"><b>${t.people}</b>${t.people === 1 ? 'cliente' : 'clientes'}</span>
<a class="btn claro mini" href="/equipa/semana?instrutor=${t.id}">Ver aulas</a></div>${t.role === 'professor' && resetBox(`/admin/professores/${t.id}/link`, links[t.id])}${t.id !== me && typeBox(t)}</section>`)}
<section class="painel"><h2>Adicionar instrutor</h2><p class="fino">Entra com a própria conta e vê só as aulas que lhe estão associadas. Não vê preços nem pagamentos.</p><form class="form" method="post" action="/admin/professores">${field('Nome', 'name', html`required maxlength="80"`)}
<div class="par">${field('Email', 'email', html`type="email" required`)}${field('Telemóvel (opcional)', 'phone', html`type="tel" maxlength="20"`)}</div>${field('Palavra-passe inicial', 'password', pwNew, 'Pelo menos 8 caracteres. O instrutor pode mudá-la no perfil.')}<button>Adicionar instrutor</button></form></section>`;
