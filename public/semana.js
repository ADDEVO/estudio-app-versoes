// Calendário da semana no computador: coloca as aulas na grelha e deixa arrastá-las.
const wide = matchMedia('(min-width: 900px)'), HOUR = 96, STEP = 15;
const two = (n) => String(n).padStart(2, '0'), clock = (m) => `${two(Math.floor(m / 60))}:${two(m % 60)}`;
const long = (day) => new Date(`${day}T12:00:00`).toLocaleDateString('pt-PT', { weekday: 'long', day: 'numeric', month: 'long' });

function place(week) {
  const from = week.dataset.de * 60, px = (m) => `${m * HOUR / 60}px`;
  for (const col of week.querySelectorAll('.coluna')) {
    const list = [...col.querySelectorAll('.bloco')].map((el) => ({ el, a: Number(el.dataset.inicio), b: Number(el.dataset.inicio) + Number(el.dataset.duracao) }));
    col.style.height = wide.matches ? px((week.dataset.ate - week.dataset.de) * 60) : '';
    // Aulas à mesma hora ficam lado a lado.
    let group = [], end = -1;
    const flush = () => {
      const lanes = [];
      for (const x of group) { let i = lanes.findIndex((e) => e <= x.a); if (i < 0) i = lanes.length; lanes[i] = x.b; x.lane = i; }
      for (const x of group) Object.assign(x.el.style, wide.matches
        ? { top: px(x.a - from), height: `calc(${px(x.b - x.a)} - 2px)`, left: `${100 * x.lane / lanes.length}%`, width: `calc(${100 / lanes.length}% - 3px)` }
        : { top: '', height: '', left: '', width: '' });
      group = [];
    };
    for (const x of list) { if (x.a >= end) flush(); group.push(x); end = Math.max(group.length > 1 ? end : -1, x.b); }
    flush();
  }
}

let drag = null, dragged = false;
const week = () => document.querySelector('.semana');
const columnAt = (x) => [...document.querySelectorAll('.coluna')].find((c) => { const r = c.getBoundingClientRect(); return x >= r.left && x < r.right; });

document.addEventListener('pointerdown', (e) => {
  const el = e.target.closest?.('.bloco[data-mover]');
  dragged = false;
  if (!el || e.button || !wide.matches || e.pointerType === 'touch') return;
  drag = { el, x: e.clientX, y: e.clientY, grab: e.clientY - el.getBoundingClientRect().top };
});
document.addEventListener('pointermove', (e) => {
  if (!drag) return;
  if (!drag.ghost) {
    if (Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 6) return;
    drag.ghost = Object.assign(document.createElement('div'), { className: 'sombra' });
    drag.el.classList.add('a-arrastar');
    document.body.classList.add('arrastar');
  }
  e.preventDefault();
  const w = week(), col = columnAt(e.clientX), size = Number(drag.el.dataset.duracao);
  if (!col || 'passado' in col.dataset) { drag.ghost.remove(); drag.to = null; return; }
  const raw = (e.clientY - drag.grab - col.getBoundingClientRect().top) * 60 / HOUR + w.dataset.de * 60;
  const at = Math.max(w.dataset.de * 60, Math.min(w.dataset.ate * 60 - size, Math.round(raw / STEP) * STEP));
  drag.to = { day: col.dataset.dia, time: clock(at), at };
  drag.ghost.textContent = `${clock(at)} ${drag.el.dataset.nome}`;
  Object.assign(drag.ghost.style, { top: `${(at - w.dataset.de * 60) * HOUR / 60}px`, height: `${size * HOUR / 60}px` });
  col.append(drag.ghost);
});
function drop(ask) {
  if (!drag) return;
  const { el, ghost, to } = drag;
  drag = null;
  document.body.classList.remove('arrastar');
  if (!ghost) return;
  dragged = true;
  setTimeout(() => { dragged = false; }, 50);
  el.classList.remove('a-arrastar');
  const same = to && to.day === el.closest('.coluna').dataset.dia && to.at === Number(el.dataset.inicio);
  if (!ask || !to || same) return ghost.remove();
  const box = document.querySelector('#mover'), form = box.querySelector('form'), fixed = 'fixa' in el.dataset;
  form.action = `/equipa/aulas/${el.dataset.id}/mover`;
  form.elements.day.value = to.day;
  form.elements.time.value = to.time;
  document.querySelector('#mover-texto').textContent = `${el.dataset.nome} passa para ${long(to.day)}, às ${to.time}.`;
  document.querySelector('#mover-uma').textContent = fixed ? 'Só esta aula' : 'Mudar';
  document.querySelector('#mover-todas').hidden = !fixed;
  box.addEventListener('close', () => ghost.remove(), { once: true });
  box.showModal();
}
document.addEventListener('pointerup', () => drop(true));
document.addEventListener('pointercancel', () => drop(false));
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') drop(false); });
document.addEventListener('dragstart', (e) => { if (e.target.closest?.('.semana')) e.preventDefault(); });
document.addEventListener('click', (e) => {
  if (e.target.id === 'mover-nao') return document.querySelector('#mover').close();
  if (dragged) { dragged = false; e.preventDefault(); return; }
  // Um espaço vazio cria uma aula a essa hora.
  const col = e.target.matches?.('.coluna') && wide.matches && !('passado' in e.target.dataset) && e.target;
  if (!col) return;
  const w = week(), at = Math.floor(((e.clientY - col.getBoundingClientRect().top) * 60 / HOUR + w.dataset.de * 60) / 30) * 30;
  location.href = `/equipa/nova?dia=${col.dataset.dia}&hora=${clock(at)}${w.dataset.instrutor > 0 ? `&instrutor=${w.dataset.instrutor}` : ''}`;
}, true);
const start = () => { const w = week(); if (w) place(w); };
wide.addEventListener('change', start);
document.addEventListener('pagina', start);
start();
