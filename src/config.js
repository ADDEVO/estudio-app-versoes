// Configuração que depende do alojamento.
export function dbPath(env = process.env) {
  const onRailway = !!env.RAILWAY_ENVIRONMENT_ID || !!env.RAILWAY_PROJECT_ID;
  if (onRailway) {
    // Sem volume, cada nova publicação apagaria todos os dados.
    if (!env.RAILWAY_VOLUME_MOUNT_PATH)
      throw new Error('Falta o volume. No Railway, adiciona um volume a este serviço com o caminho /data e publica de novo.');
    return `${env.RAILWAY_VOLUME_MOUNT_PATH}/estudio.db`;
  }
  return env.DB_PATH || './data/estudio.db';
}
export const appUrl = (env = process.env) =>
  (env.APP_URL || (env.RAILWAY_PUBLIC_DOMAIN ? `https://${env.RAILWAY_PUBLIC_DOMAIN}` : `http://localhost:${env.PORT || 3000}`)).replace(/\/+$/, '');
