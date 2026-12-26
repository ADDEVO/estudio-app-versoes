// Envio de SMS pela Twilio. Devolve null se não estiver configurado.
export function makeSms(env = process.env) {
  const { TWILIO_ACCOUNT_SID: sid, TWILIO_AUTH_TOKEN: token, STUDIO_NAME = 'Estudio' } = env;
  if (!sid || !token) return null;
  // O remetente é o nome do estúdio: até 11 letras ou números, sem acentos, com pelo menos uma letra.
  const name = STUDIO_NAME.normalize('NFD').replace(/[^A-Za-z0-9 ]/g, '').slice(0, 11).trim();
  const from = env.SMS_FROM || (/[A-Za-z]/.test(name) ? name : 'Estudio');
  return async (to, text) => {
    const r = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(sid)}/Messages.json`, {
      method: 'POST',
      headers: { Authorization: `Basic ${Buffer.from(`${sid}:${token}`).toString('base64')}` },
      body: new URLSearchParams({ To: to, From: from, Body: text }),
      signal: AbortSignal.timeout(15000),
    });
    // Só o código do erro: a resposta pode trazer o número do aluno.
    if (!r.ok) throw new Error(`a Twilio respondeu ${r.status}, código ${(await r.json().catch(() => ({}))).code ?? 'desconhecido'}`);
  };
}
