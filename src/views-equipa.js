import { FORMAT, MODALITY, THEMES, kind } from './logic.js';
import { avatar, calendar, check, field, hidden, html, icon, parts, post, pwNew } from './ui.js';
import { chip, name, seats, tile } from './views.js';
import { studentPacks } from './views-packs.js';
import { fmtDate, fmtDay, hour, minutes, now, today } from './time.js';

export function agendaPage({ month, day, days, list, pending, unmarked, week, packRequests }) {
  const card = (c) => html`<a class="aula ${c.cancelled ? 'anulada' : ''}" href="/equipa/aulas/${c.id}"><span class="hora">${hour(c.starts)}<small>${minutes(c.starts, c.ends)} min</small></span>${tile(c)}
<span class="info"><b>${name(c)}</b><span>${c.title && `${kind(c)} · `}${c.instructor}</span>${c.cancelled ? '' : seats(c)}</span>
${c.cancelled ? html`<span class="estado mau">Cancelada</span>` : c.pending ? html`<span class="estado espera">${c.pending} por confirmar</span>` : c.unmarked ? html`<span class="estado espera">${c.unmarked} por registar</span>`
    : c.format === 'individual' ? html`<span class="estado ${c.taken ? 'bom' : ''}">${c.taken ? 'Ocupada' : c.starts > now() ? 'Livre' : 'Sem marcação'}</span>` : ''}</a>`;
  return html`<header class="cabeca"><h1>Agenda</h1><a class="btn" href="/equipa/nova${day >= today() ? `?dia=${day}` : ''}">Criar aulas</a></header>
<dl class="numeros"><div><dt>Aulas esta semana</dt><dd>${week.n}</dd></div><div><dt>Ocupação esta semana</dt><dd>${week.cap ? Math.round(100 * week.taken / week.cap) : 0}%</dd></div><div><dt>Presenças por registar</dt><dd>${unmarked.reduce((a, c) => a + c.n, 0)}</dd></div></dl>
${packRequests > 0 && html`<a class="seguinte aviso-pack" href="/admin/packs">${packRequests === 1 ? '1 pedido de pack por tratar' : `${packRequests} pedidos de packs por tratar`}${icon('direita')}</a>`}
${pending.length > 0 && html`<section class="painel destaque"><h2>Pedidos por confirmar</h2>${pending.map((b) => html`<div class="aula"><span class="info"><b>${b.student}</b><span>${name(b)}, ${fmtDay(b.starts)}, ${hour(b.starts)}</span></span>
${post(`/equipa/marcacoes/${b.id}/confirmar`, 'Confirmar', 'mini')}${post(`/equipa/marcacoes/${b.id}/recusar`, 'Recusar', 'claro mini')}</div>`)}</section>`}
<div class="marcar">${calendar({ base: '/equipa', month, day, days, legend: 'equipa' })}
<section class="lista" aria-live="polite"><h2>${fmtDay(day)}</h2>${list.length ? parts(list).map(([part, l]) => html`<h3>${part}</h3>${l.map(card)}`)
    : html`<div class="nada"><p>Sem aulas neste dia.</p>${day >= today() && html`<a class="btn" href="/equipa/nova?dia=${day}">Criar aula neste dia</a>`}</div>`}
${unmarked.length > 0 && html`<h3>Presenças por registar</h3>${unmarked.slice(0, 5).map((c) => html`<a class="aula" href="/equipa/aulas/${c.id}"><span class="info"><b>${name(c)}</b><span>${fmtDay(c.starts)}, ${hour(c.starts)}</span></span><span class="estado espera">${c.n}</span></a>`)}`}</section></div>`;
}

export function classPage({ c, people, students, s }) {
  const past = c.starts <= now();
  const u = (b, a) => `/equipa/marcacoes/${b.id}/${a}`;
  const actions = (b) => c.cancelled ? '' : b.status === 'pendente' && !past ? [post(u(b, 'confirmar'), 'Confirmar', 'mini'), post(u(b, 'recusar'), 'Recusar', 'claro mini')]
    : b.status === 'confirmada' && past ? (b.attendance ? post(u(b, 'limpar'), 'Alterar', 'claro mini') : [post(u(b, 'realizada'), 'Treino realizado', 'mini'), post(u(b, 'faltou'), 'Faltou', 'claro mini')])
    : !past && ['confirmada', 'espera'].includes(b.status) ? post(u(b, 'recusar'), 'Retirar', 'claro mini') : '';
  const toMark = past && !c.cancelled ? people.filter((b) => b.status === 'confirmada' && !b.attendance).length : 0;
  return html`<p class="voltar"><a href="/equipa?dia=${c.starts.slice(0, 10)}">${icon('esquerda')}Agenda</a></p>
<header class="cabeca">${tile(c)}<div><h1>${name(c)}</h1><p>${fmtDay(c.starts)}, ${hour(c.starts)} às ${hour(c.ends)}, com ${c.instructor}</p></div></header>
${c.cancelled ? html`<p class="nota mau">Aula cancelada.</p>` : ''}
<section class="painel"><header><h2>Inscritos: ${c.taken} de ${c.capacity}</h2>${toMark > 1 && post(`/equipa/aulas/${c.id}/todos`, 'Todos realizaram', 'mini')}</header>
${people.length ? people.map((b) => html`<div class="aula">${avatar(b.name)}<span class="info"><b><a href="/equipa/alunos/${b.user_id}">${b.name}</a></b><span>${b.phone || b.email}${b.attendance_by === 'aluno' && ' · registado pelo aluno'}</span>${s.packs && b.status !== 'espera' && html`<span>${b.pass || 'Sem pack: paga à parte'}</span>`}</span>${chip(b)}${actions(b)}</div>`)
    : html`<p class="nada">Ainda ninguém marcou.</p>`}
${!past && !c.cancelled && students.length > 0 && html`<form class="emlinha" method="post" action="/equipa/aulas/${c.id}/inscrever"><label class="campo">Inscrever aluno<select name="user_id" required><option value="">Escolher</option>
${students.map((x) => html`<option value="${x.id}">${x.name} (${x.email})</option>`)}</select></label><button>Inscrever</button></form>`}</section>
${!past && !c.cancelled && html`<section class="painel"><h2>Alterar aula</h2><form class="form" method="post" action="/equipa/aulas/${c.id}/editar">
${field('Nome da aula (opcional)', 'title', html`maxlength="60" value="${c.title}" placeholder="${kind(c)}"`)}
${c.format === 'grupo' && field('Lotação', 'capacity', html`type="number" required min="${Math.max(1, c.taken)}" max="100" value="${c.capacity}"`)}<button>Guardar</button></form>
<details><summary>Cancelar aula</summary><p>${people.length ? 'Os inscritos são avisados por email, se os emails estiverem ativos.' : 'Ainda não há inscritos.'}</p><div class="botoes">${post(`/equipa/aulas/${c.id}/cancelar`, 'Cancelar só esta aula', 'perigo')}
${c.series && post(`/equipa/aulas/${c.id}/cancelar`, 'Cancelar esta e as seguintes', 'perigo', hidden('seguintes', '1'))}</div></details></section>`}`;
}

export function newClassPage({ user, teachers, v = {} }) {
  const radios = (nameAttr, o, sel) => html`<div class="escolha">${Object.entries(o).map(([k, l], i) => html`<label><input type="radio" name="${nameAttr}" value="${k}" ${(sel ? sel === k : i === 0) && 'checked'}><span>${l}</span></label>`)}</div>`;
  const days = [v.dias ?? []].flat().map(String);
  return html`<h1>Criar aulas</h1><form class="form criar" method="post" action="/equipa/nova">
<fieldset class="painel"><legend>Aula</legend>${radios('modality', MODALITY, v.modality)}${radios('format', FORMAT, v.format)}
${field('Nome da aula (opcional)', 'title', html`maxlength="60" value="${v.title}" placeholder="Por exemplo, Reformer ou Funcional"`)}
${user.role === 'admin' && html`<label class="campo">Professor<select name="instructor_id" required><option value="">Escolher</option>${teachers.map((t) => html`<option value="${t.id}" ${String(t.id) === v.instructor_id && 'selected'}>${t.name}</option>`)}</select></label>`}
${field('Lotação', 'capacity', html`type="number" min="1" max="100" value="${v.capacity || 6}"`, 'Nas aulas individuais é sempre 1.')}</fieldset>
<fieldset class="painel"><legend>Quando</legend><div class="par">${field('Primeiro dia', 'day', html`type="date" required min="${today()}" value="${v.day}"`)}
${field('Hora de início', 'time', html`type="time" required value="${v.time}"`)}</div>
<div class="par">${field('Duração (minutos)', 'duration', html`type="number" required min="10" max="240" value="${v.duration || 50}"`)}
${field('Horários seguidos', 'slots', html`type="number" min="1" max="20" value="${v.slots || 1}"`)}</div><p class="fino">Horários seguidos: 4 cria quatro aulas, umas a seguir às outras.</p></fieldset>
<fieldset class="painel"><legend>Repetir</legend><div class="escolha dias" role="group" aria-label="Dias da semana">${['seg', 'ter', 'qua', 'qui', 'sex', 'sáb', 'dom'].map((d, i) => html`<label><input type="checkbox" name="dias" value="${i}" ${days.includes(String(i)) && 'checked'}><span>${d}</span></label>`)}</div>
<p class="fino">Sem nenhum dia escolhido, repete no dia da semana da primeira aula.</p>
${field('Durante quantas semanas', 'weeks', html`type="number" min="1" max="52" value="${v.weeks || 1}"`)}</fieldset><button>Criar aulas</button></form>`;
}

export const studentsPage = ({ students, q }) => html`<h1>Alunos</h1><form class="emlinha" method="get" action="/equipa/alunos"><label class="campo">Procurar<input type="search" name="q" value="${q}" placeholder="Nome, email ou telemóvel"></label><button>Procurar</button></form>
${students.length ? students.map((x) => html`<a class="aula" href="/equipa/alunos/${x.id}">${avatar(x.name)}<span class="info"><b>${x.name}</b><span>${x.phone || x.email}</span></span>
<span class="resumo"><b>${x.month}</b>este mês</span><span class="resumo ${x.missed ? 'mau' : ''}"><b>${x.missed}</b>${x.missed === 1 ? 'falta' : 'faltas'}</span></a>`)
  : html`<p class="nada">${q ? 'Nenhum aluno corresponde à pesquisa.' : 'Ainda não há alunos. Partilha o endereço da app para criarem conta.'}</p>`}`;

export const studentPage = ({ x, list, done, month, missed, admin, link, s, passes, plans }) => html`<p class="voltar"><a href="/equipa/alunos">${icon('esquerda')}Alunos</a></p>
<header class="cabeca">${avatar(x.name, 'grande')}<div><h1>${x.name}</h1><p>Conta criada em ${fmtDate(x.created_at.slice(0, 10))}</p></div></header>
<dl class="numeros"><div><dt>Este mês</dt><dd>${month}</dd></div><div><dt>Total realizado</dt><dd>${done}</dd></div><div><dt>Faltas</dt><dd>${missed}</dd></div></dl>
<section class="painel"><h2>Contacto</h2><p><a href="mailto:${x.email}">${x.email}</a></p>${x.phone && html`<p><a href="tel:${x.phone.replace(/[^\d+]/g, '')}">${x.phone}</a></p>`}
${admin && resetBox(`/equipa/alunos/${x.id}/link`, link)}</section>
${(admin || s.packs) && studentPacks({ x, list: passes, plans, admin })}
<section class="painel"><h2>Aulas</h2>${list.length ? list.map((b) => html`<div class="aula"><span class="data"><b>${Number(b.starts.slice(8, 10))}</b>${fmtDate(b.starts).split(' de ')[1].slice(0, 3)}</span><span class="info"><b>${name(b)}</b><span>${hour(b.starts)} · ${b.instructor}</span></span>${chip(b)}</div>`) : html`<p class="nada">Ainda não marcou nenhuma aula.</p>`}</section>`;

const resetBox = (action, link) => link
  ? html`<label class="campo">Link para nova palavra-passe<input readonly value="${link}"><small>Envia-o só a esta pessoa. É válido durante 24 horas e só funciona uma vez.</small></label>`
  : html`<details><summary>Esqueceu-se da palavra-passe?</summary><p>Cria um link para lhe enviares, por exemplo por mensagem.</p>${post(action, 'Criar link', 'claro')}</details>`;

const versionBox = ({ version: v, updates: u }) => v && html`<section class="painel"><h2>Versão</h2><p>Versão ${v.numero}, de ${fmtDate(v.data)}.</p>
${u?.estado === 'falhou' && html`<p class="aviso espera">A versão ${u.numero} não arrancou neste computador. Ficou a anterior, que está a funcionar. A app volta a atualizar-se quando sair a seguinte.</p>`}
${u?.estado === 'instalador' && html`<p class="aviso espera">A versão ${u.numero} precisa de ser instalada por ti. <a href="${u.instalador}">Descarrega o instalador</a> no computador do estúdio e abre-o. Os dados mantêm-se.</p>`}
${u && html`<p class="fino">A app atualiza-se sozinha durante a noite. ${u.verificado && `Última verificação: ${fmtDate(u.verificado)}, às ${hour(u.verificado)}.`}</p>`}
${u?.configurar && html`<p class="fino">Para mudar o nome do estúdio, o endereço na internet, o email ou as cópias de segurança, abre "Configurar a app" no ambiente de trabalho do computador do estúdio.</p>`}</section>`;

export const adminPage = ({ s, team, links = {}, about = {} }) => html`<h1>Definições</h1><form class="form criar" method="post" action="/admin/definicoes">
<fieldset class="painel"><legend>Estúdio</legend>${field('Morada', 'address', html`maxlength="160" value="${s.address}"`, 'Aparece nas aulas, com ligação ao mapa.')}
<div class="par">${field('Telefone', 'phone', html`type="tel" maxlength="20" value="${s.phone}"`)}${field('Email de contacto', 'contact_email', html`type="email" maxlength="120" value="${s.contactEmail}"`)}</div>
<div class="par">${field('Nome da empresa ou titular', 'legal_name', html`maxlength="120" value="${s.legalName}"`)}${field('NIF', 'nif', html`inputmode="numeric" maxlength="9" value="${s.nif}"`)}</div>
<p class="fino">O nome e o NIF aparecem na política de privacidade.</p></fieldset>
<fieldset class="painel"><legend>Cor</legend><div class="escolha cores">${Object.entries(THEMES).map(([k, l]) => html`<label data-tema="${k}"><input type="radio" name="theme" value="${k}" ${s.theme === k && 'checked'}><span><i></i>${l}</span></label>`)}</div></fieldset>
<fieldset class="painel"><legend>Marcações</legend>${check('auto_confirm', s.autoConfirm, 'Confirmar automaticamente quando há vaga', 'Desligado, cada marcação espera pela aprovação do estúdio.')}
${check('student_marks', s.studentMarks, 'O aluno também pode marcar o treino como realizado')}
${field('Prazo para cancelar (horas antes)', 'cancel_hours', html`type="number" min="0" max="168" required value="${s.cancelHours}"`)}</fieldset><button>Guardar definições</button></form>
<section class="painel"><h2>Equipa</h2>${team.map((t) => html`<div class="aula">${avatar(t.name)}<span class="info"><b>${t.name}</b><span>${t.email}</span></span><span class="estado">${t.role === 'admin' ? 'Administração' : 'Professor(a)'}</span>
${t.role === 'professor' && html`<div class="largo">${resetBox(`/admin/professores/${t.id}/link`, links[t.id])}</div>`}</div>`)}
<details><summary>Adicionar professor</summary><form class="form" method="post" action="/admin/professores">${field('Nome', 'name', html`required maxlength="80"`)}
${field('Email', 'email', html`type="email" required`)}${field('Palavra-passe inicial', 'password', pwNew, 'Pelo menos 8 caracteres. O professor pode mudá-la no perfil.')}<button>Adicionar professor</button></form></details></section>
${versionBox(about)}`;
