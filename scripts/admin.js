// Uso: ADMIN_PASSWORD='...' npm run admin -- email@exemplo.pt "Nome"
//      ADMIN_PASSWORD='...' node scripts/admin.js --mudar [email]   (muda a palavra-passe de uma administração que já existe)
//      node scripts/admin.js --lista   (mostra os emails da administração)
//      node scripts/admin.js --existe   (termina com 0 se já houver administração)
import { existsSync } from 'node:fs';
if (existsSync('.env')) process.loadEnvFile('.env');
const { openDb } = await import('../src/db.js');
const { hashPw, normEmail, validEmail } = await import('../src/auth.js');
const [, , mail, name = 'Administração'] = process.argv;
const pw = process.env.ADMIN_PASSWORD || '';
if (mail === '--existe') {
  process.exit(openDb().prepare(`SELECT 1 x FROM users WHERE role='admin'`).get() ? 0 : 3);
}
if (mail === '--lista') {
  for (const u of openDb().prepare(`SELECT email FROM users WHERE role='admin' ORDER BY id`).all()) console.log(`   ${u.email}`);
  process.exit(0);
}
if (mail === '--mudar') {
  if (pw.length < 8 || pw.length > 200) { console.error('A palavra-passe tem de ter pelo menos 8 caracteres.'); process.exit(1); }
  const db = openDb(), email = normEmail(process.argv[3] || '');
  // Só mexe em contas de administração: um engano no email nunca dá acesso a um cliente.
  const list = db.prepare(`SELECT id FROM users WHERE role='admin' AND (?='' OR email=?)`).all(email, email);
  if (list.length !== 1) { console.error(list.length ? 'Há mais do que uma administração: escreve o email.' : 'Não há nenhuma conta de administração com esse email.'); process.exit(1); }
  db.prepare('UPDATE users SET pw=? WHERE id=?').run(await hashPw(pw), list[0].id);
  db.prepare('DELETE FROM logins WHERE user_id=?').run(list[0].id);
  console.log('Palavra-passe mudada. Já podes entrar na app.');
  process.exit(0);
}
if (!validEmail(normEmail(mail)) || pw.length < 8 || pw.length > 200) {
  console.error(`Uso: ADMIN_PASSWORD='mínimo 8 caracteres' npm run admin -- email@exemplo.pt "Nome"`);
  process.exit(1);
}
openDb().prepare(`INSERT INTO users (name,email,pw,role) VALUES (?,?,?,'admin')
  ON CONFLICT(email) DO UPDATE SET pw=excluded.pw, role='admin'`).run(name, normEmail(mail), await hashPw(pw));
console.log('Conta de administração pronta.');
