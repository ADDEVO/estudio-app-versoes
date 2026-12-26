import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
const kdf = promisify(scrypt);
export async function hashPw(pw) {
  const salt = randomBytes(16);
  return salt.toString('hex') + ':' + (await kdf(pw, salt, 64)).toString('hex');
}
const DUMMY = '00'.repeat(16) + ':' + '00'.repeat(64);
export async function checkPw(pw, stored) {
  const [s, h] = (stored || DUMMY).split(':');
  const ok = timingSafeEqual(await kdf(pw, Buffer.from(s, 'hex'), 64), Buffer.from(h, 'hex'));
  return ok && !!stored;
}
export const newToken = () => randomBytes(32).toString('base64url');
export const digest = (t) => createHash('sha256').update(t).digest('hex');
export const normEmail = (e) => String(e || '').trim().toLowerCase();
export const validEmail = (e) => e.length <= 200 && /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(e);

// Número internacional, ou '' se não for válido. Sem indicativo, é português.
export function normPhone(p) {
  const n = String(p || '').replace(/[^\d+]/g, '').replace(/^00/, '+');
  return /^[29]\d{8}$/.test(n) ? `+351${n}` : /^351[29]\d{8}$/.test(n) ? `+${n}` : /^\+[1-9]\d{7,14}$/.test(n) ? n : '';
}

// Cria a primeira conta de administração a partir de ADMIN_EMAIL e ADMIN_PASSWORD.
// Se já houver uma, não faz nada: as variáveis podem ser apagadas depois.
export async function firstAdmin(db, env = process.env) {
  if (db.prepare(`SELECT 1 x FROM users WHERE role='admin'`).get()) return false;
  const email = normEmail(env.ADMIN_EMAIL), pw = env.ADMIN_PASSWORD || '';
  if (!email && !pw) {
    console.log('Ainda não há administração. Define ADMIN_EMAIL e ADMIN_PASSWORD e reinicia.');
    return false;
  }
  if (!validEmail(email) || pw.length < 8 || pw.length > 200) throw new Error('ADMIN_EMAIL inválido ou ADMIN_PASSWORD com menos de 8 caracteres.');
  db.prepare(`INSERT INTO users (name,email,pw,role) VALUES (?,?,?,'admin')`).run(env.ADMIN_NAME || 'Administração', email, await hashPw(pw));
  console.log('Conta de administração criada. Já podes apagar ADMIN_PASSWORD das variáveis.');
  return true;
}
