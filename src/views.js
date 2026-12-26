import { ROLES, kind } from './logic.js';
import { avatar, brand, calendar, check, field, hidden, html, icon, num, parts, post, pwNew, rings, studio } from './ui.js';
import { myPlan, passCard, passNote } from './views-packs.js';
import { offerCard, usualCard, weekCard } from './views-ritmo.js';
import { fmtDate, fmtDay, hour, minutes, now, today } from './time.js';

// ---------- Entrada ----------
const gate = (title, intro, body) => html`<div class="porta"><section class="capa">${rings(['apagado', 'pilates', 'treino', 'fisio'])}<p class="marca">${brand(true)}</p>
<p class="frase">Pilates e treino personalizado, em grupo ou individual.</p></section><section class="auth"><h1>${title}</h1>${intro && html`<p>${intro}</p>`}${body}</section></div>`;

export const loginPage = (v = {}) => gate('Entrar', '', html`<form class="form" method="post" action="/entrar">
${field('Email', 'email', html`type="email" required autocomplete="email" value="${v.email}"`)}
${field('Palavra-passe', 'password', html`type="password" required autocomplete="current-password"`)}<button>Entrar</button></form>
<p class="links"><a href="/registar">Criar conta</a><a href="/recuperar">Esqueci-me da palavra-passe</a></p>`);

export const registerPage = (v = {}) => gate('Criar conta', 'Demora menos de um minuto. Depois já podes marcar.', html`<p class="fino">Esta conta é de cliente. As de instrutor são criadas pelo estúdio.</p><form class="form" method="post" action="/registar">
${field('Nome', 'name', html`required maxlength="80" autocomplete="name" value="${v.name}"`)}
${field('Email', 'email', html`type="email" required autocomplete="email" value="${v.email}"`)}
${field('Telemóvel (opcional)', 'phone', html`type="tel" maxlength="20" autocomplete="tel" value="${v.phone}"`, 'Para o estúdio te avisar de alterações de última hora.')}
${field('Palavra-passe', 'password', pwNew, 'Pelo menos 8 caracteres.')}
<label class="opcao"><input type="checkbox" name="privacidade" required><span>Li a <a href="/privacidade">política de privacidade</a></span></label>
<button>Criar conta</button></form><p class="links"><a href="/">Já tenho conta</a></p>`);

export const forgotPage = (s, mailReady) => mailReady
  ? gate('Recuperar acesso', 'Enviamos um link para definires uma nova palavra-passe.', html`<form class="form" method="post" action="/recuperar">
${field('Email', 'email', html`type="email" required autocomplete="email"`)}<button>Enviar link</button></form><p class="links"><a href="/">Voltar</a></p>`)
  : gate('Recuperar acesso', `Fala com o estúdio${[s.phone, s.contactEmail].filter(Boolean).length ? ` (${[s.phone, s.contactEmail].filter(Boolean).join(', ')})` : ''} para receberes um link e definires uma nova palavra-passe.`, html`<p class="links"><a href="/">Voltar</a></p>`);

export const resetPage = (token, invited) => gate(invited ? `Olá, ${invited.name.split(' ')[0]}` : 'Nova palavra-passe', invited ? `Escolhe uma palavra-passe para criares a tua conta. Entras sempre com ${invited.email}.` : '', html`<form class="form" method="post" action="/nova-palavra-passe">
${hidden('token', token)}${field(invited ? 'Palavra-passe' : 'Nova palavra-passe', 'password', pwNew, 'Pelo menos 8 caracteres.')}
${invited && html`<label class="opcao"><input type="checkbox" name="privacidade" required><span>Li a <a href="/privacidade">política de privacidade</a></span></label>`}<button>${invited ? 'Criar conta' : 'Guardar'}</button></form>`);

// ---------- Aulas ----------
export const name = (c) => c.title || kind(c);
const drawing = (m) => html`<img src="/marca/${m === 'pt' ? 'treino' : 'pilates'}.svg" alt="">`;
export const tile = (c) => html`<span class="peca ${c.modality}">${drawing(c.modality)}</span>`;
const free = (c) => c.capacity - c.taken;
export const seats = (c) => c.format === 'individual' ? '' : html`<span class="lugares"><span>${free(c) <= 0 ? 'Cheia' : free(c) === 1 ? '1 vaga' : `${free(c)} vagas`}</span></span>`;
const STATUS = { confirmada: ['Confirmada', 'bom'], pendente: ['Por confirmar', 'espera'], espera: ['Lista de espera', 'espera'], cancelada: ['Cancelada', 'mau'], recusada: ['Recusada', 'mau'] };
const ATT = { realizada: ['Realizada', 'bom'], faltou: ['Falta', 'mau'] };
export const chip = (b) => { const [t, c] = ATT[b.attendance] || STATUS[b.status]; return html`<span class="estado ${c}">${t}</span>`; };

const mineLabel = { confirmada: ['Marcada', 'bom'], pendente: ['Por confirmar', 'espera'], espera: ['Em espera', 'espera'] };
// `quick`: pode marcar-se logo aqui, sem passar pela página da aula.
const row = (c, fresh = 0) => html`<div class="aula cartao ${c.modality} ${c.mine || ''} ${c.id === fresh ? 'nova' : ''}"><a class="alvo" href="/aulas/${c.id}"><span class="hora">${hour(c.starts)}<small>${minutes(c.starts, c.ends)} min</small></span>${tile(c)}
<span class="info"><b>${name(c)}</b><span>${c.title && `${kind(c)} · `}${c.instructor}</span>${c.done ? '' : seats(c)}</span></a>
${c.done ? html`<span class="estado bom">Treino feito</span>` : c.mine ? html`<span class="estado ${mineLabel[c.mine][1]}">${mineLabel[c.mine][0]}</span>` : c.quick ? post(`/aulas/${c.id}/marcar`, 'Marcar', 'mini', hidden('volta', '1'))
    : html`<a class="acao ${free(c) > 0 ? '' : 'leve'}" href="/aulas/${c.id}">${free(c) > 0 ? 'Marcar' : 'Entrar na lista'}</a>`}</div>`;

export function schedulePage({ month, day, days, list, next, modality, format, kinds, needPass, first, fresh, rhythm, usual, offer, rule }) {
  const q = (mo, fo) => `${mo ? `&modalidade=${mo}` : ''}${fo ? `&tipo=${fo}` : ''}`;
  const filter = (label, mo, fo) => html`<a class="filtro" data-troca ${mo === modality && fo === format ? html`aria-current="true"` : ''} href="/horario?${q(mo, fo).slice(1)}">${label}</a>`;
  const short = { pilates: 'Pilates', pt: 'Treino' };
  return html`<h1>Calendário</h1>
${weekCard(rhythm)}${usualCard(usual, row)}
${needPass && html`<p class="nota espera">${icon('packs')}<span>Para marcar, precisas de um pack ou mensalidade. <a href="/packs">Ver packs</a></span></p>`}
${kinds.length > 1 && html`<div class="filtros" role="group" aria-label="Tipo de aula">${filter('Todas', '', '')}${modality && !format && filter(short[modality], modality, '')}${kinds.map((k) => filter(`${short[k.modality]} ${k.format === 'grupo' ? 'em grupo' : 'individual'}`, k.modality, k.format))}</div>`}
<div class="marcar">${calendar({ base: '/horario', query: q(modality, format), month, day, days, min: first, legend: 'aluno' })}
<section class="lista" aria-live="polite">${day ? html`<h2>${fmtDay(day)}</h2>` : ''}
${list.length ? html`${parts(list).map(([part, l]) => html`<h3>${part}</h3>${l.map((c) => row(c, fresh))}`)}${list.some((c) => c.quick) && html`<p class="fino regra">${rule}</p>`}${next && html`<a class="seguinte" data-troca href="/horario?dia=${next.slice(0, 10)}${q(modality, format)}">Mais vagas: ${fmtDay(next)}${icon('direita')}</a>`}`
    : html`<div class="nada"><p>${day ? 'Não há aulas abertas neste dia.' : 'Não há aulas abertas neste mês.'}</p>
${next ? html`<a class="btn" data-troca href="/horario?dia=${next.slice(0, 10)}${q(modality, format)}">Ver ${fmtDay(next)}</a>` : html`<p>O estúdio ainda não abriu novas aulas. Volta a ver em breve.</p>`}</div>`}${offerCard(offer)}</section></div>`;
}

export function classDetailPage({ c, position, clash, canCancel, deadline, s, pass, usedPass }) {
  const started = c.starts <= now(), full = free(c) <= 0;
  const rule = `Podes cancelar sem problema até ${fmtDay(deadline)}, às ${hour(deadline)}.${pass.pass && s.noShowCharges ? ' Depois disso, a aula conta como usada, mesmo que faltes.' : ''}`;
  const late = deadline <= now();
  let act;
  if (c.cancelled) act = html`<p class="nota mau">O estúdio cancelou esta aula.</p><a class="btn" href="/horario">Escolher outra</a>`;
  else if (c.mine === 'confirmada' || c.mine === 'pendente') act = html`<p class="nota ${c.mine === 'confirmada' ? 'bom' : 'espera'}">${icon(c.mine === 'confirmada' ? 'certo' : 'relogio')}
${c.mine === 'confirmada' ? 'O teu lugar está confirmado.' : 'O estúdio ainda vai confirmar o teu pedido.'}</p>
${usedPass && html`<p class="fino">Descontada em: ${usedPass}</p>`}
<a class="btn claro" href="/aulas/${c.id}/aula.ics">Juntar ao meu calendário</a>
${started ? '' : canCancel ? html`<details class="cancelar"><summary>Cancelar marcação</summary><p>Se cancelares, o lugar passa para outra pessoa${usedPass && ' e a aula volta ao teu pack'}.</p>${post(`/marcacoes/${c.booking}/cancelar`, 'Sim, cancelar', 'perigo')}</details>`
    : html`<p class="fino">O prazo para cancelar já terminou. Se não puderes vir, avisa o estúdio${s.phone && `: ${s.phone}`}.</p>`}`;
  else if (started) act = html`<p class="nota">Esta aula já começou.</p><a class="btn" href="/horario">Ver próximas aulas</a>`;
  else if (clash) act = html`<p class="nota espera">Já tens outra aula a esta hora.</p><a class="btn claro" href="/minhas">Ver as minhas aulas</a>`;
  else if (c.mine === 'espera' && full) act = html`<p class="nota espera">${icon('relogio')}Estás em ${position}.º lugar na lista de espera. Se abrir vaga a tempo, ficas com ela e avisamos-te.</p>
${post(`/marcacoes/${c.booking}/cancelar`, 'Sair da lista de espera', 'claro')}`;
  else if (s.requirePass && !pass.pass) act = html`<p class="nota espera">${icon('packs')}${pass.why}</p><a class="btn" href="/packs">Ver packs</a>`;
  else act = html`${late && !full && html`<p class="nota espera">${icon('info')}Falta pouco para a aula: depois de marcares, já não dá para cancelar na app.</p>`}
${post(`/aulas/${c.id}/marcar`, c.mine === 'espera' ? 'Ficar com a vaga' : full ? 'Entrar na lista de espera' : s.autoConfirm ? 'Confirmar marcação' : 'Pedir marcação')}
${!full && passNote(pass, s)}
${!late && html`<p class="fino">${full ? 'Se abrir uma vaga, o lugar é teu e avisamos-te.' : rule}</p>`}`;
  return html`<p class="voltar"><a href="/horario?dia=${c.starts.slice(0, 10)}">${icon('esquerda')}Calendário</a></p>
<div class="detalhe"><section class="bilhete"><header>${tile(c)}<div><h1>${name(c)}</h1><p>${kind(c)}</p></div></header>
<p class="quando"><b>${fmtDay(c.starts)}</b><span>${hour(c.starts)} às ${hour(c.ends)}</span></p>${seats(c)}</section>
<section class="acoes">${act}</section>
<section class="mais"><h2>Instrutor</h2><div class="pessoa">${avatar(c.instructor)}<div><b>${c.instructor}</b>${c.bio && html`<p>${c.bio}</p>`}</div></div>
${s.address && html`<h2>Onde</h2><p class="linha">${icon('local')}<a href="https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(s.address)}" rel="noopener">${s.address}</a></p>`}</section></div>`;
}

const mineRow = (b, extra = '') => html`<div class="aula"><a class="alvo" href="/aulas/${b.class_id}"><span class="data"><b>${Number(b.starts.slice(8, 10))}</b>${fmtDate(b.starts).split(' de ')[1].slice(0, 3)}</span>
<span class="info"><b>${name(b)}</b><span>${hour(b.starts)} · ${b.instructor}</span></span></a>${b.attendance || b.starts > now() ? chip(b) : html`<span class="estado">Por registar</span>`}${extra}</div>`;

export function homePage({ user, next, open, rhythm, s, passes, offer, kinds }) {
  return html`<h1>Olá, ${user.name.split(' ')[0]}</h1><div class="inicio">
${next ? html`<a class="proxima" href="/aulas/${next.class_id}">${rings(['treino', 'pilates', 'fisio'])}<span class="rot">${next.starts.startsWith(today()) ? 'Hoje' : 'A tua próxima aula'}</span>
<span class="g">${hour(next.starts)}</span><b>${fmtDay(next.starts)}</b><span>${name(next)} com ${next.instructor}</span>${next.status !== 'confirmada' && html`<span class="estado espera">Por confirmar</span>`}</a>`
    : html`<section class="proxima">${rings(['treino', 'pilates', 'fisio'])}<span class="rot">Sem aulas marcadas</span><b>Quando é o próximo treino?</b><a class="btn branco" href="/horario">Ver calendário</a></section>`}
${weekCard(rhythm)}
${kinds.length > 1 && html`<section class="abertas"><h2>O que vais fazer a seguir?</h2><div class="servicos">${kinds.map(([m, how]) => html`<a class="servico ${m}" href="/horario?modalidade=${m}">${drawing(m)}<span><b>${m === 'pt' ? 'Treino' : 'Pilates'}</b>${how}</span></a>`)}</div></section>`}
${passes.length > 0 ? html`<section class="abertas"><header><h2>O teu plano</h2><a href="/packs">Ver tudo</a></header><div class="passes">${passes.map(passCard)}</div></section>`
    : offer ? html`<div class="abertas">${offerCard(offer)}</div>` : s.packs && html`<section class="abertas"><header><h2>O teu plano</h2><a href="/packs">Ver planos</a></header><p class="nada">Ainda não tens nenhum plano ou pack ativo.</p></section>`}
<section class="abertas"><header><h2>Próximas vagas</h2><a href="/horario">Calendário</a></header>
${open.length ? open.map((c) => html`<a class="aula" href="/aulas/${c.id}"><span class="data"><b>${Number(c.starts.slice(8, 10))}</b>${fmtDate(c.starts).split(' de ')[1].slice(0, 3)}</span>
<span class="info"><b>${name(c)}</b><span>${hour(c.starts)} · ${c.instructor}</span>${seats(c)}</span><span class="acao">Marcar</span></a>`) : html`<p class="nada">Neste momento não há vagas. ${s.phone && `Fala com o estúdio: ${s.phone}.`}</p>`}</section></div>`;
}

export function minePage({ tab, list, month, total, missed, studentMarks }) {
  const t = (id, label) => html`<a data-troca href="/minhas${id && `?ver=${id}`}" ${tab === id ? html`aria-current="true"` : ''}>${label}</a>`;
  return html`<h1>As minhas aulas</h1><div class="abas">${t('', 'Próximas')}${t('historico', 'Histórico')}</div>
${tab === 'historico' && html`<dl class="numeros"><div><dt>Este mês</dt><dd>${month}</dd></div><div><dt>No total</dt><dd>${total}</dd></div><div><dt>Faltas</dt><dd>${missed}</dd></div></dl>`}
${list.length ? list.map((b) => mineRow(b, tab === 'historico' && studentMarks && b.attendance_by !== 'equipa'
    ? post(`/marcacoes/${b.id}/realizei`, b.attendance ? 'Desfazer' : 'Realizei o treino', 'claro mini', hidden('feito', b.attendance ? '' : '1')) : ''))
    : tab === 'historico' ? html`<p class="nada">As aulas que fizeres aparecem aqui.</p>`
    : html`<div class="nada"><p>Ainda não tens aulas marcadas.</p><a class="btn" href="/horario">Ver calendário</a></div>`}`;
}

// ---------- Perfil ----------
export const profilePage = ({ user: u, plan, s, total, mailReady }) => html`<header class="cabeca">${avatar(u.name, 'grande')}<div><h1>${u.name}</h1>
<p>${num(u.id)} · Conta criada em ${fmtDate(u.created_at.slice(0, 10))}${u.role === 'aluno' && ` · ${total} ${total === 1 ? 'treino realizado' : 'treinos realizados'}`}</p></div><span class="estado bom">Conta de ${ROLES[u.role].toLowerCase()}</span></header>
<div class="perfil">${plan && myPlan(plan)}<section class="painel"><h2>Dados pessoais</h2><form class="form" method="post" action="/perfil/dados">
${field('Nome', 'name', html`required maxlength="80" autocomplete="name" value="${u.name}"`)}
${field('Telemóvel', 'phone', html`type="tel" maxlength="20" autocomplete="tel" value="${u.phone}"`)}
${u.role !== 'aluno' && html`<label class="campo">Apresentação<textarea name="bio" maxlength="300" rows="3">${u.bio}</textarea><small>Os clientes veem este texto nas tuas aulas.</small></label>`}
${u.role === 'aluno' && check('reminders', u.reminders, 'Receber lembretes antes das aulas', mailReady ? '' : 'O estúdio ainda não ativou os emails.')}
<button>Guardar</button></form></section>
<section class="painel"><h2>Email e palavra-passe</h2><p>Entras com <b>${u.email}</b></p>
<details><summary>Mudar email</summary><form class="form" method="post" action="/perfil/email">${field('Novo email', 'email', html`type="email" required autocomplete="email"`)}
${field('Palavra-passe atual', 'atual', html`type="password" required autocomplete="current-password"`)}<button>Mudar email</button></form></details>
<details><summary>Mudar palavra-passe</summary><form class="form" method="post" action="/perfil/palavra-passe">${field('Palavra-passe atual', 'atual', html`type="password" required autocomplete="current-password"`)}
${field('Nova palavra-passe', 'password', pwNew, 'Pelo menos 8 caracteres. As sessões noutros aparelhos são terminadas.')}<button>Mudar palavra-passe</button></form></details></section>
<section class="painel"><h2>Ter a app no telemóvel</h2><p><b>iPhone:</b> no Safari, toca em Partilhar e depois em "Adicionar ao ecrã principal".</p>
<p><b>Android:</b> no Chrome, abre o menu dos três pontos e toca em "Adicionar ao ecrã principal".</p></section>
<section class="painel"><h2>Privacidade</h2><p><a href="/privacidade">Política de privacidade</a></p><p><a href="/perfil/dados.json">Descarregar os meus dados</a></p>
${u.role === 'aluno' && html`<details><summary>Apagar a minha conta</summary><p>Cancela as tuas próximas aulas e apaga o teu nome, email e telemóvel. Não dá para voltar atrás.</p>
<form class="form" method="post" action="/perfil/apagar">${field('Palavra-passe atual', 'atual', html`type="password" required autocomplete="current-password"`)}<button class="perigo">Apagar a conta</button></form></details>`}</section></div>
${post('/sair', html`${icon('sair')}Terminar sessão`, 'claro')}`;

export const privacyPage = ({ s }) => html`<article class="texto"><h1>Política de privacidade</h1>
<p>Quem trata os teus dados é ${s.legalName || studio()}${s.nif && `, NIF ${s.nif}`}${s.address && `, ${s.address}`}. ${s.contactEmail || s.phone ? `Para qualquer pedido sobre os teus dados: ${[s.contactEmail, s.phone].filter(Boolean).join(' ou ')}.` : 'Para qualquer pedido sobre os teus dados, fala com o estúdio.'}</p>
<h2>Que dados guardamos</h2><p>Nome, email, telemóvel (se o indicares ou o deres ao estúdio), as tuas marcações, as presenças e os packs que compraste (valor, data e forma de pagamento). A palavra-passe é guardada de forma cifrada e ninguém a consegue ler.</p>
<p>A app não pede dados de saúde. Se tens uma lesão ou outra condição, fala diretamente com o instrutor.</p>
<h2>Para que servem</h2><p>Para gerir a tua conta e as tuas aulas, ou seja, para prestar o serviço que pediste, e para te enviar avisos sobre elas. Se o estúdio te inscrever, cria uma ficha com o teu nome, email e telemóvel e envia-te um convite. Não os usamos para publicidade nem os vendemos.</p>
<h2>Quem os vê</h2><p>A administração e os instrutores do estúdio. Os outros clientes não veem o teu nome. As empresas que alojam a app, a ligam à internet e enviam os emails e SMS tratam os dados só para esse fim.</p>
<h2>Durante quanto tempo</h2><p>Enquanto tiveres conta ou ficha no estúdio. Se a apagares, os teus dados pessoais são eliminados logo e saem das cópias de segurança no prazo máximo de 90 dias. As presenças e os pagamentos ficam registados sem o teu nome.</p>
<h2>Os teus direitos</h2><p>No teu perfil podes corrigir, descarregar e apagar os teus dados. Também podes pedir a limitação do tratamento ou opor-te a ele, e apresentar queixa à <a href="https://www.cnpd.pt/" rel="noopener">Comissão Nacional de Proteção de Dados</a>.</p>
<h2>Cookies</h2><p>Usamos apenas os necessários para manter a tua sessão iniciada e mostrar avisos. Não há cookies de publicidade nem de análise.</p><p><a href="/">Voltar</a></p></article>`;

export const messagePage = (title, text) => html`<h1>${title}</h1><p>${text}</p><p><a class="btn" href="/">Voltar ao início</a></p>`;
