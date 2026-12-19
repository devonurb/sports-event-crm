import {
  CallHandler,
  ExecutionContext,
  Injectable,
  NestInterceptor,
  SetMetadata,
  StreamableFile,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { ApiEnvelope } from '@crm/shared-types';
import { map, type Observable } from 'rxjs';
import { getRequestId } from '../logging/request-id';

const RAW_RESPONSE = 'crm:rawResponse';

/** Para respostas que não seguem o envelope (arquivos, webhooks de entrada). */
export const RawResponse = () => SetMetadata(RAW_RESPONSE, true);

/** Lista paginada por cursor (API §2.4): o envelope leva `meta.nextCursor`. */
export class Paginated<T> {
  constructor(
    readonly items: T[],
    readonly nextCursor: string | null,
  ) {}
}

/** Envelope de sucesso `{ data, meta }` (API §2.2). Controllers devolvem só os dados. */
@Injectable()
export class EnvelopeInterceptor implements NestInterceptor {
  constructor(private readonly reflector: Reflector) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const raw = this.reflector.getAllAndOverride<boolean>(RAW_RESPONSE, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (raw || context.getType() !== 'http') return next.handle();
    const requestId = getRequestId(context.switchToHttp().getRequest());
    return next.handle().pipe(
      map((data): unknown => {
        if (data instanceof StreamableFile) return data;
        if (data instanceof Paginated) {
          const page: ApiEnvelope<unknown> = {
            data: data.items,
            meta: { requestId, nextCursor: data.nextCursor },
          };
          return page;
        }
        const envelope: ApiEnvelope<unknown> = { data: data ?? null, meta: { requestId } };
        return envelope;
      }),
    );
  }
}
