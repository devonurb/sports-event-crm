import { ERROR_CODES, type ErrorCode, type ProblemFieldError } from '@crm/shared-types';

/** Títulos padrão (para pessoas); o cliente trata `code`, nunca o texto. */
export const ERROR_TITLES: Record<ErrorCode, string> = {
  VALIDATION_FAILED: 'Dados inválidos',
  UNAUTHENTICATED: 'Autenticação necessária',
  STEP_UP_REQUIRED: 'Confirme sua identidade para continuar',
  FORBIDDEN: 'Ação não permitida',
  CSRF_FAILED: 'Requisição não autorizada',
  NOT_FOUND: 'Recurso não encontrado',
  METHOD_NOT_ALLOWED: 'Método não permitido',
  SOLD_OUT: 'Não há mais vagas',
  INVALID_STATE_TRANSITION: 'Operação não permitida no estado atual',
  DUPLICATE_REGISTRATION: 'Inscrição já existente',
  IDEMPOTENCY_KEY_IN_USE: 'Requisição repetida ainda em processamento',
  PRECONDITION_FAILED: 'O recurso foi alterado por outra pessoa',
  PAYLOAD_TOO_LARGE: 'Requisição grande demais',
  NOT_ELIGIBLE: 'Participante não elegível',
  REGISTRATION_CLOSED: 'Inscrições fechadas',
  COUPON_INVALID: 'Cupom inválido',
  IDEMPOTENCY_KEY_REUSED: 'Chave de idempotência reutilizada com outro conteúdo',
  BUSINESS_RULE: 'Regra de negócio não atendida',
  ORGANIZATION_SUSPENDED: 'Organização suspensa',
  PRECONDITION_REQUIRED: 'Cabeçalho If-Match obrigatório',
  RATE_LIMITED: 'Muitas requisições',
  INTERNAL_ERROR: 'Erro interno',
  PROVIDER_UNAVAILABLE: 'Serviço externo indisponível',
  SERVICE_UNAVAILABLE: 'Serviço indisponível',
};

/**
 * Erro de negócio com código estável (API §2.3). Lance `ApiError` em vez de exceções HTTP genéricas.
 * `detail` vai para o cliente: nunca coloque dado de outro tenant, SQL ou caminho interno.
 */
export class ApiError extends Error {
  readonly status: number;

  constructor(
    readonly code: ErrorCode,
    readonly detail?: string,
    readonly errors?: ProblemFieldError[],
  ) {
    super(detail ?? ERROR_TITLES[code]);
    this.name = 'ApiError';
    this.status = ERROR_CODES[code];
  }
}
