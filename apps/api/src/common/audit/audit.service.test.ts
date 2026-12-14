import { describe, expect, it } from 'vitest';
import type { Prisma } from '@prisma/client';
import { AuditService } from './audit.service';

describe('AuditService', () => {
  it('grava sem RETURNING (createMany) e redige dado pessoal no metadata', async () => {
    const calls: unknown[] = [];
    const tx = { auditLog: { createMany: async (args: unknown) => void calls.push(args) } };
    await new AuditService().record(tx as unknown as Prisma.TransactionClient, {
      action: 'auth.login_failed',
      actorType: 'USER',
      actorId: null,
      entityType: 'user',
      metadata: {
        emailKey: 'abc',
        email: 'ana@example.com',
        note: 'tentativa de ana@example.com',
        password: 'x',
      },
      ip: '1.1.1.1',
      requestId: 'req_1',
    });
    const row = (calls[0] as { data: Record<string, unknown>[] }).data[0]!;
    expect(row).toMatchObject({
      organizationId: null,
      action: 'auth.login_failed',
      ip: '1.1.1.1',
      requestId: 'req_1',
    });
    expect(row.id).toMatch(/^[0-9a-f-]{36}$/);
    const json = JSON.stringify(row.metadata);
    expect(json).not.toContain('ana@example.com');
    expect(json).not.toContain('"x"');
    expect(json).toContain('abc');
  });
});
