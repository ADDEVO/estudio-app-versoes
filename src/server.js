import { existsSync } from 'node:fs';
if (existsSync('.env')) process.loadEnvFile('.env');
if (process.env.LOG_FILE) (await import('./log.js')).logToFile(process.env.LOG_FILE);
const { dbPath, appUrl } = await import('./config.js');
const { openDb } = await import('./db.js');
const { firstAdmin } = await import('./auth.js');
const { makeApp } = await import('./app.js');
const { makeMailer } = await import('./mail.js');
const { makeSms } = await import('./sms.js');
const { startBackups } = await import('./backup.js');
const { startReminders } = await import('./reminders.js');

const stop = (e) => { console.error('A app não arrancou:', e.message); process.exit(1); };
let db, app, mailer;
const sms = makeSms();
try {
  mailer = makeMailer();
  db = openDb(dbPath());
  await firstAdmin(db);
  app = makeApp(db, mailer, { sms: !!sms });
} catch (e) { stop(e); }

const port = Number(process.env.PORT || 3000);
const srv = app.listen(port, process.env.HOST || undefined, (e) => {
  if (e) return stop(e);
  console.log(`A correr na porta ${port} (${appUrl()})`);
  if (process.env.BACKUP_DIR) startBackups(db, process.env.BACKUP_DIR);
  if (mailer.ready || sms) startReminders(db, mailer, sms);
});
for (const s of ['SIGTERM', 'SIGINT']) process.once(s, () => {
  srv.close(() => { db.close(); process.exit(0); });
  srv.closeIdleConnections();
  setTimeout(() => process.exit(0), 5000).unref();
});
