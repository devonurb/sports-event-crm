import { Logger } from '@nestjs/common';
import { createHash } from 'node:crypto';

export const BREACH_CHECKER = Symbol('BREACH_CHECKER');

export interface BreachChecker {
  isBreached(password: string): Promise<boolean>;
}

/**
 * Pwned Passwords por k-anonymity: só os 5 primeiros caracteres do SHA-1 saem da plataforma; a senha e o hash
 * completo nunca. Cabeçalho `Add-Padding` para o tamanho da resposta não revelar o prefixo.
 *
 * Indisponibilidade do serviço não impede o cadastro (fail-open), com aviso no log: a política de tamanho
 * continua valendo e a verificação é uma camada extra, não o único controle.
 */
export class HibpBreachChecker implements BreachChecker {
  private readonly logger = new Logger(HibpBreachChecker.name);

  constructor(
    private readonly fetchImpl: typeof fetch = fetch,
    private readonly timeoutMs = 2_000,
  ) {}

  async isBreached(password: string): Promise<boolean> {
    const sha1 = createHash('sha1').update(password, 'utf8').digest('hex').toUpperCase();
    const prefix = sha1.slice(0, 5);
    const suffix = sha1.slice(5);
    try {
      const res = await this.fetchImpl(`https://api.pwnedpasswords.com/range/${prefix}`, {
        headers: { 'Add-Padding': 'true', 'User-Agent': 'sports-event-crm' },
        signal: AbortSignal.timeout(this.timeoutMs),
      });
      if (!res.ok) throw new Error(`status ${res.status}`);
      const body = await res.text();
      return body.split('\n').some((line) => {
        const [candidate, count] = line.trim().split(':');
        return candidate === suffix && Number(count) > 0;
      });
    } catch (err) {
      this.logger.warn(
        { err: err instanceof Error ? err.message : 'erro' },
        'Verificação de senha vazada indisponível',
      );
      return false;
    }
  }
}

/** Desligado (testes, desenvolvimento sem rede). Proibido em produção pela validação do ambiente. */
export class DisabledBreachChecker implements BreachChecker {
  async isBreached(): Promise<boolean> {
    return false;
  }
}
