function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Variable d'environnement manquante : ${name}`);
  return value;
}

export interface Env {
  port: number;
  databaseUrl: string;
  /** Adresse publique du site, la seule autorisée à appeler le serveur depuis un navigateur. */
  webOrigin: string;
  authSecret: string;
}

export function readEnv(): Env {
  return {
    port: Number(process.env['PORT'] ?? 3000),
    databaseUrl: required('DATABASE_URL'),
    webOrigin: required('WEB_ORIGIN'),
    authSecret: required('BETTER_AUTH_SECRET'),
  };
}
