// Mudar de dia ou de filtro sem recarregar a página. Sem JavaScript, os links funcionam na mesma.
const root = document.documentElement;
let last = 0;
async function swap(url, push, reveal) {
  const turn = ++last;
  root.classList.add('a-carregar');
  try {
    const r = await fetch(url, { headers: { Accept: 'text/html' } });
    if (!r.ok || r.redirected) throw new Error('recarregar');
    const doc = new DOMParser().parseFromString(await r.text(), 'text/html');
    if (turn !== last) return;
    const keep = document.activeElement?.getAttribute?.('href');
    document.querySelector('main').replaceWith(document.adoptNode(doc.querySelector('main')));
    document.title = doc.title;
    document.dispatchEvent(new Event('pagina'));
    if (push) history.pushState(null, '', url);
    if (keep) [...document.querySelectorAll('main a')].find((a) => a.getAttribute('href') === keep)?.focus({ preventScroll: true });
    document.querySelector('.filtros [aria-current]')?.scrollIntoView({ block: 'nearest', inline: 'center' });
    // No telemóvel, as aulas do dia escolhido têm de ficar à vista.
    const list = reveal && document.querySelector('.lista'), top = list ? list.getBoundingClientRect().top : 0;
    if (list && (top < 0 || top > innerHeight * 0.6))
      scrollBy({ top: top - innerHeight * 0.4, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  } catch { location.href = url; } finally { if (turn === last) root.classList.remove('a-carregar'); }
}
document.addEventListener('click', (e) => {
  const a = e.target.closest?.('a[data-troca]');
  if (!a || e.defaultPrevented || e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
  e.preventDefault();
  swap(a.href, true, a.matches('.dia, .seguinte, .lista .btn'));
});
addEventListener('popstate', () => swap(location.href, false));
// Evita marcar duas vezes com um toque duplo.
document.addEventListener('submit', (e) => {
  if (e.target.dataset.enviado) return e.preventDefault();
  e.target.dataset.enviado = '1';
  (e.submitter || e.target.querySelector('button'))?.classList.add('ocupado');
});
addEventListener('pageshow', (e) => {
  if (e.persisted) for (const f of document.querySelectorAll('form[data-enviado]')) { delete f.dataset.enviado; for (const b of f.querySelectorAll('.ocupado')) b.classList.remove('ocupado'); }
});
document.addEventListener('focusin', (e) => { if (e.target.matches?.('input[readonly]')) e.target.select(); });
