import { makeLogic } from './logic.js';
import { studio } from './ui.js';

export function startReminders(db, mailer, sms) {
  const L = makeLogic(db, mailer);
  const tick = async () => {
    try {
      L.renewMonths();
      L.extendAll();
      if (mailer.ready) { L.dueReminders(); L.warnPasses(); }
      if (sms) await L.dueSms(sms, studio());
    } catch (e) { console.error('Os lembretes falharam:', e.message); }
  };
  tick();
  setInterval(tick, 10 * 6e4).unref();
}
