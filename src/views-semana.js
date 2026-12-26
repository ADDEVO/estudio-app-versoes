// Calendário da semana. No computador, as aulas arrastam-se (public/semana.js); no telemóvel vê-se um dia de cada vez.
import { kind } from './logic.js';
import { hidden, html, icon } from './ui.js';
import { name, seats } from './views.js';
import { nameTags } from './views-equipa.js';
import { addDays, fmtDay, fmtShort, hour, minutes, now, today } from './time.js';

const DAYS = ['seg', 'ter', 'qua', 'qui', 'sex', 'sáb', 'dom'];
const min = (t) => Number(t.slice(11, 13)) * 60 + Number(t.slice(14, 16));

export function weekPage({ day, from, list, names, who, admin, teachers }) {
  const q = who && admin ? `&instrutor=${who}` : '', t = now(), days = DAYS.map((_, i) => addDays(from, i));
  const first = Math.min(7, ...list.map((c) => Math.floor(min(c.starts) / 60))), last = Math.max(21, ...list.map((c) => Math.ceil((min(c.starts) + minutes(c.starts, c.ends)) / 60)));
  const hours = Array.from({ length: last - first }, (_, i) => first + i);
  const link = (d, label, i) => html`<a class="seta" data-troca href="/equipa/semana?dia=${d}${q}" aria-label="${label}">${icon(i)}</a>`;
  const card = (c) => html`<a class="bloco ${c.modality} ${c.starts <= t ? 'passado' : ''}" href="/equipa/aulas/${c.id}" draggable="false" data-id="${c.id}" data-inicio="${min(c.starts)}" data-duracao="${minutes(c.starts, c.ends)}" ${c.starts > t && 'data-mover'} ${c.fixed && 'data-fixa'} data-nome="${name(c)}">
<span class="quando-bloco">${hour(c.starts)}${c.fixed && html`<span title="Todas as semanas">${icon('repetir')}</span>`}<span class="vagas" title="Inscritos e lugares">${c.taken}/${c.capacity}</span></span><b>${name(c)}</b><span class="quem">${c.title && html`<span class="so-lista">${kind(c)} · </span>`}${c.instructor}</span>${seats(c)}${nameTags(names[c.id])}</a>`;
  return html`<header class="cabeca"><h1>Calendário</h1><a class="btn" href="/equipa/nova?dia=${day < today() ? today() : day}${q}">Criar aula</a></header>
<div class="barra-semana"><div class="linha">${link(addDays(day, -7), 'Semana anterior', 'esquerda')}${link(addDays(day, 7), 'Semana seguinte', 'direita')}<h2>${fmtShort(from)} a ${fmtShort(days[6])}</h2></div>
<a class="btn claro mini" data-troca href="/equipa/semana?dia=${today()}${q}">Hoje</a>
<p class="legenda nomes"><span class="cor pilates">Pilates</span><span class="cor pt">Treino</span><span class="sem-conta">Ainda sem conta</span></p>
${admin && teachers.length > 1 && html`<div class="filtros" role="group" aria-label="Instrutor"><a class="filtro" data-troca href="/equipa/semana?dia=${day}" ${!who && html`aria-current="true"`}>Todos</a>${teachers.map((x) => html`<a class="filtro" data-troca href="/equipa/semana?dia=${day}&instrutor=${x.id}" ${who === x.id && html`aria-current="true"`}>${x.name}</a>`)}</div>`}</div>
<p class="fino dica">Arrasta uma aula para mudar o dia ou a hora. Carrega num espaço vazio para criar uma aula.</p>
<div class="semana" data-de="${first}" data-ate="${last}" data-vista="${day}" data-instrutor="${admin ? who : 0}">
<div class="dias-semana"><span></span>${days.map((d, i) => html`<a data-troca href="/equipa/semana?dia=${d}${q}" class="${d === today() ? 'hoje' : ''}" ${d === day && html`aria-current="date"`} aria-label="${fmtDay(d)}">${DAYS[i]}<b>${Number(d.slice(8))}</b></a>`)}</div>
<div class="corpo"><div class="horas" aria-hidden="true">${hours.map((h) => html`<span>${String(h).padStart(2, '0')}:00</span>`)}</div>
${days.map((d) => { const l = list.filter((c) => c.starts.startsWith(d)); return html`<section class="coluna ${d === day ? 'atual' : ''}" data-dia="${d}" ${d < today() && 'data-passado'} aria-label="${fmtDay(d)}">${l.length ? l.map(card) : html`<p class="nada">Sem aulas neste dia.</p>`}</section>`; })}</div></div>
<dialog id="mover" aria-labelledby="mover-titulo"><form method="post"><h2 id="mover-titulo">Mudar a aula?</h2><p id="mover-texto"></p><p class="fino">Quem está inscrito é avisado por email, se os emails estiverem ativos.</p>
${hidden('day', '')}${hidden('time', '')}${hidden('volta', 'semana')}${hidden('vista', day)}${hidden('instrutor', admin ? who : 0)}
<div class="botoes"><button id="mover-uma">Mudar</button><button id="mover-todas" class="claro" name="todas" value="1">Esta e as seguintes</button><button type="button" class="claro" id="mover-nao">Voltar atrás</button></div></form></dialog>`;
}
