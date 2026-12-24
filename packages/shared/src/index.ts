export * from './cards.js';
export * from './game.js';
export * from './nickname.js';

/** Salon Colyseus qui sert uniquement à vérifier la connexion temps réel. */
export const STATUS_ROOM = 'status';

export type ServiceStatus = 'ok' | 'error';

/** Réponse de GET /api/health. */
export interface HealthReport {
  server: ServiceStatus;
  database: ServiceStatus;
}
