import { existsSync, mkdirSync, readdirSync, renameSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { today } from './time.js';

// Uma cópia completa por dia; guarda as últimas `keep`.
export function backup(db, dir, keep = 30, day = today()) {
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `estudio-${day}.db`), tmp = `${file}.tmp`;
  if (existsSync(file)) return false;
  rmSync(tmp, { force: true });
  db.prepare('VACUUM INTO ?').run(tmp);
  renameSync(tmp, file); // só fica com o nome final quando está completa
  const all = readdirSync(dir).filter((f) => /^estudio-\d{4}-\d{2}-\d{2}\.db$/.test(f)).sort();
  for (const f of all.slice(0, -keep)) rmSync(join(dir, f));
  return true;
}

export function startBackups(db, dir) {
  const tick = () => {
    try { if (backup(db, dir)) console.log('Cópia de segurança feita.'); }
    catch (e) { console.error('A cópia de segurança falhou:', e.message); }
  };
  tick();
  setInterval(tick, 36e5).unref();
}
