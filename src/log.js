import { appendFileSync, mkdirSync, renameSync, statSync } from 'node:fs';
import { dirname } from 'node:path';
import { format } from 'node:util';

// No Windows a app corre sem janela: o registo vai para um ficheiro.
export function logToFile(path, max = 5e6) {
  mkdirSync(dirname(path), { recursive: true });
  let size = 0;
  try { size = statSync(path).size; } catch { /* ainda não existe */ }
  const write = (...a) => {
    const line = `${new Date().toISOString()} ${format(...a)}\n`;
    try {
      if (size > max) { renameSync(path, `${path}.1`); size = 0; }
      appendFileSync(path, line);
      size += Buffer.byteLength(line);
    } catch { /* um erro no registo não pode parar a app */ }
  };
  console.log = write;
  console.error = write;
  process.on('uncaughtExceptionMonitor', (e) => write('Erro fatal:', e));
}
