import { Controller, Get, Inject, Res } from '@nestjs/common';
import { ApiOkResponse, ApiServiceUnavailableResponse, ApiTags } from '@nestjs/swagger';
import { envelopeSchema, healthResponseSchema, type HealthResponse } from '@crm/validation';
import type { Response } from 'express';
import { createZodDto } from 'nestjs-zod';
import { Public } from '../../common/access/access.decorators';
import { ENV, type Env } from '../../config/env';
import { PrismaService } from '../../database/prisma.service';

class HealthEnvelopeDto extends createZodDto(envelopeSchema(healthResponseSchema)) {}

@ApiTags('Plataforma')
@Controller('health')
export class HealthController {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  /** Usado pelo balanceador. Não expõe detalhes de infraestrutura nem dados. */
  @Public()
  @Get()
  @ApiOkResponse({ type: HealthEnvelopeDto })
  @ApiServiceUnavailableResponse({ type: HealthEnvelopeDto })
  async check(@Res({ passthrough: true }) res: Response): Promise<HealthResponse> {
    let database: 'ok' | 'error' = 'ok';
    try {
      await this.prisma.$queryRaw`SELECT 1`;
    } catch {
      database = 'error';
    }
    const status = database === 'ok' ? 'ok' : 'degraded';
    if (status !== 'ok') res.status(503);
    return { status, version: this.env.APP_VERSION, checks: { database } };
  }
}
