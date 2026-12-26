export class UserError extends Error {}
export const fail = (m) => { throw new UserError(m); };

export const MODALITY = { pilates: 'Pilates', pt: 'Treino personalizado' };
export const FORMAT = { grupo: 'Grupo', individual: 'Individual' };
export const THEMES = { core: 'Core', floresta: 'Floresta', petroleo: 'Petróleo', ameixa: 'Ameixa', terra: 'Terra', noite: 'Noite', rosa: 'Rosa' };
export const ROLES = { aluno: 'Cliente', professor: 'Instrutor', admin: 'Administração' };
export const METHODS = { dinheiro: 'Dinheiro', mbway: 'MB Way', transferencia: 'Transferência', multibanco: 'Multibanco' };

export const kind = (c) => `${MODALITY[c.modality]} ${c.format === 'grupo' ? 'em grupo' : 'individual'}`;
export const classLabel = (c) => c.title ? `${c.title} (${kind(c)})` : kind(c);
export const aulas = (n) => `${n} ${n === 1 ? 'aula' : 'aulas'}`;
export const euro = (cents) => (cents / 100).toLocaleString('pt-PT', { style: 'currency', currency: 'EUR', minimumFractionDigits: cents % 100 ? 2 : 0 });
// O que um pack ou mensalidade dá, por palavras.
export const covers = (p) => scope(p) + (p.people > 1 ? `, até ${p.people} pessoas` : '');
const scope = (p) => p.modality && p.format ? kind(p) : p.modality ? MODALITY[p.modality] : p.format ? (p.format === 'grupo' ? 'Aulas em grupo' : 'Aulas individuais') : 'Todas as aulas';
export const terms = (p) => p.kind === 'pack' ? `${aulas(p.credits)}, para usar em ${p.days} ${p.days === 1 ? 'dia' : 'dias'}` : p.weekly ? `1 mês, ${aulas(p.weekly)} por semana` : '1 mês, sem limite de aulas';
