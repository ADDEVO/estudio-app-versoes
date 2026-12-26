// Peças comuns a todas as páginas.
import { addDays, addMonths, fmtDay, fmtMonth, gridOf, monday, today } from './time.js';

class Raw { constructor(s) { this.s = s; } }
const esc = (v) => v instanceof Raw ? v.s : Array.isArray(v) ? v.map(esc).join('')
  : v === null || v === undefined || v === false ? ''
  : String(v).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
// Tudo o que entra nos modelos é escapado; só outro html`` passa intacto.
export const html = (t, ...v) => new Raw(t.reduce((a, s, i) => a + esc(v[i - 1]) + s));

const PATHS = {
  inicio: '<path d="M4 11.5 12 5l8 6.5V19a1 1 0 0 1-1 1h-4.5v-5h-5v5H5a1 1 0 0 1-1-1z"/>',
  calendario: '<rect x="4" y="5.5" width="16" height="14.5" rx="2.5"/><path d="M4 10h16M8.5 3.5v4M15.5 3.5v4"/>',
  aulas: '<path d="m4 7 1.5 1.5L8.5 5.5M4 17l1.5 1.5 3-3M12 7h8M12 17h8"/>',
  perfil: '<circle cx="12" cy="8.5" r="3.8"/><path d="M4.5 20c.8-3.700 3.800-5.600 7.500-5.600s6.700 1.900 7.500 5.600"/>',
  alunos: '<circle cx="9" cy="9" r="3.300"/><path d="M2.800 19.500c.6-3.200 3.100-4.900 6.200-4.900s5.600 1.700 6.200 4.900M15.500 5.900a3.300 3.300 0 0 1 0 6.200M17.500 14.900c2 .6 3.300 2.200 3.700 4.600"/>',
  packs: '<path d="M5.500 6.500h13A1.500 1.500 0 0 1 20 8v2.200a1.900 1.900 0 0 0 0 3.600V16a1.500 1.500 0 0 1-1.500 1.500h-13A1.500 1.500 0 0 1 4 16v-2.200a1.900 1.900 0 0 0 0-3.600V8a1.500 1.500 0 0 1 1.500-1.500z"/><path d="M14 9.500v5"/>',
  semana: '<rect x="4" y="5" width="16" height="14" rx="2.5"/><path d="M9.3 5v14M14.700 5v14M4 9.500h16"/>',
  repetir: '<path d="M5 11a7 7 0 0 1 12-4.500L19 8.500M19 4.500v4h-4M19 13a7 7 0 0 1-12 4.500L5 15.500M5 19.500v-4h4"/>',
  criar: '<circle cx="12" cy="12" r="8.500"/><path d="M12 8v8M8 12h8"/>',
  definicoes: '<path d="M4 7.500h9M17 7.500h3M4 16.500h3M11 16.500h9"/><circle cx="15" cy="7.500" r="2"/><circle cx="9" cy="16.500" r="2"/>',
  esquerda: '<path d="m14.500 6-6 6 6 6"/>', direita: '<path d="m9.500 6 6 6-6 6"/>',
  local: '<path d="M12 21c4.500-4.600 6.700-8 6.700-11a6.700 6.700 0 0 0-13.400 0c0 3 2.200 6.400 6.700 11z"/><circle cx="12" cy="10" r="2.400"/>',
  relogio: '<circle cx="12" cy="12" r="8"/><path d="M12 7.500V12l3 2"/>',
  certo: '<path d="m5 12.500 4.500 4.500L19 7.500"/>',
  sair: '<path d="M14 5H6.500A1.500 1.500 0 0 0 5 6.500v11A1.500 1.500 0 0 0 6.500 19H14M10.500 12H20M16.500 8.500 20 12l-3.500 3.500"/>',
  info: '<circle cx="12" cy="12" r="8.500"/><path d="M12 11v5M12 7.800v.1"/>',
};
export const icon = (n) => new Raw(`<svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${PATHS[n]}</svg>`);

// A lotação desenha-se como uma mola de reformer: cada volta é um lugar, as cheias estão ocupadas.
export function spring(total, on, label) {
  const loops = Array.from({ length: total }, (_, i) => i);
  const loop = (i) => `<ellipse cx="${7 + i * 8}" cy="11" rx="5.500" ry="9"/>`;
  return new Raw(`<svg class="mola" width="${total * 8 + 6}" height="22" viewBox="0 0 ${total * 8 + 6} 22" fill="none" ${label ? `role="img" aria-label="${esc(label)}"` : 'aria-hidden="true"'}>
<g class="livre">${loops.slice(on).map(loop).join('')}</g><g class="cheia">${loops.slice(0, on).map(loop).join('')}</g></svg>`);
}
// O leque: um V por cor, de fora para dentro. É desenhado com linhas grossas que saem do mesmo ponto.
const VS = { apagado: '#2b6a56', escuro: '#1f5a48', treino: '#ff6b2c', pilates: '#f6b6cf', ceu: '#a9cdf0', claro: '#f2f5f1' };
export function fan(colors) {
  const n = colors.length, step = n < 4 ? 23 : 68 / (n - 1), first = n === 1 ? 35 : (n < 4 ? 73 : 82) - step * (n - 1);
  const at = (deg, r) => `${(Math.sin(deg * Math.PI / 180) * r).toFixed(1)} ${(-Math.cos(deg * Math.PI / 180) * r).toFixed(1)}`;
  const v = (color, i) => {
    const deg = first + step * (n - 1 - i), [hx, hy] = at(-deg, 580).split(' ');
    return `<g stroke="${VS[color]}" fill="${VS[color]}"><path fill="none" d="M${at(-deg, 467)} 0 0 ${at(deg, 824)}"/><circle cx="${hx}" cy="${hy}" r="47" stroke="none"/></g>`;
  };
  return new Raw(`<svg class="leque" viewBox="-640 -860 1500 860" stroke-width="70" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${colors.map(v).join('')}</svg>`);
}
// Um V por treino do objetivo: com cor quando está feito.
export const goalFan = (done, goal) => fan(Array.from({ length: goal }, (_, i) => i < done ? ['treino', 'pilates', 'ceu', 'claro'][i % 4] : 'apagado'));

export const studio = () => process.env.STUDIO_NAME || 'O Meu Estúdio';
// Com o nome da marca aparece o logótipo; com outro nome, o nome escrito.
export const brand = (white) => studio().trim().toLowerCase() === 'leve'
  ? html`<img src="/marca/leve-${white ? 'branco' : 'cor'}.svg" width="349" height="145" alt="Leve">` : studio();
export const initials = (n) => n.trim().split(/\s+/).filter((_, i, a) => i === 0 || i === a.length - 1).map((w) => [...w][0].toUpperCase()).join('');
export const avatar = (n, cls = '') => html`<span class="avatar ${cls}" aria-hidden="true">${initials(n)}</span>`;

// O número (ID) de cada pessoa na app.
export const num = (id) => `N.º ${id}`;
export const post = (action, label, cls = '', extra = '') =>
  html`<form method="post" action="${action}">${extra}<button class="${cls}">${label}</button></form>`;
export const hidden = (name, value) => html`<input type="hidden" name="${name}" value="${value}">`;
export const field = (label, name, attrs = '', hint = '') =>
  html`<label class="campo">${label}<input name="${name}" ${attrs}>${hint && html`<small>${hint}</small>`}</label>`;
export const check = (name, on, label, hint = '') =>
  html`<label class="opcao"><input type="checkbox" name="${name}" ${on && 'checked'}><span>${label}${hint && html`<small>${hint}</small>`}</span></label>`;
export const pwNew = html`type="password" required minlength="8" maxlength="200" autocomplete="new-password"`;

export function layout({ user, path = '', title, flash, body, s }) {
  const tabs = !user ? [] : user.role === 'aluno'
    ? [['/inicio', 'Início', 'inicio'], ['/horario', 'Calendário', 'calendario'], ['/minhas', s.packs ? 'Aulas' : 'As minhas aulas', 'aulas'],
      ...(s.packs ? [['/packs', 'Plano', 'packs']] : []), ['/perfil', 'Perfil', 'perfil']]
    : [['/equipa/semana', 'Calendário', 'semana'], ['/equipa', 'Dia', 'calendario'], ['/equipa/nova', 'Criar aulas', 'criar', user.role === 'admin' ? 'so-grande' : ''], ['/equipa/alunos', 'Clientes', 'alunos'],
      ...(user.role === 'admin' ? [['/admin/packs', 'Planos', 'packs'], ['/admin/instrutores', 'Instrutores', 'perfil', 'so-grande'], ['/admin', 'Definições', 'definicoes'], ['/perfil', 'Perfil', 'perfil', 'so-grande']] : [['/perfil', 'Perfil', 'perfil']])];
  // A página ativa é a do endereço mais comprido que corresponde (ex.: /equipa/alunos/3 → Clientes).
  const at = path.startsWith('/aulas/') ? '/horario' : path.startsWith('/equipa/aulas/') ? '/equipa/semana' : tabs.map((t) => t[0]).filter((h) => path === h || path.startsWith(`${h}/`)).sort((a, b) => b.length - a.length)[0];
  const contact = [s.address, s.phone, s.contactEmail].filter(Boolean);
  return '<!doctype html>' + html`<html lang="pt-PT" data-tema="${s.theme}"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><title>${title} · ${studio()}</title>
<link rel="manifest" href="/manifest.webmanifest"><link rel="icon" href="/icon-${s.theme}-192.png"><link rel="apple-touch-icon" href="/icon-${s.theme}-192.png">
<link rel="stylesheet" href="/style.css"><script src="/app.js" defer></script>${path === '/equipa/semana' && html`<script src="/semana.js" defer></script>`}</head><body class="${user ? 'dentro' : 'fora'}">
<a class="saltar" href="#conteudo">Saltar para o conteúdo</a>
${user && html`<header class="topo"><a class="marca" href="/">${brand()}</a><a href="/perfil" aria-label="Perfil">${avatar(user.name)}</a></header>
<nav class="menu" aria-label="Principal"><a class="marca" href="/">${brand()}</a>
${tabs.map(([href, label, i, cls]) => html`<a href="${href}" class="${cls}" ${href === at ? html`aria-current="page"` : ''}>${icon(i)}<span>${label}</span></a>`)}</nav>`}
<main id="conteudo">${flash && html`<p class="aviso ${flash.ok ? 'bom' : 'mau'}" role="status">${flash.text}</p>`}${body}
<footer>${contact.length > 0 && html`<p>${contact.join(' · ')}</p>`}<p><a href="/privacidade">Privacidade</a>
<a href="https://www.livroreclamacoes.pt/" rel="noopener">Livro de reclamações</a></p></footer></main></body></html>`.s;
}

/* O calendário único, usado por alunos e equipa.
   days: { 'AAAA-MM-DD': { open, full, mine, total } }   query: parâmetros a manter nos links */
export function calendar({ base, query = '', month, day, days, min, legend }) {
  const first = `${month}-01`, next = addMonths(month, 1), prev = addMonths(month, -1);
  const cells = [], [from, to] = gridOf(month);
  for (let d = from; d < to; d = addDays(d, 1)) cells.push(d);
  // Com treinos feitos neste mês, as semanas passadas também ficam à vista no telemóvel.
  const record = Object.values(days).some((x) => x.done);
  const cell = (d) => {
    const x = days[d], n = Number(d.slice(8)), now = `${d === today() ? 'hoje' : ''} ${d.startsWith(month) ? '' : 'fora'} ${legend === 'aluno' && d < monday(today()) && !record ? 'passada' : ''} ${x?.done ? 'treinou' : x?.mine ? 'marcado' : ''}`;
    if (!x && legend === 'aluno') return html`<span class="dia ${now} vazio">${n}</span>`;
    const what = !x ? 'sem aulas' : legend === 'equipa' ? `${x.total} ${x.total === 1 ? 'aula' : 'aulas'}`
      : [x.done && 'treino feito', x.mine && 'já tens aula marcada', x.open ? `${x.open} com vagas` : x.total > 0 && !x.mine && 'só lista de espera'].filter(Boolean).join(', ');
    return html`<a class="dia ${now} ${x ? '' : 'vazio'}" data-troca href="${base}?dia=${d}${query}" aria-label="${fmtDay(d)}, ${what}" ${d === day ? html`aria-current="date"` : ''}>${n}
<i class="${x?.done ? 'feito' : x?.mine ? 'minha' : x?.open ? 'vaga' : x ? 'cheia' : ''}"></i></a>`;
  };
  const arrow = (m, i, label, off) => off ? html`<span class="seta off">${icon(i)}</span>` : html`<a class="seta" data-troca href="${base}?mes=${m}${query}" aria-label="${label}">${icon(i)}</a>`;
  return html`<section class="cal" aria-label="Calendário"><header><h2>${fmtMonth(first)}</h2>
${arrow(prev, 'esquerda', 'Mês anterior', min && prev < min)}${arrow(next, 'direita', 'Mês seguinte')}</header>
<div class="grelha">${['seg', 'ter', 'qua', 'qui', 'sex', 'sáb', 'dom'].map((d) => html`<b aria-hidden="true">${d}</b>`)}${cells.map(cell)}</div>
${legend === 'aluno' && html`<p class="legenda"><span><i class="vaga"></i>Com vagas</span><span><i class="cheia"></i>Lista de espera</span><span><i class="minha"></i>Já marcaste</span>${record && html`<span><i class="feito"></i>Treino feito</span>`}</p>`}</section>`;
}

export const parts = (list) => [['Manhã', '00', '13'], ['Tarde', '13', '18'], ['Fim do dia', '18', '24']]
  .map(([name, a, b]) => [name, list.filter((c) => c.starts.slice(11, 13) >= a && c.starts.slice(11, 13) < b)]).filter(([, l]) => l.length);
