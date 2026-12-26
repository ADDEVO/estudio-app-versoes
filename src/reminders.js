import { makeLogic } from './logic.js';

export function startReminders(db, mailer) {
  const L = makeLogic(db, mailer);
  const tick = () => { try { L.dueReminders(); L.warnPasses(); } catch (e) { console.error('Os lembretes falharam:', e.message); } };
  tick();
  setInterval(tick, 10 * 6e4).unref();
}
