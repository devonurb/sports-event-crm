import { Module } from '@nestjs/common';
import { LoggerModule } from 'nestjs-pino';
import type { DestinationStream } from 'pino';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { ENV, type Env } from '../../config/env';
import { ConfigModule } from '../../config/config.module';
import { redactDeep, redactString, safeUrlPath } from './redact';
import { resolveRequestId } from './request-id';

export function buildPinoHttpOptions(env: Env) {
  return {
    level: env.LOG_LEVEL,
    genReqId: (req: IncomingMessage, res: ServerResponse) => resolveRequestId(req, res),
    // Saúde é consultada a cada poucos segundos pelo balanceador: não polui o log.
    autoLogging: { ignore: (req: IncomingMessage) => req.url === '/api/v1/health' },
    serializers: {
      req: (req: { id: string; method: string; url: string }) => ({
        id: req.id,
        method: req.method,
        url: safeUrlPath(req.url),
      }),
      res: (res: { statusCode: number }) => ({ statusCode: res.statusCode }),
    },
    formatters: {
      log: (object: Record<string, unknown>) => redactDeep(object) as Record<string, unknown>,
    },
    hooks: {
      // Mensagens em texto também passam pela redação por padrão (e-mail, CPF, CNPJ).
      logMethod(this: unknown, args: unknown[], method: (...a: unknown[]) => void) {
        method.apply(
          this,
          args.map((arg) => (typeof arg === 'string' ? redactString(arg) : arg)),
        );
      },
    },
    transport:
      env.NODE_ENV === 'development' ? { target: 'pino-pretty', options: { singleLine: true } } : undefined,
  };
}

/** Destino alternativo dos logs, só para testes que inspecionam a saída (padrão: stdout). */
export const logDestination: { stream?: DestinationStream } = {};

@Module({
  imports: [
    LoggerModule.forRootAsync({
      imports: [ConfigModule],
      inject: [ENV],
      useFactory: (env: Env) => {
        const options = buildPinoHttpOptions(env);
        return { pinoHttp: logDestination.stream ? [options, logDestination.stream] : options };
      },
    }),
  ],
})
export class AppLoggerModule {}
