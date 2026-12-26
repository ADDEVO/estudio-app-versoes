// Uso: node scripts/email-teste.js destinatario@exemplo.pt
import { existsSync } from 'node:fs';
if (existsSync('.env')) process.loadEnvFile('.env');
const { makeSender } = await import('../src/mail.js');
try {
  const send = makeSender();
  if (!send) throw new Error('o email não está configurado.');
  await send({ to: process.argv[2], subject: 'Teste da app de marcações', text: 'O envio de emails está a funcionar.' });
  console.log('Email de teste enviado.');
} catch (e) {
  console.error('Não foi possível enviar:', e.message);
  process.exitCode = 1;
}
