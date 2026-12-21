import {
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  Param,
  ParseUUIDPipe,
  Post,
  Req,
  Res,
} from '@nestjs/common';
import { ApiOkResponse, ApiTags } from '@nestjs/swagger';
import {
  documentVersionResponseSchema,
  envelopeSchema,
  publicAvailabilityResponseSchema,
  publicEligibilityRequestSchema,
  publicEligibilityResponseSchema,
  publicEventResponseSchema,
  publicFormResponseSchema,
  quoteRequestSchema,
  quoteResponseSchema,
} from '@crm/validation';
import type { Response } from 'express';
import { createZodDto } from 'nestjs-zod';
import { Public } from '../../common/access/access.decorators';
import { ApiError } from '../../common/errors/api-error';
import { RATE_LIMIT_STORE, enforceLimit, type RateLimitStore } from '../../common/security/rate-limit';
import { requestMeta, type RequestWithAuth } from '../identity/request-context';
import { PUBLIC_TTL, PublicService } from './public.service';

class EligibilityDto extends createZodDto(publicEligibilityRequestSchema) {}
class QuoteDto extends createZodDto(quoteRequestSchema) {}

class PublicEventEnvelope extends createZodDto(envelopeSchema(publicEventResponseSchema)) {}
class PublicAvailabilityEnvelope extends createZodDto(envelopeSchema(publicAvailabilityResponseSchema)) {}
class PublicFormEnvelope extends createZodDto(envelopeSchema(publicFormResponseSchema)) {}
class PublicDocumentEnvelope extends createZodDto(envelopeSchema(documentVersionResponseSchema)) {}
class PublicEligibilityEnvelope extends createZodDto(envelopeSchema(publicEligibilityResponseSchema)) {}
class QuoteEnvelope extends createZodDto(envelopeSchema(quoteResponseSchema)) {}

const uuid = new ParseUUIDPipe({ version: '7' });
const MINUTE_S = 60;

/** Slug em minúsculas, como gravado; qualquer outra coisa é 404 sem ir ao banco. */
const SLUG = /^[a-z0-9](?:[a-z0-9-]{0,98}[a-z0-9])?$/;
function slugOf(raw: string): string {
  if (!SLUG.test(raw)) throw new ApiError('NOT_FOUND');
  return raw;
}

const cacheFor = (res: Response, seconds: number) =>
  res.setHeader('Cache-Control', `public, max-age=${seconds}, stale-while-revalidate=${seconds * 2}`);

/**
 * Superfície pública, sem sessão (API §4). Leituras com cache (Redis no servidor e `Cache-Control` para CDN);
 * cálculos (elegibilidade e cotação) com limite por IP.
 */
@ApiTags('Público')
@Public()
@Controller('public')
export class PublicController {
  constructor(
    private readonly pub: PublicService,
    @Inject(RATE_LIMIT_STORE) private readonly limits: RateLimitStore,
  ) {}

  @Get('events/:slug')
  @ApiOkResponse({ type: PublicEventEnvelope })
  async event(@Param('slug') slug: string, @Res({ passthrough: true }) res: Response) {
    const body = await this.pub.event(slugOf(slug));
    cacheFor(res, PUBLIC_TTL.event);
    return body;
  }

  @Get('events/:slug/availability')
  @ApiOkResponse({ type: PublicAvailabilityEnvelope })
  async availability(@Param('slug') slug: string, @Res({ passthrough: true }) res: Response) {
    const body = await this.pub.availability(slugOf(slug));
    cacheFor(res, PUBLIC_TTL.availability);
    return body;
  }

  @Get('events/:slug/form')
  @ApiOkResponse({ type: PublicFormEnvelope })
  async form(@Param('slug') slug: string, @Res({ passthrough: true }) res: Response) {
    const body = await this.pub.form(slugOf(slug));
    cacheFor(res, PUBLIC_TTL.form);
    return body;
  }

  @Get('documents/:versionId')
  @ApiOkResponse({ type: PublicDocumentEnvelope })
  async document(@Param('versionId', uuid) versionId: string, @Res({ passthrough: true }) res: Response) {
    const body = await this.pub.document(versionId);
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    return body;
  }

  @Post('events/:slug/eligibility')
  @HttpCode(200)
  @ApiOkResponse({ type: PublicEligibilityEnvelope })
  async eligibility(@Req() req: RequestWithAuth, @Param('slug') slug: string, @Body() body: EligibilityDto) {
    await enforceLimit(this.limits, `pub:eligibility:ip:${requestMeta(req).ip}`, 60, MINUTE_S);
    return this.pub.eligibility(slugOf(slug), body);
  }

  @Post('events/:slug/quote')
  @HttpCode(200)
  @ApiOkResponse({ type: QuoteEnvelope })
  async quote(@Req() req: RequestWithAuth, @Param('slug') slug: string, @Body() body: QuoteDto) {
    await enforceLimit(this.limits, `pub:quote:ip:${requestMeta(req).ip}`, 60, MINUTE_S);
    return this.pub.quote(slugOf(slug), body);
  }
}
