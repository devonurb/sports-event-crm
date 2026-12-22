import { Body, Controller, Get, HttpCode, Inject, Param, Post, Req, Res } from '@nestjs/common';
import { ApiCreatedResponse, ApiOkResponse, ApiTags } from '@nestjs/swagger';
import {
  addTeamMembersRequestSchema,
  createOrderRequestSchema,
  envelopeSchema,
  publicOrderResponseSchema,
} from '@crm/validation';
import type { Response } from 'express';
import { createZodDto } from 'nestjs-zod';
import { Public } from '../../common/access/access.decorators';
import { ApiError } from '../../common/errors/api-error';
import { IdempotencyService, idempotencyKeyOf } from '../../common/http/idempotency';
import { RATE_LIMIT_STORE, enforceLimit, type RateLimitStore } from '../../common/security/rate-limit';
import { requestMeta, type RequestWithAuth } from '../identity/request-context';
import { OrdersService } from './orders.service';

class CreateOrderDto extends createZodDto(createOrderRequestSchema) {}
class AddTeamMembersDto extends createZodDto(addTeamMembersRequestSchema) {}
class PublicOrderEnvelope extends createZodDto(envelopeSchema(publicOrderResponseSchema)) {}

const SLUG = /^[a-z0-9](?:[a-z0-9-]{0,98}[a-z0-9])?$/;
const MINUTE_S = 60;

/** Pedido público (API §4.1–§4.2): criar com `Idempotency-Key` e acompanhar pelo link do pedido. */
@ApiTags('Público')
@Public()
@Controller('public')
export class OrdersController {
  constructor(
    private readonly orders: OrdersService,
    private readonly idempotency: IdempotencyService,
    @Inject(RATE_LIMIT_STORE) private readonly limits: RateLimitStore,
  ) {}

  @Post('events/:slug/orders')
  @HttpCode(201)
  @ApiCreatedResponse({ type: PublicOrderEnvelope })
  async create(
    @Req() req: RequestWithAuth,
    @Res({ passthrough: true }) res: Response,
    @Param('slug') slug: string,
    @Body() body: CreateOrderDto,
  ) {
    if (!SLUG.test(slug)) throw new ApiError('NOT_FOUND');
    const meta = requestMeta(req);
    await enforceLimit(this.limits, `pub:orders:ip:${meta.ip}`, 10, MINUTE_S);
    const key = idempotencyKeyOf(req);
    res.setHeader('Cache-Control', 'no-store');
    return this.idempotency.run(
      { surface: 'PUBLIC', actorKey: `${meta.ip ?? '-'}:${slug}`, key, body, res },
      async () => ({ status: 201, body: await this.orders.create(slug, body, key, meta) }),
    );
  }

  @Get('orders/:token')
  @ApiOkResponse({ type: PublicOrderEnvelope })
  async find(
    @Req() req: RequestWithAuth,
    @Param('token') token: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    await enforceLimit(this.limits, `pub:order-read:ip:${requestMeta(req).ip}`, 120, MINUTE_S);
    res.setHeader('Cache-Control', 'no-store');
    return this.orders.findByToken(token);
  }

  /** Completa a equipe até o prazo (S5-04). Quem tem o link do pedido é quem fez o pedido. */
  @Post('orders/:token/registrations/:code/members')
  @HttpCode(200)
  @ApiOkResponse({ type: PublicOrderEnvelope })
  async addMembers(
    @Req() req: RequestWithAuth,
    @Res({ passthrough: true }) res: Response,
    @Param('token') token: string,
    @Param('code') code: string,
    @Body() body: AddTeamMembersDto,
  ) {
    const meta = requestMeta(req);
    await enforceLimit(this.limits, `pub:members:ip:${meta.ip}`, 20, MINUTE_S);
    if (!/^[A-Z0-9]{2,12}-\d{6,7}$/.test(code)) throw new ApiError('NOT_FOUND');
    res.setHeader('Cache-Control', 'no-store');
    return this.orders.addTeamMembers(token, code, body, meta);
  }
}
