// Uso: ADMIN_PASSWORD='...' npm run admin -- email@exemplo.pt "Nome"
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
if (!validEmail(normEmail(mail)) || pw.length < 8 || pw.length > 200) {
  console.error(`Uso: ADMIN_PASSWORD='mínimo 8 caracteres' npm run admin -- email@exemplo.pt "Nome"`);
  process.exit(1);
}
openDb().prepare(`INSERT INTO users (name,email,pw,role) VALUES (?,?,?,'admin')
  ON CONFLICT(email) DO UPDATE SET pw=excluded.pw, role='admin'`).run(name, normEmail(mail), await hashPw(pw));
console.log('Conta de administração pronta.');
