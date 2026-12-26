import { readFileSync } from 'node:fs';
const read = (f) => { try { return JSON.parse(readFileSync(f, 'utf8')); } catch { return null; } };
export const version = read(new URL('../versao.json', import.meta.url));
// Escrito pela tarefa do Windows que atualiza a app. Noutros alojamentos não existe.
export const updates = (file = process.env.UPDATE_STATUS) => (file ? read(file) || {} : null);
