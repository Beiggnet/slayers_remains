import { Client } from '@colyseus/sdk';
import { STATUS_ROOM, type HealthReport } from '@slayers-remains/shared';

export async function fetchHealth(signal: AbortSignal): Promise<HealthReport> {
  const response = await fetch('/api/health', { signal });
  if (!response.ok) throw new Error(`Réponse ${response.status}`);
  return (await response.json()) as HealthReport;
}

/** Rejoint le salon de test puis le quitte. Échoue si la connexion temps réel ne marche pas. */
export async function checkRealtime(): Promise<void> {
  const room = await new Client(`${window.location.origin}/colyseus`).joinOrCreate(STATUS_ROOM);
  await room.leave();
}
