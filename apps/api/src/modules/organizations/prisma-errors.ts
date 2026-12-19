import { Prisma } from '@prisma/client';

/** Violação de unicidade (P2002): devolve os campos/constraint envolvidos, ou `null` se for outro erro. */
export function uniqueViolation(error: unknown): string | null {
  if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
    const target = error.meta?.target;
    return Array.isArray(target) ? target.join(',') : String(target ?? '');
  }
  return null;
}
