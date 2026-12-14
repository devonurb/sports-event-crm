import { Inject, Injectable } from '@nestjs/common';
import { hash, verify, type Algorithm } from '@node-rs/argon2';
import { ApiError } from '../../common/errors/api-error';
import { BREACH_CHECKER, type BreachChecker } from './breach-checker';

/** Argon2id m=19 MiB, t=2, p=1 (SECURITY-LGPD §7.2). Os parâmetros ficam no próprio hash (formato PHC). */
const ARGON2ID = 2 as Algorithm;
const PARAMS = { algorithm: ARGON2ID, memoryCost: 19_456, timeCost: 2, parallelism: 1 } as const;

/** Normaliza antes de qualquer hash: a mesma senha digitada em teclados diferentes vira os mesmos bytes. */
export const normalizePassword = (password: string) => password.normalize('NFKC');

@Injectable()
export class PasswordService {
  /** Hash de uma senha qualquer, usado para gastar o mesmo tempo quando o e-mail não existe. */
  private dummyHash: Promise<string> | undefined;

  constructor(@Inject(BREACH_CHECKER) private readonly breaches: BreachChecker) {}

  hash(password: string): Promise<string> {
    return hash(normalizePassword(password), PARAMS);
  }

  async verify(passwordHash: string | null, password: string): Promise<boolean> {
    if (!passwordHash) {
      this.dummyHash ??= this.hash('senha-ficticia-para-tempo-constante');
      await verify(await this.dummyHash, normalizePassword(password)).catch(() => false);
      return false;
    }
    try {
      return await verify(passwordHash, normalizePassword(password));
    } catch {
      return false;
    }
  }

  /** Hash criado com parâmetros mais fracos que os atuais: regrava no próximo login. */
  needsRehash(passwordHash: string): boolean {
    const match = /^\$argon2id\$v=19\$m=(\d+),t=(\d+),p=(\d+)\$/.exec(passwordHash);
    if (!match) return true;
    return (
      Number(match[1]) < PARAMS.memoryCost ||
      Number(match[2]) < PARAMS.timeCost ||
      Number(match[3]) !== PARAMS.parallelism
    );
  }

  /** Recusa senha conhecida de vazamentos com erro de validação no campo (o tamanho já foi validado pelo Zod). */
  async assertNotBreached(password: string, path: string): Promise<void> {
    if (await this.breaches.isBreached(normalizePassword(password))) {
      throw new ApiError('VALIDATION_FAILED', undefined, [
        {
          path,
          code: 'PASSWORD_BREACHED',
          message: 'Esta senha apareceu em vazamentos de dados. Escolha outra.',
        },
      ]);
    }
  }
}
