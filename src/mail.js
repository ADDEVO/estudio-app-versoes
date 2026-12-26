import nodemailer from 'nodemailer';
import { appUrl } from './config.js';

// Devolve null se o email não estiver configurado.
export function makeSender(env = process.env) {
  const { RESEND_API_KEY, SMTP_URL, MAIL_FROM, STUDIO_NAME = 'O Meu Estúdio' } = env;
  if (!RESEND_API_KEY && !SMTP_URL) return null;
  if (!MAIL_FROM) throw new Error('Falta MAIL_FROM, o endereço de onde saem os emails.');
  const named = MAIL_FROM.includes('<');
  if (!RESEND_API_KEY) {
    const smtp = nodemailer.createTransport(SMTP_URL, { connectionTimeout: 15000, greetingTimeout: 15000, socketTimeout: 30000 });
    return (msg) => smtp.sendMail({ from: named ? MAIL_FROM : { name: STUDIO_NAME, address: MAIL_FROM }, ...msg });
  }
  const from = named ? MAIL_FROM : `${STUDIO_NAME.replace(/[<>",]/g, '')} <${MAIL_FROM}>`;
  return async (msg) => {
    const r = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${RESEND_API_KEY}`, 'Content-Type': 'application/json', 'User-Agent': 'estudio-app' },
      body: JSON.stringify({ from, ...msg }),
      signal: AbortSignal.timeout(15000),
    });
    if (!r.ok) throw new Error(`Resend respondeu ${r.status}: ${(await r.text()).slice(0, 300)}`);
  };
}

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);

export function makeMailer(env = process.env) {
  const send = makeSender(env), studio = env.STUDIO_NAME || 'O Meu Estúdio';
  // path: página da app para onde o botão do email leva
  const mailer = (user, subject, text, path) => {
    const url = path && appUrl(env) + path;
    const body = `Olá ${user.name},\n\n${text}\n\n${url ? `Ver na app: ${url}\n\n` : ''}${studio}\n`;
    if (!send) {
      // Em produção não se regista o texto: pode conter links de recuperação.
      return console.log(`[email não enviado, falta configurar] ${subject}${env.NODE_ENV === 'production' ? '' : `\n${body}\n`}`);
    }
    const html = `<div style="font:16px/1.55 Arial,sans-serif;color:#1b2420;max-width:520px;margin:0 auto;padding:24px">
<p style="font-size:18px;font-weight:bold;color:#12392f;margin:0 0 20px">${esc(studio)}</p><p>Olá ${esc(user.name)},</p>
${text.split('\n\n').map((p) => `<p>${esc(p).replace(/\n/g, '<br>').replace(/(https?:\/\/\S+)/g, '<a href="$1">$1</a>')}</p>`).join('')}
${url ? `<p style="margin:28px 0"><a href="${esc(url)}" style="background:#12392f;color:#fff;text-decoration:none;padding:12px 20px;border-radius:14px;font-weight:bold">Ver na app</a></p>` : ''}</div>`;
    return send({ to: user.email, subject, text: body, html })
      .catch((e) => console.error(`Falhou o envio de "${subject}":`, e.message));
  };
  mailer.ready = !!send;
  return mailer;
}
