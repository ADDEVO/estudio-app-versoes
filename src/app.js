import express from 'express';
import { fileURLToPath } from 'node:url';
import { appUrl } from './config.js';
import { checkPw, digest, hashPw, newToken, normEmail, normPhone, validEmail } from './auth.js';
import { ics } from './ics.js';
import { FORMAT, MODALITY, ROLES, THEMES, UserError, classLabel, makeLogic } from './logic.js';
import { addDays, fmtDate, fmtDay, gridOf, hour, isDay, isTime, isMonth, monday, now, today } from './time.js';
import { layout, num, studio } from './ui.js';
import * as V from './views.js';
import * as E from './views-equipa.js';
import * as K from './views-packs.js';
import * as C from './views-semana.js';
import { makeRhythm } from './ritmo.js';
import { updates, version } from './versao.js';

const DAYS30 = 30 * 864e5;
const root = (p) => fileURLToPath(new URL(p, import.meta.url));

export function makeApp(db, mailer, { sms = false } = {}) {
  const L = makeLogic(db, mailer);
  const app = express();
  const prod = process.env.NODE_ENV === 'production';
  app.disable('x-powered-by');
  app.set('trust proxy', Number(process.env.TRUST_PROXY || 0));

  app.use((req, res, next) => {
    res.set({
      'Content-Security-Policy': "default-src 'self'; frame-ancestors 'none'; form-action 'self'; base-uri 'none'",
      'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'same-origin',
    });
    next();
  });
  app.get('/saude', (req, res) => { L.one('SELECT 1 x'); res.send('ok'); });
  app.get('/manifest.webmanifest', (req, res) => {
    const name = studio(), theme = L.settings().theme;
    res.type('application/manifest+json').send(JSON.stringify({
      name, short_name: name.slice(0, 12), start_url: '/', display: 'standalone', lang: 'pt-PT',
      background_color: '#faf6f9', theme_color: '#faf6f9',
      icons: [192, 512].map((n) => ({ src: `/icon-${theme}-${n}.png`, sizes: `${n}x${n}`, type: 'image/png' })),
    }));
  });
  app.use(express.static(root('../public')));
  for (const f of ['figtree', 'gabarito']) app.use('/font', express.static(root(`../node_modules/@fontsource-variable/${f}/files`), { maxAge: '30d' }));
  app.use(express.urlencoded({ extended: false, limit: '20kb' }));

  const cookies = (req) => Object.fromEntries((req.headers.cookie || '').split(';').map((c) => c.trim().split('=')).filter((c) => c.length === 2));
  const cookieOpts = { httpOnly: true, sameSite: 'lax', secure: prod, path: '/' };

  app.use((req, res, next) => {
    res.set('Cache-Control', 'no-store');
    // Proteção CSRF: só aceitar formulários enviados pela própria app.
    if (req.method === 'POST') {
      const site = req.headers['sec-fetch-site'], origin = req.headers.origin;
      let ok = !site || site === 'same-origin';
      if (!site && origin) { try { ok = new URL(origin).host === req.headers.host; } catch { ok = false; } }
      if (!ok) return res.status(403).send('Pedido recusado.');
      req.body ||= {};
    }
    const c = cookies(req);
    req.token = c.sessao;
    req.user = c.sessao && L.one(`SELECT u.* FROM logins l JOIN users u ON u.id=l.user_id
      WHERE l.token=? AND l.expires>?`, digest(c.sessao), Date.now());
    if (c.aviso) {
      try { req.flash = JSON.parse(Buffer.from(c.aviso, 'base64url')); } catch { /* aviso inválido: ignorar */ }
      res.clearCookie('aviso', cookieOpts);
    }
    res.page = (title, body, status = 200, flash = req.flash) =>
      res.status(status).send(layout({ user: req.user, path: req.path, title, flash, body, s: L.settings() }));
    res.go = (to, text, ok = true) => {
      if (text) res.cookie('aviso', Buffer.from(JSON.stringify({ text, ok })).toString('base64url'), { ...cookieOpts, maxAge: 60000 });
      res.redirect(303, to);
    };
    next();
  });

  const signIn = (res, id) => {
    const t = newToken();
    L.run('DELETE FROM logins WHERE expires<?', Date.now());
    L.run('INSERT INTO logins VALUES (?,?,?)', digest(t), id, Date.now() + DAYS30);
    res.cookie('sessao', t, { ...cookieOpts, maxAge: DAYS30 });
  };

  // Limite de tentativas por chave, em memória.
  const hits = new Map();
  const limited = (key, max, ms = 15 * 60000) => {
    const t = Date.now();
    if (hits.size > 5000) for (const [k, h] of hits) if (h.until < t) hits.delete(k);
    let h = hits.get(key);
    if (!h || h.until < t) hits.set(key, h = { n: 0, until: t + ms });
    return ++h.n > max;
  };
  const LIMIT = 'Demasiadas tentativas. Espera 15 minutos e tenta de novo.';

  const newUser = async (b, role) => {
    const name = String(b.name || '').trim().slice(0, 80), email = normEmail(b.email), pw = String(b.password || '');
    if (!name || !validEmail(email)) throw new UserError('Indica o nome e um email válido.');
    if (pw.length < 8 || pw.length > 200) throw new UserError('A palavra-passe tem de ter pelo menos 8 caracteres.');
    const hash = await hashPw(pw);
    if (L.one('SELECT 1 x FROM users WHERE email=?', email)) throw new UserError('Já existe uma conta com este email.');
    return Number(L.run('INSERT INTO users (name,email,phone,pw,role) VALUES (?,?,?,?,?)', name, email,
      String(b.phone || '').trim().slice(0, 20), hash, role).lastInsertRowid);
  };
  const back = (e) => { if (!(e instanceof UserError)) throw e; return { ok: false, text: e.message }; };

  app.get('/', (req, res) => req.user ? res.go(req.user.role === 'aluno' ? '/inicio' : '/equipa/semana') : res.page('Entrar', V.loginPage()));
  app.post('/entrar', async (req, res) => {
    const email = normEmail(req.body.email);
    const err = (t, s) => res.page('Entrar', V.loginPage({ email }), s, { ok: false, text: t });
    if (limited(`login:${req.ip}`, 50) || limited(`login:${req.ip}:${email}`, 10)) return err(LIMIT, 429);
    const u = L.one('SELECT id,pw FROM users WHERE email=?', email);
    if (!await checkPw(String(req.body.password || '').slice(0, 200), u?.pw)) return err('Email ou palavra-passe errados.', 401);
    signIn(res, u.id);
    res.go('/');
  });
  app.get('/registar', (req, res) => res.page('Criar conta', V.registerPage()));
  app.post('/registar', async (req, res) => {
    try {
      if (limited(`reg:${req.ip}`, 20)) throw new UserError(LIMIT);
      if (!req.body.privacidade) throw new UserError('Para criares conta, confirma que leste a política de privacidade.');
      const known = L.one(`SELECT * FROM users WHERE email=? AND role='aluno' AND pw='' AND deleted=0`, normEmail(req.body.email));
      // Já inscrito pelo estúdio: só quem recebe o email pode ficar com esta conta.
      if (known) {
        if (!canInvite()) throw new UserError('O estúdio já te inscreveu com este email. Pede-lhe o link para criares a palavra-passe.');
        invite(known);
        return res.go('/', 'O estúdio já te tinha inscrito. Enviámos-te um email para criares a palavra-passe.');
      }
      const id = await newUser(req.body, 'aluno');
      L.run('UPDATE users SET privacy_at=? WHERE id=?', new Date().toISOString(), id);
      signIn(res, id);
      res.go('/horario', 'Conta criada. Escolhe a tua primeira aula.');
    } catch (e) { const f = back(e); res.page('Criar conta', V.registerPage(req.body), 400, f); }
  });
  app.post('/sair', (req, res) => {
    if (req.token) L.run('DELETE FROM logins WHERE token=?', digest(req.token));
    res.clearCookie('sessao', cookieOpts);
    res.go('/');
  });
  const mailReady = mailer.ready !== false;
  // Cria um link de uso único para definir a palavra-passe.
  const resetToken = (id, ms) => {
    const t = newToken();
    L.run('DELETE FROM resets WHERE user_id=? OR expires<?', id, Date.now());
    L.run('INSERT INTO resets VALUES (?,?,?)', digest(t), id, Date.now() + ms);
    return `/nova-palavra-passe?token=${t}`;
  };
  // Sem endereço na internet, o link do convite só abriria neste computador.
  const canInvite = () => mailReady && !/^https?:\/\/(localhost|127\.)/.test(appUrl());
  const invite = (u, c, status) => {
    const link = appUrl() + resetToken(u.id, 7 * 864e5);
    L.run('UPDATE users SET invited_at=? WHERE id=?', now(), u.id);
    mailer(u, 'Cria a tua conta', `${c ? `${status === 'espera' ? 'Ficaste na lista de espera desta aula' : 'Ficaste com lugar nesta aula'}:\n\n${classLabel(c)}\n${fmtDay(c.starts)}, às ${hour(c.starts)}\n\nCria` : 'O estúdio já te inscreveu. Cria'} a tua conta para veres e gerires as tuas aulas. O link é válido durante 7 dias:\n\n${link}`);
  };
  app.get('/privacidade', (req, res) => res.page('Política de privacidade', V.privacyPage({ s: L.settings() })));
  app.get('/recuperar', (req, res) => res.page('Recuperar acesso', V.forgotPage(L.settings(), mailReady)));
  app.post('/recuperar', (req, res) => {
    if (limited(`rec:${req.ip}`, 10)) return res.go('/recuperar', LIMIT, false);
    const u = L.one('SELECT * FROM users WHERE deleted=0 AND email=?', normEmail(req.body.email));
    if (u && !u.pw && u.role === 'aluno') invite(u);
    else if (u) {
      mailer(u, 'Definir nova palavra-passe', `Abre este link para definires uma nova palavra-passe. É válido durante 1 hora.\n\n${appUrl()}${resetToken(u.id, 36e5)}\n\nSe não pediste isto, ignora este email.`);
    }
    res.go('/', 'Se existir uma conta com esse email, vais receber um link.');
  });
  // Conta criada pelo estúdio que ainda não tem palavra-passe.
  const invited = (token) => L.one(`SELECT u.* FROM resets r JOIN users u ON u.id=r.user_id WHERE r.token=? AND r.expires>? AND u.pw='' AND u.deleted=0`, digest(String(token || '')), Date.now());
  app.get('/nova-palavra-passe', (req, res) => res.page('Nova palavra-passe', V.resetPage(req.query.token, invited(req.query.token))));
  app.post('/nova-palavra-passe', async (req, res) => {
    const pw = String(req.body.password || ''), token = String(req.body.token || '');
    const first = invited(token);
    const again = (text) => res.page('Nova palavra-passe', V.resetPage(token, first), 400, { ok: false, text });
    if (pw.length < 8 || pw.length > 200) return again('A palavra-passe tem de ter pelo menos 8 caracteres.');
    if (first && !req.body.privacidade) return again('Para criares conta, confirma que leste a política de privacidade.');
    const hash = await hashPw(pw);
    const r = L.one('DELETE FROM resets WHERE token=? AND expires>? RETURNING user_id', digest(token), Date.now());
    if (!r) return res.go('/recuperar', 'O link já não é válido. Pede um novo.', false);
    L.run('UPDATE users SET pw=? WHERE id=?', hash, r.user_id);
    L.run('DELETE FROM logins WHERE user_id=?', r.user_id);
    if (first) {
      L.run('UPDATE users SET privacy_at=? WHERE id=?', new Date().toISOString(), r.user_id);
      signIn(res, r.user_id);
      return res.go('/inicio', 'Conta criada. Aqui tens as tuas aulas.');
    }
    res.go('/', 'Palavra-passe alterada. Já podes entrar.');
  });

  const need = (...roles) => (req, res, next) =>
    !req.user ? res.go('/', 'Entra na tua conta para continuar.', false)
      : roles.includes(req.user.role) ? next()
      : res.page('Sem acesso', V.messagePage('Sem acesso', 'A tua conta não tem acesso a esta página.'), 403);
  const student = need('aluno'), staff = need('professor', 'admin'), admin = need('admin');
  const attempt = (res, to, fn) => {
    // `fn` devolve o texto do aviso ou, para ir a outra página, { to, text }.
    try { const r = fn(); res.go(r?.to || to, r?.text ?? r); } catch (e) { res.go(to, back(e).text, false); }
  };

  const TAKEN = `(SELECT count(*) FROM bookings b WHERE b.class_id=c.id AND b.status IN ('pendente','confirmada')) taken`;
  const MINE = `(SELECT status FROM bookings b WHERE b.class_id=c.id AND b.user_id=? AND b.status IN ('pendente','confirmada','espera')) mine`;
  const count = (id, cond, from = '') => L.one(`SELECT count(*) n FROM bookings b JOIN classes c ON c.id=b.class_id WHERE b.user_id=? AND b.status='confirmada' AND ${cond} AND c.starts>=?`, id, from).n;
  const DONE = `b.attendance='realizada'`;
  const stats = (id) => ({ month: count(id, DONE, today().slice(0, 7)), total: count(id, DONE), missed: count(id, `b.attendance='faltou'`) });
  const hasRoom = (c) => !c.mine && c.taken < c.capacity;

  const R = makeRhythm(L);

  app.get('/inicio', student, (req, res) => {
    const id = req.user.id, t = now();
    const next = L.one(`SELECT c.*, b.id, b.class_id, b.status, u.name instructor FROM bookings b JOIN classes c ON c.id=b.class_id JOIN users u ON u.id=c.instructor_id
      WHERE b.user_id=? AND b.status IN ('confirmada','pendente') AND c.ends>? ORDER BY c.starts LIMIT 1`, id, t);
    const open = L.all(`SELECT * FROM (SELECT c.*, u.name instructor, ${TAKEN}, ${MINE} FROM classes c JOIN users u ON u.id=c.instructor_id
      WHERE c.cancelled=0 AND c.starts>?) WHERE mine IS NULL AND taken<capacity ORDER BY starts LIMIT 4`, id, t);
    const passes = L.passes('p.user_id=?', id);
    // Os serviços que têm aulas marcadas daqui para a frente.
    const kinds = L.all(`SELECT modality, group_concat(DISTINCT format) formats FROM classes WHERE cancelled=0 AND starts>? GROUP BY modality ORDER BY modality`, t)
      .map((k) => [k.modality, k.formats.includes(',') ? 'Em grupo ou individual' : k.formats === 'grupo' ? 'Em grupo' : 'Individual']);
    res.page('Início', V.homePage({ user: req.user, next, open, rhythm: R.rhythm(req.user), offer: R.offer(req.user, passes), s: L.settings(), kinds, passes: passes.filter((p) => ['ativo', 'gasto'].includes(p.state)) }));
  });

  app.post('/objetivo', student, (req, res) => attempt(res, '/horario', () => { R.setGoal(req.user.id, req.body.objetivo); return 'Objetivo guardado.'; }));

  // Calendário do cliente: as aulas abertas que ainda não começaram e os treinos que já fez.
  app.get('/horario', student, (req, res) => {
    const id = req.user.id, t = now();
    const modality = Object.hasOwn(MODALITY, req.query.modalidade ?? '') ? req.query.modalidade : '';
    const format = Object.hasOwn(FORMAT, req.query.tipo ?? '') ? req.query.tipo : '';
    const open = (from, to) => L.all(`SELECT c.*, u.name instructor, ${TAKEN}, ${MINE} FROM classes c JOIN users u ON u.id=c.instructor_id
      WHERE c.cancelled=0 AND c.starts>? AND c.starts>=? AND c.starts<? AND (?='' OR c.modality=?) AND (?='' OR c.format=?) ORDER BY c.starts`,
      id, t, from, to, modality, modality, format, format);
    const asked = isDay(req.query.dia) ? req.query.dia : '';
    // Sem dia pedido, abre logo no primeiro com vagas.
    const upcoming = (from) => L.one(`SELECT starts FROM (SELECT c.*, ${TAKEN}, ${MINE} FROM classes c WHERE c.cancelled=0 AND c.starts>? AND c.starts>=?
      AND (?='' OR c.modality=?) AND (?='' OR c.format=?)) WHERE mine IS NULL AND taken<capacity ORDER BY starts LIMIT 1`,
      id, t, from, modality, modality, format, format)?.starts;
    let month = asked ? asked.slice(0, 7) : isMonth(req.query.mes) ? req.query.mes : '';
    if (!month) month = (upcoming('') || t).slice(0, 7);
    const items = open(...gridOf(month));
    const days = {};
    for (const c of items) {
      const d = days[c.starts.slice(0, 10)] ||= { open: 0, mine: false, total: 0 };
      d.total++;
      if (hasRoom(c)) d.open++;
      if (c.mine === 'confirmada' || c.mine === 'pendente') d.mine = true;
    }
    const inMonth = Object.keys(days).filter((d) => d.startsWith(month));
    const trained = L.all(`SELECT c.*, u.name instructor, 1 done FROM bookings b JOIN classes c ON c.id=b.class_id JOIN users u ON u.id=c.instructor_id
      WHERE b.user_id=? AND b.status='confirmada' AND c.cancelled=0 AND ${DONE} AND c.starts>=? AND c.starts<? ORDER BY c.starts`, id, ...gridOf(month));
    const day = asked || inMonth.find((d) => days[d].open) || inMonth[0] || trained.findLast((c) => c.starts.startsWith(month))?.starts.slice(0, 10) || '';
    for (const c of trained) (days[c.starts.slice(0, 10)] ||= { open: 0, mine: false, total: 0 }).done = true;
    // Só se marca com um toque quando não há nada a decidir: dentro do prazo, sem outra aula a essa hora e com a aula incluída no plano.
    const s = L.settings(), passes = L.passes('p.user_id=?', id);
    const quick = (c) => ({ ...c, quick: hasRoom(c) && req.user.active && L.deadline(c) > t && !L.clash(id, c) && (!s.packs || !!L.check(id, c).pass) });
    const habit = !asked && !modality && !format && R.usual(id);
    const old = L.one(`SELECT min(c.starts) x FROM bookings b JOIN classes c ON c.id=b.class_id WHERE b.user_id=? AND ${DONE}`, id).x;
    // Próximo dia com vagas depois do que está a ser visto.
    const next = upcoming(addDays(day || `${month}-01`, day ? 1 : 0)) || (items.some((c) => c.starts.startsWith(day || '-')) ? undefined : upcoming(''));
    res.page('Calendário', V.schedulePage({ month, day, days, modality, format, next, list: [...trained, ...items].filter((c) => c.starts.startsWith(day || '-')).map((c) => c.done ? c : quick(c)),
      first: [old, t].filter(Boolean).sort()[0].slice(0, 7), fresh: Number(req.query.nova) || 0, rhythm: R.rhythm(req.user), offer: R.offer(req.user, passes),
      usual: habit && quick(L.one(`SELECT c.*, u.name instructor, ${TAKEN} FROM classes c JOIN users u ON u.id=c.instructor_id WHERE c.id=?`, habit)),
      rule: s.cancelHours ? `Podes cancelar sem problema até ${s.cancelHours} ${s.cancelHours === 1 ? 'hora' : 'horas'} antes.` : 'Podes cancelar até a aula começar.',
      needPass: s.requirePass && !passes.some((p) => ['ativo', 'futuro'].includes(p.state)),
      kinds: L.all('SELECT DISTINCT modality, format FROM classes WHERE cancelled=0 AND starts>? ORDER BY modality, format', t) }));
  });

  const seen = (req) => L.one(`SELECT c.*, u.name instructor, u.bio, ${TAKEN}, ${MINE},
    (SELECT id FROM bookings b WHERE b.class_id=c.id AND b.user_id=? AND b.status IN ('pendente','confirmada','espera')) booking,
    (SELECT p.name FROM bookings b JOIN passes p ON p.id=b.pass_id WHERE b.class_id=c.id AND b.user_id=? AND b.status IN ('pendente','confirmada')) used_pass
    FROM classes c JOIN users u ON u.id=c.instructor_id WHERE c.id=?`, req.user.id, req.user.id, req.user.id, Number(req.params.id));
  const gone = (res) => res.page('Aula não encontrada', V.messagePage('Aula não encontrada', 'Esta aula já não existe.'), 404);
  app.get('/aulas/:id', need('aluno', 'professor', 'admin'), (req, res) => {
    if (req.user.role !== 'aluno') return res.go(`/equipa/aulas/${Number(req.params.id)}`);
    const c = seen(req);
    if (!c) return gone(res);
    const deadline = L.deadline(c);
    res.page('Aula', V.classDetailPage({ c, s: L.settings(), deadline, usedPass: c.used_pass, pass: L.check(req.user.id, c), canCancel: c.mine === 'pendente' || deadline > now(),
      clash: !c.mine && L.clash(req.user.id, c),
      position: c.mine === 'espera' && L.one(`SELECT count(*) n FROM bookings WHERE class_id=? AND status='espera' AND id<=?`, c.id, c.booking).n }));
  });
  app.get('/aulas/:id/aula.ics', student, (req, res) => {
    const c = seen(req);
    if (!c?.booking) return gone(res);
    res.set('Content-Disposition', 'attachment; filename="aula.ics"').type('text/calendar; charset=utf-8')
      .send(ics(c, { studio: studio(), address: L.settings().address, url: `${appUrl()}/aulas/${c.id}` }));
  });
  app.post('/aulas/:id/marcar', student, (req, res) => {
    const id = Number(req.params.id);
    attempt(res, `/aulas/${id}`, () => {
      const status = L.book(id, req.user.id), text = { confirmada: 'Está marcado! Até já.', pendente: 'Pedido enviado. O estúdio vai confirmar.', espera: 'Entraste na lista de espera.' }[status];
      return req.body.volta ? { to: `/horario?dia=${L.one('SELECT starts FROM classes WHERE id=?', id).starts.slice(0, 10)}&nova=${id}`, text } : text;
    });
  });

  app.get('/minhas', student, (req, res) => {
    const tab = req.query.ver === 'historico' ? 'historico' : '';
    const list = L.all(`SELECT c.*, b.*, u.name instructor FROM bookings b JOIN classes c ON c.id=b.class_id JOIN users u ON u.id=c.instructor_id
      WHERE b.user_id=? AND ${tab ? `b.status='confirmada' AND c.starts<=?` : `b.status IN ('pendente','confirmada','espera') AND c.starts>?`}
      ORDER BY c.starts ${tab ? 'DESC' : 'ASC'} LIMIT 200`, req.user.id, now());
    res.page('As minhas aulas', V.minePage({ tab, list, ...stats(req.user.id), ...L.settings() }));
  });
  app.post('/marcacoes/:id/cancelar', student, (req, res) => attempt(res, '/minhas', () => { L.cancelOwn(Number(req.params.id), req.user.id); return 'Marcação cancelada.'; }));
  app.post('/marcacoes/:id/realizei', student, (req, res) => attempt(res, '/minhas?ver=historico', () => {
    L.markOwn(Number(req.params.id), req.user.id, req.body.feito === '1');
    return req.body.feito === '1' ? 'Treino marcado como realizado.' : 'Registo desfeito.';
  }));

  // ---------- Packs do aluno ----------
  const PLANS = 'SELECT * FROM plans WHERE active=1 ORDER BY kind DESC, price';
  app.get('/packs', student, (req, res) => res.page('Packs', K.packsPage({ list: L.passes('p.user_id=?', req.user.id), plans: L.all(PLANS), s: L.settings() })));
  app.post('/packs/pedir', student, (req, res) => attempt(res, '/packs', () => { L.ask(req.user.id, req.body.plan_id); return 'Pedido enviado. Fica ativo quando o estúdio confirmar.'; }));
  app.post('/packs/:id/desistir', student, (req, res) => attempt(res, '/packs', () => { L.refuse(Number(req.params.id), req.user.id); return 'Pedido cancelado.'; }));

  // ---------- Perfil ----------
  const anyone = need('aluno', 'professor', 'admin');
  app.get('/perfil', anyone, (req, res) => res.page('Perfil', V.profilePage({ user: req.user, plan: planOf(req.user), s: L.settings(), mailReady, ...stats(req.user.id) })));
  const profile = (path, fn) => app.post(path, anyone, async (req, res) => {
    try { res.go('/perfil', await fn(req, res)); } catch (e) { res.go('/perfil', back(e).text, false); }
  });
  const mustKnow = async (req) => {
    if (limited(`pw:${req.user.id}`, 10)) throw new UserError(LIMIT);
    if (!await checkPw(String(req.body.atual || '').slice(0, 200), req.user.pw)) throw new UserError('A palavra-passe atual está errada.');
  };
  profile('/perfil/dados', (req) => {
    const name = String(req.body.name || '').trim().slice(0, 80);
    if (!name) throw new UserError('Indica o teu nome.');
    const isStudent = req.user.role === 'aluno';
    L.run('UPDATE users SET name=?, phone=?, bio=?, reminders=? WHERE id=?', name, String(req.body.phone || '').trim().slice(0, 20),
      isStudent ? '' : String(req.body.bio || '').trim().slice(0, 300), !isStudent || req.body.reminders ? 1 : 0, req.user.id);
    return 'Dados guardados.';
  });
  profile('/perfil/email', async (req) => {
    const email = normEmail(req.body.email);
    if (!validEmail(email)) throw new UserError('Indica um email válido.');
    await mustKnow(req);
    if (L.one('SELECT 1 x FROM users WHERE email=? AND id<>?', email, req.user.id)) throw new UserError('Já existe uma conta com este email.');
    L.run('UPDATE users SET email=? WHERE id=?', email, req.user.id);
    L.run('DELETE FROM resets WHERE user_id=?', req.user.id);
    return 'Email alterado.';
  });
  profile('/perfil/palavra-passe', async (req) => {
    const pw = String(req.body.password || '');
    if (pw.length < 8 || pw.length > 200) throw new UserError('A palavra-passe tem de ter pelo menos 8 caracteres.');
    await mustKnow(req);
    L.run('UPDATE users SET pw=? WHERE id=?', await hashPw(pw), req.user.id);
    L.run('DELETE FROM resets WHERE user_id=?', req.user.id);
    L.run('DELETE FROM logins WHERE user_id=? AND token<>?', req.user.id, digest(req.token));
    return 'Palavra-passe alterada.';
  });
  app.post('/perfil/apagar', student, async (req, res) => {
    try {
      await mustKnow(req);
      L.deleteAccount(req.user.id);
      res.clearCookie('sessao', cookieOpts);
      res.go('/', 'A tua conta foi apagada.');
    } catch (e) { res.go('/perfil', back(e).text, false); }
  });
  app.get('/perfil/dados.json', anyone, (req, res) => {
    const u = req.user;
    res.set('Content-Disposition', 'attachment; filename="os-meus-dados.json"').type('json').send(JSON.stringify({
      numero: u.id, nome: u.name, email: u.email, telemovel: u.phone, apresentacao: u.bio || undefined, conta_criada: u.created_at, politica_de_privacidade_lida: u.privacy_at, lembretes: !!u.reminders, objetivo_semanal: u.goal || undefined,
      marcacoes: L.all(`SELECT c.starts inicio, c.ends fim, c.modality modalidade, c.format tipo, c.title nome, b.status estado, b.attendance presenca, b.created_at marcada_em
        FROM bookings b JOIN classes c ON c.id=b.class_id WHERE b.user_id=? ORDER BY c.starts`, u.id),
      packs: L.passes('p.user_id=?', u.id).map((p) => ({ nome: p.name, estado: p.state, inicio: p.starts, fim: p.ends, aulas: p.credits, aulas_usadas: p.used, preco_euros: p.price / 100, pago_em: p.paid_on, forma_de_pagamento: p.method })),
    }, null, 2));
  });

  // ---------- Equipa ----------
  app.get('/equipa', staff, (req, res) => {
    const all = req.user.role === 'admin' ? 1 : 0, id = req.user.id, t = now();
    const day = isDay(req.query.dia) ? req.query.dia : isMonth(req.query.mes) ? (t.startsWith(req.query.mes) ? today() : `${req.query.mes}-01`) : today();
    const month = day.slice(0, 7);
    const items = L.all(`SELECT c.*, u.name instructor, ${TAKEN},
      (SELECT count(*) FROM bookings b WHERE b.class_id=c.id AND b.status='pendente' AND c.starts>?) pending,
      (SELECT count(*) FROM bookings b WHERE b.class_id=c.id AND b.status='confirmada' AND b.attendance IS NULL AND c.ends<=?) unmarked
      FROM classes c JOIN users u ON u.id=c.instructor_id WHERE c.starts>=? AND c.starts<? AND (?=1 OR c.instructor_id=?) ORDER BY c.starts`,
      t, t, ...gridOf(month), all, id);
    const days = {};
    for (const c of items) if (!c.cancelled) {
      const d = days[c.starts.slice(0, 10)] ||= { open: 0, total: 0 };
      d.total++;
      if (c.taken < c.capacity) d.open++;
    }
    const names = {};
    for (const b of L.all(`SELECT b.class_id, u.name, u.pw<>'' account FROM bookings b JOIN classes c ON c.id=b.class_id JOIN users u ON u.id=b.user_id
      WHERE b.status IN ('confirmada','pendente') AND c.starts>=? AND c.starts<? AND (?=1 OR c.instructor_id=?) ORDER BY b.id`, day, addDays(day, 1), all, id)) (names[b.class_id] ||= []).push(b);
    const pending = L.all(`SELECT c.*, b.id, s.name student FROM bookings b JOIN classes c ON c.id=b.class_id JOIN users s ON s.id=b.user_id
      WHERE b.status='pendente' AND c.starts>? AND (?=1 OR c.instructor_id=?) ORDER BY c.starts`, t, all, id);
    const unmarked = L.all(`SELECT c.*, count(*) n FROM bookings b JOIN classes c ON c.id=b.class_id WHERE b.status='confirmada' AND b.attendance IS NULL
      AND c.cancelled=0 AND c.ends<=? AND (?=1 OR c.instructor_id=?) GROUP BY c.id ORDER BY c.starts DESC`, t, all, id);
    const m = monday(today());
    const week = L.one(`SELECT count(*) n, coalesce(sum(capacity),0) cap, coalesce(sum(taken),0) taken FROM (SELECT c.capacity, ${TAKEN} FROM classes c
      WHERE c.cancelled=0 AND c.starts>=? AND c.starts<? AND (?=1 OR c.instructor_id=?))`, m, addDays(m, 7), all, id);
    res.page('Agenda', E.agendaPage({ month, day, days, names, list: items.filter((c) => c.starts.startsWith(day)), pending, unmarked, week,
      packRequests: all ? L.one(`SELECT count(*) n FROM passes WHERE status='pedido'`).n : 0 }));
  });
  // Calendário da semana: a administração vê todos os instrutores, cada instrutor vê só as suas aulas.
  app.get('/equipa/semana', staff, (req, res) => {
    const day = isDay(req.query.dia) ? req.query.dia : today(), from = monday(day), to = addDays(from, 7);
    const who = req.user.role === 'admin' ? Number(req.query.instrutor) || 0 : req.user.id;
    const list = L.all(`SELECT c.*, u.name instructor, ${TAKEN}, EXISTS (SELECT 1 FROM weekly w WHERE w.id=c.series AND w.ended=0) fixed
      FROM classes c JOIN users u ON u.id=c.instructor_id WHERE c.cancelled=0 AND c.starts>=? AND c.starts<? AND (?=0 OR c.instructor_id=?) ORDER BY c.starts, c.id`, from, to, who, who);
    const names = {};
    for (const b of L.all(`SELECT b.class_id, u.name, u.pw<>'' account FROM bookings b JOIN classes c ON c.id=b.class_id JOIN users u ON u.id=b.user_id
      WHERE b.status IN ('confirmada','pendente') AND c.starts>=? AND c.starts<? ORDER BY b.id`, from, to)) (names[b.class_id] ||= []).push(b);
    res.page('Calendário', C.weekPage({ day, from, list, names, who, admin: req.user.role === 'admin', teachers: teachers() }));
  });
  app.post('/equipa/aulas/:id/mover', staff, (req, res) => {
    const id = Number(req.params.id), week = req.body.volta === 'semana' && isDay(req.body.vista), who = Number(req.body.instrutor) || 0;
    const to = (day) => week ? `/equipa/semana?dia=${day}${who ? `&instrutor=${who}` : ''}` : `/equipa/aulas/${id}`;
    try {
      const n = L.moveClass(id, req.user, req.body);
      res.go(to(req.body.day), n > 1 ? `Aula mudada, com as ${n - 1} semanas seguintes.` : n ? 'Aula mudada.' : 'A aula já estava a essa hora.');
    } catch (e) { const f = back(e); res.go(to(req.body.vista), f.text, false); }
  });
  const teachers = () => L.all(`SELECT id,name FROM users WHERE role IN ('professor','admin') ORDER BY role='admin', name`);
  const newPage = (req, res, v, flash) => res.page('Criar aulas', E.newClassPage({ user: req.user, v,
    teachers: teachers() }), flash ? 400 : 200, flash);
  app.get('/equipa/nova', staff, (req, res) => newPage(req, res, { day: isDay(req.query.dia) ? req.query.dia : '', time: isTime(req.query.hora) ? req.query.hora : '', instructor_id: String(req.query.instrutor || ''), sempre: '1' }));
  app.post('/equipa/nova', staff, (req, res) => {
    try {
      const n = L.createClasses(req.body, req.user);
      // Com uma só aula (ou uma só aula fixa), segue logo para associar as pessoas.
      const last = L.one('SELECT * FROM classes ORDER BY id DESC LIMIT 1'), first = last.series ? L.one('SELECT id FROM classes WHERE series=? ORDER BY starts LIMIT 1', last.series) : last;
      if (n === 1) return res.go(`/equipa/aulas/${first.id}`, req.body.sempre ? 'Aula criada para todas as semanas. Já podes associar as pessoas.' : 'Aula criada. Já podes associar as pessoas.');
      res.go(`/equipa/semana?dia=${req.body.day}`, req.body.sempre ? `${n} aulas criadas para todas as semanas.` : `${n} aulas criadas.`);
    } catch (e) { newPage(req, res, req.body, back(e)); }
  });
  // Procura por nome, email, telemóvel ou número, sem distinguir maiúsculas nem acentos.
  const people = (text) => {
    const plain = (x) => x.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim();
    const q = plain(String(text || '').slice(0, 120)), id = Number(q.match(/^(?:.*\()?n\.?º? ?(\d+)\)?$|^(\d{1,5})$/)?.slice(1).find(Boolean)), tel = normPhone(q);
    return L.all(`SELECT * FROM users WHERE role='aluno' AND deleted=0`)
      .filter((u) => u.id === id || (tel && normPhone(u.phone) === tel) || [u.name, u.email, u.phone].some((x) => plain(x).includes(q)))
      .sort((a, b) => (b.id === id) - (a.id === id) || a.name.localeCompare(b.name, 'pt'));
  };
  // Só cria se o email ainda não existir: caso contrário devolve a pessoa que já lá está.
  const newClient = (b) => {
    const name = String(b.name || '').trim().slice(0, 80), email = normEmail(b.email), phone = String(b.phone || '').trim().slice(0, 20), tel = normPhone(phone);
    if (!name || !validEmail(email)) throw new UserError('Indica o nome e um email válido.');
    if (phone && !tel) throw new UserError('O telemóvel não é válido. Se não for de Portugal, começa por + e o indicativo.');
    const known = L.one('SELECT * FROM users WHERE email=?', email);
    if (known && known.role !== 'aluno') throw new UserError('Este email é de alguém da equipa.');
    if (known) return { u: known, known: true };
    const same = tel && !b.mesmo && L.all(`SELECT id,name,phone FROM users WHERE role='aluno' AND deleted=0`).find((u) => normPhone(u.phone) === tel);
    if (same) throw Object.assign(new UserError(`${same.name} (${num(same.id)}) já tem este telemóvel. Se for a mesma pessoa, procura-a pelo nome.`), { same });
    const id = Number(L.run(`INSERT INTO users (name,email,phone,pw,role) VALUES (?,?,?,'','aluno')`, name, email, phone).lastInsertRowid);
    return { u: L.one('SELECT * FROM users WHERE id=?', id), known: false };
  };
  const INVITE = (sent) => sent ? 'Enviámos um email para criar a conta.' : 'O convite por email não saiu: falta configurar o email ou o endereço na internet.';
  // Só nesta aula ou, com `todas`, com lugar fixo em todas as semanas.
  const put = (id, userId, weekly, quiet) => {
    if (!weekly) return L.book(id, userId, { byStaff: true, quiet });
    L.bookWeekly(id, userId, { quiet });
    return L.one(`SELECT status FROM bookings WHERE class_id=? AND user_id=? ORDER BY id DESC`, id, userId).status;
  };
  const classView = (req, res, v, flash) => {
    const c = L.one(`SELECT c.*, u.name instructor, ${TAKEN} FROM classes c JOIN users u ON u.id=c.instructor_id WHERE c.id=?`, Number(req.params.id));
    if (!c || !L.canManage(req.user, c)) return res.page('Aula não encontrada', V.messagePage('Aula não encontrada', 'Esta aula não existe ou é de outro instrutor.'), 404);
    const booked = L.all(`SELECT b.*, u.name, u.email, u.phone, u.pw<>'' account, EXISTS (SELECT 1 FROM weekly_people w WHERE w.weekly_id=? AND w.user_id=u.id) fixed, (SELECT name FROM passes p WHERE p.id=b.pass_id) pass FROM bookings b JOIN users u ON u.id=b.user_id WHERE b.class_id=?
      AND b.status IN ('confirmada','pendente','espera') ORDER BY b.status='espera', b.id`, c.series, c.id);
    const inside = new Set(booked.map((p) => p.user_id)), everyone = people('').filter((s) => s.active && !inside.has(s.id));
    const q = String(req.query.q || '').trim().slice(0, 120);
    res.page('Aula', E.classPage({ c, weekly: L.weeklyOf(c), teachers: teachers(), people: booked, everyone, q, v, admin: req.user.role === 'admin', found: q ? people(q).slice(0, 20).map((u) => ({ ...u, inside: inside.has(u.id) })) : [], s: L.settings() }), flash ? 400 : 200, flash);
  };
  app.get('/equipa/aulas/:id', staff, (req, res) => classView(req, res));
  app.post('/equipa/aulas/:id/novo', admin, (req, res) => {
    const id = Number(req.params.id), to = `/equipa/aulas/${id}`;
    try {
      const c = L.one('SELECT * FROM classes WHERE id=?', id);
      if (!c || c.cancelled || c.starts <= now()) throw new UserError('Já não dá para associar pessoas a esta aula.');
      const { u, known } = newClient(req.body), send = !u.pw && canInvite();
      let status;
      try { status = put(id, u.id, req.body.todas, send); }
      catch (e) { return res.go(to, `${known ? `${u.name} já existia (${num(u.id)})` : `${u.name} foi criado(a) com o ${num(u.id)}`}, mas não ficou na aula. ${back(e).text}`, false); }
      if (send) invite(u, c, status);
      res.go(to, `${known ? `Já existia com este email: ${u.name}` : u.name} (${num(u.id)}) ${status === 'espera' ? 'ficou na lista de espera' : 'ficou na aula'}${req.body.todas ? ' todas as semanas' : ''}.${u.pw ? '' : ` ${INVITE(send)}`}`);
    } catch (e) { classView(req, res, { ...req.body, same: e.same }, back(e)); }
  });
  app.post('/equipa/aulas/:id/inscrever', staff, (req, res) => attempt(res, `/equipa/aulas/${Number(req.params.id)}`, () => {
    const c = L.one('SELECT * FROM classes WHERE id=?', Number(req.params.id));
    if (!c || !L.canManage(req.user, c)) throw new UserError('Só podes gerir as tuas próprias aulas.');
    const s = L.one(`SELECT id FROM users WHERE id=? AND role='aluno' AND deleted=0`, Number(req.body.user_id) || 0);
    if (!s) throw new UserError('Escolhe um cliente.');
    if (!req.body.todas) return put(c.id, s.id) === 'espera' ? 'Aula cheia: ficou na lista de espera.' : 'Ficou na aula.';
    const r = L.bookWeekly(c.id, s.id);
    return `Ficou com lugar fixo todas as semanas.${r.waiting ? ` Em ${r.waiting} semanas a aula está cheia e ficou na lista de espera.` : ''}${r.skipped.length ? ` Não ficou em ${r.skipped.map((d) => fmtDate(d)).join(', ')}, porque já tem outra aula a essa hora.` : ''}`;
  }));
  app.post('/equipa/aulas/:id/editar', staff, (req, res) => attempt(res, `/equipa/aulas/${Number(req.params.id)}`, () => { L.editClass(Number(req.params.id), req.user, req.body); return 'Aula alterada.'; }));
  app.post('/equipa/aulas/:id/todos', staff, (req, res) => attempt(res, `/equipa/aulas/${Number(req.params.id)}`, () => {
    const n = L.markAll(Number(req.params.id), req.user);
    return n === 1 ? '1 presença registada.' : `${n} presenças registadas.`;
  }));
  app.post('/equipa/aulas/:id/cancelar', staff, (req, res) => attempt(res, '/equipa', () => {
    const n = L.cancelClass(Number(req.params.id), req.user, req.body.seguintes === '1');
    return n === 1 ? 'Aula cancelada.' : `${n} aulas canceladas.`;
  }));
  app.post('/equipa/marcacoes/:id/:action', staff, (req, res) => {
    const b = L.one('SELECT class_id FROM bookings WHERE id=?', Number(req.params.id));
    attempt(res, b ? `/equipa/aulas/${b.class_id}` : '/equipa', () => { L.staffAction(Number(req.params.id), req.user, req.params.action); return 'Guardado.'; });
  });
  // O plano mensal de um cliente, com o mês em curso.
  const planOf = (u) => {
    if (!u.plan_id) return null;
    const p = L.one('SELECT * FROM plans WHERE id=?', u.plan_id), months = L.passes(`p.user_id=? AND p.month IS NOT NULL AND p.status='ativo'`, u.id).sort((a, b) => a.starts.localeCompare(b.starts));
    return { ...p, price: u.plan_price, base: p.price, from: u.plan_from, current: months.find((m) => m.starts <= today() && m.ends >= today()), owed: months.filter((m) => !m.paid_on && m.price > 0) };
  };
  const studentsView = (req, res, v, flash) => {
    const q = String(req.query.q || '').trim().slice(0, 80), tab = ['inativos', 'semconta'].includes(req.query.ver) ? req.query.ver : '';
    const list = people(q), by = { '': (u) => u.active, inativos: (u) => !u.active, semconta: (u) => !u.pw };
    const n = Object.fromEntries(Object.entries(by).map(([k, f]) => [k, list.filter(f).length]));
    res.page('Clientes', E.studentsPage({ q, v, tab, n, admin: req.user.role === 'admin',
      students: list.filter(by[tab]).map((u) => ({ ...u, ...stats(u.id), plan: planOf(u) })) }), flash ? 400 : 200, flash);
  };
  app.get('/equipa/alunos', staff, (req, res) => studentsView(req, res));
  app.post('/equipa/alunos', admin, (req, res) => {
    try {
      const { u, known } = newClient(req.body), send = !known && canInvite();
      if (send) invite(u);
      res.go(`/equipa/alunos/${u.id}`, known ? 'Esta pessoa já existia com este email.' : `Cliente criado com o ${num(u.id)}. ${INVITE(send)}`);
    } catch (e) { studentsView(req, res, { ...req.body, same: e.same }, back(e)); }
  });
  const studentView = (req, res, link) => {
    const x = L.one(`SELECT * FROM users WHERE id=? AND role='aluno' AND deleted=0`, Number(req.params.id));
    if (!x) return res.page('Cliente não encontrado', V.messagePage('Cliente não encontrado', 'Esta conta não existe ou foi apagada.'), 404);
    const st = stats(x.id);
    res.page(x.name, E.studentPage({ x, s: L.settings(), plans: L.all(PLANS), passes: L.passes('p.user_id=?', x.id), link: link?.(x), canInvite: canInvite(), plan: planOf(x), admin: req.user.role === 'admin', done: st.total, month: st.month, missed: st.missed,
      list: L.all(`SELECT c.*, b.*, u.name instructor FROM bookings b JOIN classes c ON c.id=b.class_id JOIN users u ON u.id=c.instructor_id
        WHERE b.user_id=? AND b.status<>'recusada' ORDER BY c.starts DESC LIMIT 400`, x.id) }));
  };
  const origin = (req) => process.env.APP_URL || process.env.RAILWAY_PUBLIC_DOMAIN ? appUrl() : `${req.protocol}://${req.headers.host}`;
  app.get('/equipa/alunos/:id', staff, (req, res) => studentView(req, res));
  app.post('/equipa/alunos/:id/link', admin, (req, res) => studentView(req, res, (x) => origin(req) + resetToken(x.id, x.pw ? 864e5 : 7 * 864e5)));
  // Só enquanto a pessoa não criou conta: depois, os dados são dela.
  const waiting = (id) => {
    const x = L.one(`SELECT * FROM users WHERE id=? AND role='aluno' AND deleted=0`, Number(id));
    if (!x || x.pw) throw new UserError('Esta pessoa já criou conta e trata dos próprios dados.');
    return x;
  };
  const onClient = (path, fn) => app.post(`/equipa/alunos/:id/${path}`, admin, (req, res) => attempt(res, `/equipa/alunos/${Number(req.params.id)}`, () => fn(Number(req.params.id), req.body)));
  onClient('estado', (id, b) => {
    const n = L.setActive(id, b.ativo === '1');
    return b.ativo === '1' ? 'Cliente ativo.' : `Cliente não ativo.${n ? ` Saiu de ${n === 1 ? '1 aula marcada' : `${n} aulas marcadas`}.` : ''}`;
  });
  onClient('plano', (id, b) => `Plano guardado. Começa em ${fmtDate(L.setPlan(id, b))} e renova-se todos os meses.`);
  onClient('preco', (id, b) => { L.setPrice(id, b.price); return 'Preço guardado.'; });
  onClient('fim-do-plano', (id) => { L.endPlan(id); return 'O plano termina no fim deste mês e não se renova.'; });
  app.post('/equipa/alunos/:id/convite', admin, (req, res) => attempt(res, `/equipa/alunos/${Number(req.params.id)}`, () => {
    const x = waiting(req.params.id);
    if (!canInvite()) throw new UserError(INVITE(false));
    invite(x);
    return 'Convite enviado.';
  }));
  app.post('/equipa/alunos/:id/dados', admin, (req, res) => attempt(res, `/equipa/alunos/${Number(req.params.id)}`, () => {
    const x = waiting(req.params.id), name = String(req.body.name || '').trim().slice(0, 80), email = normEmail(req.body.email), phone = String(req.body.phone || '').trim().slice(0, 20);
    if (!name || !validEmail(email)) throw new UserError('Indica o nome e um email válido.');
    if (phone && !normPhone(phone)) throw new UserError('O telemóvel não é válido. Se não for de Portugal, começa por + e o indicativo.');
    if (L.one('SELECT 1 x FROM users WHERE email=? AND id<>?', email, x.id)) throw new UserError('Já existe uma conta com este email.');
    // Um convite enviado para o email errado deixa de servir.
    if (email !== x.email) { L.run('DELETE FROM resets WHERE user_id=?', x.id); L.run('UPDATE users SET invited_at=NULL WHERE id=?', x.id); }
    L.run('UPDATE users SET name=?, email=?, phone=? WHERE id=?', name, email, phone, x.id);
    return 'Dados guardados.';
  }));
  app.post('/equipa/alunos/:id/apagar', admin, (req, res) => {
    try { L.deleteAccount(waiting(req.params.id).id); res.go('/equipa/alunos', 'Cliente apagado.'); }
    catch (e) { res.go(`/equipa/alunos/${Number(req.params.id)}`, back(e).text, false); }
  });

  // ---------- Packs (administração) ----------
  const packsView = (req, res, v, flash) => {
    const soon = addDays(today(), 7), live = L.passes(`p.status='ativo' AND p.ends>=? AND u.deleted=0`, today());
    // Quem já tem outro igual a seguir não aparece em "A acabar".
    const renewed = (p) => live.some((o) => o.user_id === p.user_id && o.plan_id === p.plan_id && o.id !== p.id && (o.ends > p.ends || (o.ends === p.ends && o.id > p.id)));
    res.page('Packs', K.packsAdminPage({ v, s: L.settings(), money: L.money(), active: live.filter((p) => p.state === 'ativo').length,
      plans: L.all('SELECT *, EXISTS (SELECT 1 FROM passes WHERE plan_id=plans.id) sold FROM plans ORDER BY active DESC, kind DESC, price'), requests: L.passes(`p.status='pedido'`).reverse(),
      unpaid: L.passes(`p.status='ativo' AND p.paid_on IS NULL AND p.price>0`), ending: live.filter((p) => !p.month && (p.ends <= soon || p.state === 'gasto') && !renewed(p)).reverse() }), flash ? 400 : 200, flash);
  };
  const period = ({ from, ends, n }) => `Ativo de ${fmtDate(from)} a ${fmtDate(ends)}.${n ? ` Foram descontadas ${n === 1 ? '1 aula já marcada' : `${n} aulas já marcadas`}.` : ''}`;
  app.get('/admin/packs', admin, (req, res) => packsView(req, res));
  app.post('/admin/packs/planos', admin, (req, res) => {
    try { L.savePlan(req.body); res.go('/admin/packs', 'Criado. Já está à venda.'); } catch (e) { packsView(req, res, req.body, back(e)); }
  });
  app.post('/admin/packs/regras', admin, (req, res) => attempt(res, '/admin/packs', () => { L.saveRules(req.body); return 'Regras guardadas.'; }));
  app.post('/admin/packs/planos/:id', admin, (req, res) => attempt(res, '/admin/packs', () => { L.savePlan(req.body, Number(req.params.id)); return 'Alterações guardadas.'; }));
  app.post('/admin/packs/planos/:id/:action', admin, (req, res) => attempt(res, '/admin/packs', () => {
    L.planAction(Number(req.params.id), req.params.action);
    return { vender: 'Voltou a estar à venda.', parar: 'Deixou de estar à venda. Quem já tem continua a usar.', apagar: 'Apagado.' }[req.params.action];
  }));
  app.post('/admin/packs/:id/:action', admin, (req, res) => {
    const id = Number(req.params.id), b = req.body, a = req.params.action;
    const owner = L.one('SELECT user_id FROM passes WHERE id=?', id)?.user_id;
    attempt(res, ['editar', 'anular'].includes(a) || (a === 'pagar' && !b.method) ? `/equipa/alunos/${owner || 0}` : '/admin/packs', () => {
      if (a === 'aceitar') return period(L.accept(id, { method: b.method }));
      if (a === 'recusar') { L.refuse(id); return 'Pedido recusado.'; }
      if (a === 'pagar') { L.payPass(id, b.method); return b.method ? 'Pagamento registado.' : 'Registo de pagamento anulado.'; }
      if (a === 'editar') { L.editPass(id, b); return 'Alterações guardadas.'; }
      if (a !== 'anular') throw new UserError('Ação desconhecida.');
      const n = L.voidPass(id);
      return `Pack anulado.${n ? ` ${n === 1 ? '1 aula marcada fica' : `${n} aulas marcadas ficam`} sem pack.` : ''}`;
    });
  });
  app.post('/equipa/alunos/:id/packs', admin, (req, res) => attempt(res, `/equipa/alunos/${Number(req.params.id)}`, () => period(L.sell(Number(req.params.id), req.body.plan_id, req.body))));

  app.get('/admin', admin, (req, res) => res.page('Definições', E.adminPage({ s: L.settings(), about: { version, updates: updates() }, mailReady, sms })));
  const teamView = (req, res, links) => {
    const m = monday(today());
    res.page('Instrutores', E.teamPage({ me: req.user.id, links, team: L.all(`SELECT u.id, u.name, u.email, u.phone, u.role,
      (SELECT count(*) FROM classes c WHERE c.instructor_id=u.id AND c.cancelled=0 AND c.starts>=? AND c.starts<?) week,
      (SELECT count(DISTINCT b.user_id) FROM bookings b JOIN classes c ON c.id=b.class_id WHERE c.instructor_id=u.id AND c.cancelled=0 AND b.status='confirmada' AND c.starts>=? AND c.starts<?) people,
      (SELECT min(c.starts) FROM classes c WHERE c.instructor_id=u.id AND c.cancelled=0 AND c.starts>?) next
      FROM users u WHERE u.role<>'aluno' ORDER BY u.role='admin', u.name`, m, addDays(m, 7), m, addDays(m, 7), now()) }));
  };
  app.get('/admin/instrutores', admin, (req, res) => teamView(req, res));
  app.post('/admin/professores/:id/link', admin, (req, res) => {
    const x = L.one(`SELECT id FROM users WHERE id=? AND role='professor'`, Number(req.params.id));
    if (!x) return res.go('/admin/instrutores', 'Instrutor não encontrado.', false);
    teamView(req, res, { [x.id]: origin(req) + resetToken(x.id, 864e5) });
  });
  app.post('/admin/contas/:id/tipo', admin, (req, res) => {
    const id = Number(req.params.id), role = String(req.body.tipo || ''), page = (r) => r === 'aluno' ? `/equipa/alunos/${id}` : '/admin/instrutores';
    try { const u = L.setRole(id, role, req.user.id); res.go(page(role), `${u.name}: a conta é agora do tipo ${ROLES[role]}.`); }
    catch (e) { res.go(page(L.one('SELECT role FROM users WHERE id=?', id)?.role), back(e).text, false); }
  });
  app.post('/admin/definicoes', admin, (req, res) => attempt(res, '/admin', () => {
    const b = req.body, h = Number(b.cancel_hours), text = (v, n) => String(v || '').trim().slice(0, n);
    if (!Number.isInteger(h) || h < 0 || h > 168) throw new UserError('O prazo tem de estar entre 0 e 168 horas.');
    if (!Object.hasOwn(THEMES, b.theme)) throw new UserError('Escolhe uma cor.');
    if (text(b.contact_email, 120) && !validEmail(text(b.contact_email, 120))) throw new UserError('O email de contacto não é válido.');
    if (text(b.nif, 9) && !/^\d{9}$/.test(text(b.nif, 9))) throw new UserError('O NIF tem de ter 9 algarismos.');
    const values = { auto_confirm: b.auto_confirm ? 1 : 0, student_marks: b.student_marks ? 1 : 0, cancel_hours: h, theme: b.theme,
      address: text(b.address, 160), phone: text(b.phone, 20), contact_email: text(b.contact_email, 120), legal_name: text(b.legal_name, 120), nif: text(b.nif, 9) };
    for (const [k, v] of Object.entries(values)) L.run('INSERT INTO settings VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value', k, String(v));
    return 'Definições guardadas.';
  }));
  app.post('/admin/professores', admin, async (req, res) => {
    try { await newUser(req.body, 'professor'); res.go('/admin/instrutores', 'Instrutor adicionado.'); } catch (e) { res.go('/admin/instrutores', back(e).text, false); }
  });

  app.use((req, res) => res.page('Página não encontrada', V.messagePage('Página não encontrada', 'O endereço não existe.'), 404));
  app.use((err, req, res, next) => {
    console.error(err);
    if (res.headersSent) return next(err);
    res.status(err.status || 500).send('Ocorreu um erro. Tenta de novo.');
  });
  return app;
}
