import { Controller, Get, Logger } from '@nestjs/common';
import type { HealthReport } from '@slayers-remains/shared';
import { AllowAnonymous } from '@thallesp/nestjs-better-auth';
import { PrismaService } from '../database/prisma.service.js';

@Controller('health')
export class HealthController {
  private readonly logger = new Logger(HealthController.name);

  constructor(private readonly prisma: PrismaService) {}

  @Get()
  @AllowAnonymous()
  async check(): Promise<HealthReport> {
    try {
      await this.prisma.$queryRaw`SELECT 1`;
      return { server: 'ok', database: 'ok' };
    } catch (error) {
      this.logger.error('Base de données injoignable', error);
      return { server: 'ok', database: 'error' };
    }
  }
}
