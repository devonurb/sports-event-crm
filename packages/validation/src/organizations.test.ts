import { describe, expect, it } from 'vitest';
import { DPA_VERSION } from '@crm/shared-types';
import {
  createOrganizationRequestSchema,
  inviteMemberRequestSchema,
  slugSchema,
  slugify,
  updateMemberRequestSchema,
} from './organizations.js';

const base = {
  type: 'COMPANY',
  legalName: 'Corridas do Cerrado Ltda',
  tradeName: 'Corridas do Cerrado',
  document: '11.222.333/0001-81',
  slug: 'corridas-do-cerrado',
  contactEmail: 'Contato@Cerrado.com.br',
  acceptDpa: true,
  dpaVersion: DPA_VERSION,
};

describe('organização', () => {
  it('normaliza documento e e-mail', () => {
    const v = createOrganizationRequestSchema.parse(base);
    expect(v.document).toBe('11222333000181');
    expect(v.contactEmail).toBe('contato@cerrado.com.br');
  });

  it('documento conforme o tipo', () => {
    const r = createOrganizationRequestSchema.safeParse({ ...base, type: 'INDIVIDUAL' });
    expect(r.success).toBe(false);
    expect(r.error?.issues[0]?.path).toEqual(['document']);
    expect(
      createOrganizationRequestSchema.safeParse({ ...base, type: 'INDIVIDUAL', document: '529.982.247-25' })
        .success,
    ).toBe(true);
  });

  it('exige aceite do DPA na versão vigente', () => {
    expect(createOrganizationRequestSchema.safeParse({ ...base, acceptDpa: false }).success).toBe(false);
    expect(createOrganizationRequestSchema.safeParse({ ...base, dpaVersion: '2020-01-01' }).success).toBe(
      false,
    );
  });

  it('slug', () => {
    expect(slugify('Corridas do Cerrado — São João!')).toBe('corridas-do-cerrado-sao-joao');
    expect(slugSchema.safeParse('ab').success).toBe(false);
    expect(slugSchema.safeParse('-abc').success).toBe(false);
    expect(slugSchema.safeParse('a--b').success).toBe(false);
    expect(slugSchema.safeParse('admin').success).toBe(false);
    expect(slugSchema.parse('Clube-123')).toBe('clube-123');
  });
});

describe('equipe', () => {
  const roleId = '0190a000-0000-7000-8000-000000000001';
  const eventId = '0190a000-0000-7000-8000-000000000002';
  it('convite: escopo consistente', () => {
    expect(inviteMemberRequestSchema.parse({ email: 'a@b.co', roleId })).toMatchObject({
      allEvents: true,
      eventIds: [],
    });
    expect(inviteMemberRequestSchema.safeParse({ email: 'a@b.co', roleId, allEvents: false }).success).toBe(
      false,
    );
    expect(
      inviteMemberRequestSchema.safeParse({ email: 'a@b.co', roleId, allEvents: false, eventIds: [eventId] })
        .success,
    ).toBe(true);
    expect(
      inviteMemberRequestSchema.safeParse({ email: 'a@b.co', roleId, allEvents: true, eventIds: [eventId] })
        .success,
    ).toBe(false);
  });

  it('troca de papel', () => {
    expect(updateMemberRequestSchema.safeParse({}).success).toBe(false);
    expect(updateMemberRequestSchema.safeParse({ roleId }).success).toBe(true);
    expect(updateMemberRequestSchema.safeParse({ eventIds: [eventId] }).success).toBe(false);
  });
});
