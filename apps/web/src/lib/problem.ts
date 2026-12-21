import type { ErrorCode, ProblemDetails, ProblemFieldError } from '@crm/shared-types';
import type { FieldValues, Path, UseFormSetError } from 'react-hook-form';

/** Erro de API no formato Problem Details (API §2.3). A interface decide pelo `code`, nunca pelo texto. */
export class ApiProblem extends Error {
  constructor(
    readonly status: number,
    readonly code: ErrorCode | 'NETWORK_ERROR',
    readonly errors: ProblemFieldError[] = [],
    readonly retryAfterSeconds?: number,
  ) {
    super(code);
    this.name = 'ApiProblem';
  }
}

interface FetchResult<T> {
  data?: { data: T };
  error?: unknown;
  response: Response;
}

/** Devolve `data` da resposta ou lança `ApiProblem`. */
export async function call<T>(request: Promise<FetchResult<T>>): Promise<T> {
  let result: FetchResult<T>;
  try {
    result = await request;
  } catch {
    throw new ApiProblem(0, 'NETWORK_ERROR');
  }
  if (result.data !== undefined && result.response.ok) return result.data.data;
  const body = (result.error ?? {}) as Partial<ProblemDetails>;
  const retryAfter = Number(result.response.headers.get('retry-after'));
  return Promise.reject(
    new ApiProblem(
      result.response.status,
      body.code ?? 'INTERNAL_ERROR',
      body.errors ?? [],
      Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter : undefined,
    ),
  );
}

/** Para respostas sem corpo (`204`): resolve se deu certo, senão lança `ApiProblem` como `call`. */
export async function callEmpty(request: Promise<FetchResult<unknown>>): Promise<void> {
  let result: FetchResult<unknown>;
  try {
    result = await request;
  } catch {
    throw new ApiProblem(0, 'NETWORK_ERROR');
  }
  if (result.response.ok) return;
  await call(Promise.resolve({ ...result, data: undefined }));
}

const FIELD_MESSAGES: Record<string, string> = {
  PASSWORD_BREACHED: 'Esta senha apareceu em vazamentos conhecidos. Escolha outra.',
};

const MESSAGES: Partial<Record<ApiProblem['code'], string>> = {
  NETWORK_ERROR: 'Não foi possível falar com o servidor. Verifique sua conexão.',
  VALIDATION_FAILED: 'Confira os campos destacados.',
  INVALID_CREDENTIALS: 'E-mail ou senha incorretos.',
  EMAIL_NOT_VERIFIED: 'Confirme seu e-mail antes de entrar. Enviamos um link para sua caixa de entrada.',
  MFA_CODE_INVALID: 'Código inválido ou já utilizado.',
  MFA_REQUIRED: 'Ative a verificação em duas etapas para fazer isso.',
  TOKEN_INVALID: 'Este link é inválido ou expirou. Peça um novo.',
  UNAUTHENTICATED: 'Sua sessão expirou. Entre novamente.',
  STEP_UP_REQUIRED: 'Confirme sua identidade para continuar.',
  CSRF_FAILED: 'A página ficou desatualizada. Recarregue e tente de novo.',
  FORBIDDEN: 'Você não tem permissão para fazer isso.',
  NOT_FOUND: 'Não encontrado. Pode ter sido removido, ou você não tem mais acesso.',
  ORGANIZATION_SUSPENDED: 'A organização está suspensa. Só leitura e exportações estão disponíveis.',
  PRECONDITION_FAILED: 'Outra pessoa alterou este item enquanto você editava. Recarregue e tente de novo.',
  BUSINESS_RULE: 'Não foi possível concluir: confira os dados.',
  COUPON_INVALID: 'Cupom inválido.',
  REGISTRATION_CLOSED: 'As inscrições não estão abertas agora.',
  SOLD_OUT: 'Não há mais vagas.',
  SERVICE_UNAVAILABLE: 'Serviço temporariamente indisponível. Tente em instantes.',
};

export function problemMessage(error: unknown): string {
  if (!(error instanceof ApiProblem)) return 'Algo deu errado. Tente novamente.';
  if (error.code === 'RATE_LIMITED') {
    const minutes = error.retryAfterSeconds ? Math.ceil(error.retryAfterSeconds / 60) : undefined;
    return minutes
      ? `Muitas tentativas. Tente novamente em ${minutes} minuto${minutes > 1 ? 's' : ''}.`
      : 'Muitas tentativas. Aguarde um pouco e tente novamente.';
  }
  // Regras de negócio e recusas com motivo trazem a mensagem do servidor, já em português (API §2.3).
  const detail = error.errors[0]?.message;
  if (detail && ['BUSINESS_RULE', 'FORBIDDEN', 'COUPON_INVALID', 'SOLD_OUT'].includes(error.code))
    return detail;
  return MESSAGES[error.code] ?? 'Algo deu errado. Tente novamente.';
}

/**
 * Leva os erros por campo do servidor ao formulário. Devolve `true` se algum campo recebeu erro
 * (então a mensagem geral pode ser omitida).
 */
export function applyFieldErrors<T extends FieldValues>(
  error: unknown,
  setError: UseFormSetError<T>,
  fields: readonly Path<T>[],
): boolean {
  if (!(error instanceof ApiProblem)) return false;
  let applied = false;
  for (const fieldError of error.errors) {
    const field = fields.find((f) => f === fieldError.path);
    if (!field) continue;
    setError(field, { type: 'server', message: FIELD_MESSAGES[fieldError.code] ?? fieldError.message });
    applied = true;
  }
  return applied;
}
