import { betterAuth } from 'better-auth';
import { prismaAdapter } from 'better-auth/adapters/prisma';
import type { PrismaService } from '../database/prisma.service.js';
import { readEnv } from '../env.js';

/** Aucun moyen de connexion n'est activé pour l'instant : le choix se fera à l'étape des comptes. */
export function createAuth(prisma: PrismaService) {
  const env = readEnv();
  return betterAuth({
    baseURL: env.webOrigin,
    secret: env.authSecret,
    trustedOrigins: [env.webOrigin],
    database: prismaAdapter(prisma, { provider: 'postgresql' }),
  });
}
