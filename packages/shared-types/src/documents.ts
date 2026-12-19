/**
 * CPF e CNPJ: normalização e dígitos verificadores (PRD RF01). O CNPJ aceita o formato alfanumérico (letras
 * maiúsculas nas 12 primeiras posições), em vigor a partir de julho de 2026 (IN RFB 2.229/2024).
 */

/** Remove pontuação e espaços; letras ficam maiúsculas. */
export function normalizeDocument(value: string): string {
  return value.replace(/[\s./-]/g, '').toUpperCase();
}

const allSame = (s: string) => /^(.)\1*$/.test(s);

export function isValidCpf(value: string): boolean {
  const cpf = normalizeDocument(value);
  if (!/^\d{11}$/.test(cpf) || allSame(cpf)) return false;
  const digit = (len: number) => {
    let sum = 0;
    for (let i = 0; i < len; i++) sum += Number(cpf[i]) * (len + 1 - i);
    const rest = (sum * 10) % 11;
    return rest === 10 ? 0 : rest;
  };
  return digit(9) === Number(cpf[9]) && digit(10) === Number(cpf[10]);
}

export function isValidCnpj(value: string): boolean {
  const cnpj = normalizeDocument(value);
  if (!/^[0-9A-Z]{12}\d{2}$/.test(cnpj) || allSame(cnpj)) return false;
  // Valor de cada caractere: código ASCII − 48 (dígitos 0–9, letras A=17…Z=42).
  const values = [...cnpj].map((c) => c.charCodeAt(0) - 48);
  const digit = (len: number) => {
    let sum = 0;
    let weight = 2;
    for (let i = len - 1; i >= 0; i--) {
      sum += values[i]! * weight;
      weight = weight === 9 ? 2 : weight + 1;
    }
    const rest = sum % 11;
    return rest < 2 ? 0 : 11 - rest;
  };
  return digit(12) === values[12] && digit(13) === values[13];
}

/** Máscara para exibição sem revelar o documento (RBAC §5): `***.456.789-**`. */
export function maskDocument(value: string): string {
  const d = normalizeDocument(value);
  if (d.length === 11) return `***.${d.slice(3, 6)}.${d.slice(6, 9)}-**`;
  if (d.length === 14) return `**.${d.slice(2, 5)}.${d.slice(5, 8)}/****-**`;
  return '***';
}
