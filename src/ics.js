import { classLabel } from './logic.js';
import { wallToUtc } from './time.js';

const stamp = (d) => d.toISOString().replace(/[-:]|\.\d{3}/g, '');
const esc = (s) => String(s).replace(/[\\;,]/g, '\\$&').replace(/\r?\n/g, '\\n');
// Linhas com mais de 75 bytes têm de ser partidas (RFC 5545).
function fold(line) {
  const out = [];
  let cur = '', max = 75;
  for (const ch of line) {
    if (Buffer.byteLength(cur + ch) > max) { out.push(cur); cur = ''; max = 74; }
    cur += ch;
  }
  return [...out, cur].join('\r\n ');
}
export function ics(c, { studio, address, url }) {
  return ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//estudio-app//PT', 'BEGIN:VEVENT',
    `UID:aula-${c.id}@estudio-app`, `DTSTAMP:${stamp(new Date())}`,
    `DTSTART:${stamp(wallToUtc(c.starts))}`, `DTEND:${stamp(wallToUtc(c.ends))}`,
    `SUMMARY:${esc(`${classLabel(c)}, ${studio}`)}`, `DESCRIPTION:${esc(`Com ${c.instructor}\n${url}`)}`,
    address && `LOCATION:${esc(address)}`, 'BEGIN:VALARM', 'ACTION:DISPLAY', 'DESCRIPTION:Aula', 'TRIGGER:-PT2H', 'END:VALARM',
    'END:VEVENT', 'END:VCALENDAR'].filter(Boolean).map(fold).join('\r\n') + '\r\n';
}
