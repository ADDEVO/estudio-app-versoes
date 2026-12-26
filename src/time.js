// Todas as horas são hora de parede em Portugal continental, guardadas como 'AAAA-MM-DDTHH:MM'.
const TZ = 'Europe/Lisbon';
export const now = () =>
  new Date().toLocaleString('sv-SE', { timeZone: TZ }).slice(0, 16).replace(' ', 'T');
const utc = (s) => new Date((s.length === 10 ? s + 'T00:00' : s) + ':00Z');
export const today = () => now().slice(0, 10);
export const addDays = (day, n) => new Date(utc(day).getTime() + n * 864e5).toISOString().slice(0, 10);
export const addMin = (t, n) => new Date(utc(t).getTime() + n * 6e4).toISOString().slice(0, 16);
export const monday = (day) => addDays(day, -((utc(day).getUTCDay() + 6) % 7));
const validDay = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s) && !isNaN(utc(s)) && utc(s).toISOString().startsWith(s);
export const isDay = (s) => typeof s === 'string' && validDay(s);
export const isTime = (s) => typeof s === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(s);
export const isMonth = (s) => typeof s === 'string' && validDay(`${s}-01`);
export const addMonths = (m, n) => { const d = utc(`${m}-01`); d.setUTCMonth(d.getUTCMonth() + n); return d.toISOString().slice(0, 7); };
// Primeiro e último dia (exclusive) da grelha de um mês, em semanas completas.
export const gridOf = (m) => [monday(`${m}-01`), addDays(monday(addDays(`${addMonths(m, 1)}-01`, -1)), 7)];
// Último dia de um mês que começa em `day`: 15/01 → 14/02; 31/01 → 28/02.
export function monthLater(day) {
  const m = addMonths(day.slice(0, 7), 1), same = `${m}-${day.slice(8)}`;
  return validDay(same) ? addDays(same, -1) : addDays(`${addMonths(m, 1)}-01`, -1);
}
export const monthEnd = (day) => addDays(`${addMonths(day.slice(0, 7), 1)}-01`, -1);
export const weekday = (s) => (utc(s).getUTCDay() + 6) % 7; // segunda = 0
export const minutes = (a, b) => Math.round((utc(b) - utc(a)) / 6e4);
// Hora de parede em Portugal para instante UTC (para ficheiros de calendário).
export function wallToUtc(s) {
  const t = utc(s).getTime();
  const shown = utc(new Date(t).toLocaleString('sv-SE', { timeZone: TZ }).slice(0, 16).replace(' ', 'T')).getTime();
  return new Date(2 * t - shown);
}
const f = (o) => (s) => utc(s).toLocaleDateString('pt-PT', { timeZone: 'UTC', ...o });
export const fmtDay = f({ weekday: 'long', day: 'numeric', month: 'long' });
export const fmtShort = f({ day: 'numeric', month: 'short' });
export const fmtMonth = f({ month: 'long', year: 'numeric' });
export const fmtDate = f({ day: 'numeric', month: 'long', year: 'numeric' });
export const fmtWeekday = (s) => ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'][utc(s).getUTCDay()];
export const hour = (s) => s.slice(11, 16);
