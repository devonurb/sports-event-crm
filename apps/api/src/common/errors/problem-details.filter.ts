import { ArgumentsHost, Catch, ExceptionFilter, HttpException, HttpStatus, Logger } from '@nestjs/common';
import type { ErrorCode, ProblemDetails, ProblemFieldError } from '@crm/shared-types';
import type { Request, Response } from 'express';
import { ZodValidationException } from 'nestjs-zod';
import { ZodError } from 'zod';
import { getRequestId } from '../logging/request-id';
import { ApiError, ERROR_TITLES } from './api-error';

const DOCS_BASE = 'https://docs.sportscrm.app/errors/';

const STATUS_TO_CODE: Partial<Record<number, ErrorCode>> = {
  [HttpStatus.BAD_REQUEST]: 'VALIDATION_FAILED',
  [HttpStatus.UNAUTHORIZED]: 'UNAUTHENTICATED',
  [HttpStatus.FORBIDDEN]: 'FORBIDDEN',
  [HttpStatus.NOT_FOUND]: 'NOT_FOUND',
  [HttpStatus.METHOD_NOT_ALLOWED]: 'METHOD_NOT_ALLOWED',
  [HttpStatus.PAYLOAD_TOO_LARGE]: 'PAYLOAD_TOO_LARGE',
  [HttpStatus.PRECONDITION_FAILED]: 'PRECONDITION_FAILED',
  [HttpStatus.PRECONDITION_REQUIRED]: 'PRECONDITION_REQUIRED',
  [HttpStatus.TOO_MANY_REQUESTS]: 'RATE_LIMITED',
  [HttpStatus.SERVICE_UNAVAILABLE]: 'SERVICE_UNAVAILABLE',
};

function zodIssues(error: unknown): ProblemFieldError[] {
  if (!(error instanceof ZodError)) return [];
  // A mensagem do Zod pode ecoar o valor recebido: devolvemos só caminho, código e mensagem genérica.
  return error.issues.map((issue) => ({
    path: issue.path.map(String).join('.'),
    code: issue.code,
    message: issue.message,
  }));
}

const POOL_RETRY_AFTER_SECONDS = 2;

/**
 * Pico de acesso: nenhuma conexão livre para abrir a transação no prazo (`P2028` do Prisma). Nada foi gravado,
 * então a resposta é `503` com `Retry-After`, e o cliente repete com a mesma chave de idempotência.
 */
function isPoolExhausted(exception: unknown): boolean {
  const e = exception as { code?: unknown; message?: unknown } | null;
  return (
    e?.code === 'P2028' ||
    (typeof e?.message === 'string' && e.message.includes('Unable to start a transaction in the given time'))
  );
}

/**
 * Converte qualquer exceção em Problem Details (RFC 9457, API §2.3).
 * Erros inesperados viram 500 com apenas o `requestId`; o detalhe fica no log (redigido).
 */
@Catch()
export class ProblemDetailsFilter implements ExceptionFilter {
  private readonly logger = new Logger(ProblemDetailsFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const req = ctx.getRequest<Request>();
    const res = ctx.getResponse<Response>();
    const requestId = getRequestId(req);
    const problem = this.toProblem(exception, requestId);

    if (problem.status >= 500) {
      this.logger.error({ err: exception, requestId, code: problem.code }, 'Erro não tratado');
    }

    const retryAfter = isPoolExhausted(exception)
      ? POOL_RETRY_AFTER_SECONDS
      : (exception as { retryAfterSeconds?: unknown } | null)?.retryAfterSeconds;
    if ([409, 429, 503].includes(problem.status) && typeof retryAfter === 'number')
      res.setHeader('Retry-After', String(retryAfter));
    res.status(problem.status).type('application/problem+json').json(problem);
  }

  private toProblem(exception: unknown, requestId: string): ProblemDetails {
    if (exception instanceof ApiError) {
      return this.build(exception.code, exception.status, requestId, exception.detail, exception.errors);
    }
    if (isPoolExhausted(exception)) {
      return this.build(
        'SERVICE_UNAVAILABLE',
        503,
        requestId,
        'Muita gente ao mesmo tempo. Tente de novo em instantes: o pedido não foi feito.',
      );
    }
    if (exception instanceof ZodValidationException) {
      return this.build('VALIDATION_FAILED', 400, requestId, undefined, zodIssues(exception.getZodError()));
    }
    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      const code = STATUS_TO_CODE[status] ?? (status >= 500 ? 'INTERNAL_ERROR' : 'BUSINESS_RULE');
      // A mensagem padrão do Nest ("Cannot GET /x", erro do parser de JSON) não é repassada.
      return this.build(code, status, requestId);
    }
    // Erros do body-parser chegam como Error com `status`/`type` (ex.: JSON malformado, corpo grande).
    const maybe = exception as { status?: unknown; type?: unknown };
    if (typeof maybe?.status === 'number' && maybe.status >= 400 && maybe.status < 500) {
      return this.build(STATUS_TO_CODE[maybe.status] ?? 'VALIDATION_FAILED', maybe.status, requestId);
    }
    return this.build('INTERNAL_ERROR', 500, requestId);
  }

  private build(
    code: ErrorCode,
    status: number,
    requestId: string,
    detail?: string,
    errors?: ProblemFieldError[],
  ): ProblemDetails {
    return {
      type: DOCS_BASE + code,
      title: ERROR_TITLES[code],
      status,
      code,
      ...(detail ? { detail } : {}),
      requestId,
      ...(errors && errors.length > 0 ? { errors } : {}),
    };
  }
}
