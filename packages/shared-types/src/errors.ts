/**
 * Códigos de erro estáveis da API (API §2.3). O cliente trata `code`; `title` e `detail` são para pessoas.
 * Adicionar um código é compatível; remover ou renomear exige nova versão da API.
 */
export const ERROR_CODES = {
  VALIDATION_FAILED: 400,
  UNAUTHENTICATED: 401,
  STEP_UP_REQUIRED: 401,
  INVALID_CREDENTIALS: 401,
  MFA_CODE_INVALID: 401,
  FORBIDDEN: 403,
  CSRF_FAILED: 403,
  MFA_REQUIRED: 403,
  EMAIL_NOT_VERIFIED: 403,
  NOT_FOUND: 404,
  METHOD_NOT_ALLOWED: 405,
  SOLD_OUT: 409,
  INVALID_STATE_TRANSITION: 409,
  DUPLICATE_REGISTRATION: 409,
  IDEMPOTENCY_KEY_IN_USE: 409,
  PRECONDITION_FAILED: 412,
  PAYLOAD_TOO_LARGE: 413,
  NOT_ELIGIBLE: 422,
  TOKEN_INVALID: 422,
  REGISTRATION_CLOSED: 422,
  COUPON_INVALID: 422,
  IDEMPOTENCY_KEY_REUSED: 422,
  BUSINESS_RULE: 422,
  ORGANIZATION_SUSPENDED: 423,
  PRECONDITION_REQUIRED: 428,
  RATE_LIMITED: 429,
  INTERNAL_ERROR: 500,
  PROVIDER_UNAVAILABLE: 502,
  SERVICE_UNAVAILABLE: 503,
} as const;

export type ErrorCode = keyof typeof ERROR_CODES;

export interface ProblemFieldError {
  path: string;
  code: string;
  message: string;
  reasons?: unknown[];
}

/** Corpo `application/problem+json` (RFC 9457) com as extensões da API. */
export interface ProblemDetails {
  type: string;
  title: string;
  status: number;
  code: ErrorCode;
  detail?: string;
  requestId: string;
  errors?: ProblemFieldError[];
}

export interface ApiEnvelope<T> {
  data: T;
  meta: { requestId: string; nextCursor?: string | null; total?: number };
}
