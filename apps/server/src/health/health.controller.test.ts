import { Logger } from '@nestjs/common';
import { expect, it, vi } from 'vitest';
import type { PrismaService } from '../database/prisma.service.js';
import { HealthController } from './health.controller.js';

function controllerWith(queryRaw: () => Promise<unknown>): HealthController {
  return new HealthController({ $queryRaw: queryRaw } as unknown as PrismaService);
}

it('signale que la base répond', async () => {
  const controller = controllerWith(() => Promise.resolve([1]));
  expect(await controller.check()).toEqual({ server: 'ok', database: 'ok' });
});

it("signale une base injoignable sans transmettre le détail de l'erreur", async () => {
  vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
  const controller = controllerWith(() => Promise.reject(new Error('mot de passe refusé')));
  expect(await controller.check()).toEqual({ server: 'ok', database: 'error' });
});
