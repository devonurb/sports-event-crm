import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { Link, useNavigate } from 'react-router';
import { useQueryClient } from '@tanstack/react-query';
import type { z } from 'zod';
import { DPA_VERSION } from '@crm/shared-types';
import { createOrganizationRequestSchema, slugify } from '@crm/validation';
import { ACCOUNT_QUERY_KEY } from '../auth/use-account.js';
import { useApi } from '../lib/api-context.js';
import { Field, FormAlert } from '../lib/fields.js';
import { applyFieldErrors, call, problemMessage } from '../lib/problem.js';

type Input = z.input<typeof createOrganizationRequestSchema>;
type Output = z.output<typeof createOrganizationRequestSchema>;
const FIELDS = [
  'type',
  'legalName',
  'tradeName',
  'document',
  'slug',
  'contactEmail',
  'contactPhone',
  'acceptDpa',
] as const;

/** Cadastro da organização (S2-01, S2-09): PF ou PJ, documento validado, endereço e aceite do DPA. */
export function CreateOrganizationPage() {
  const client = useApi();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [failure, setFailure] = useState<string | null>(null);
  const [slugEdited, setSlugEdited] = useState(false);
  const form = useForm<Input, unknown, Output>({
    resolver: zodResolver(createOrganizationRequestSchema),
    defaultValues: {
      type: 'COMPANY',
      legalName: '',
      tradeName: '',
      document: '',
      slug: '',
      contactEmail: '',
      contactPhone: '',
      acceptDpa: false as unknown as true,
      dpaVersion: DPA_VERSION,
    },
  });
  const type = form.watch('type');

  const submit = form.handleSubmit(async (body) => {
    setFailure(null);
    try {
      const org = await call(client.POST('/api/v1/orgs', { body }));
      await queryClient.invalidateQueries({ queryKey: ACCOUNT_QUERY_KEY });
      await navigate(`/o/${org.slug}`);
    } catch (error) {
      if (!applyFieldErrors(error, form.setError, FIELDS)) setFailure(problemMessage(error));
    }
  });

  const tradeName = form.register('tradeName', {
    onChange: (e: { target: { value: string } }) => {
      if (!slugEdited) form.setValue('slug', slugify(e.target.value));
    },
  });
  const { errors, isSubmitting } = form.formState;
  return (
    <main className="page">
      <h1>Nova organização</h1>
      <p className="hint">
        A organização é quem realiza os eventos. Você será o Proprietário e poderá convidar a equipe depois.
      </p>
      <form onSubmit={submit} noValidate className="card">
        <FormAlert message={failure} />
        <fieldset className="field">
          <legend>Tipo</legend>
          <label>
            <input type="radio" value="COMPANY" {...form.register('type')} /> Pessoa jurídica (CNPJ)
          </label>
          <label>
            <input type="radio" value="INDIVIDUAL" {...form.register('type')} /> Pessoa física (CPF)
          </label>
        </fieldset>
        <Field
          id="legalName"
          label={type === 'INDIVIDUAL' ? 'Nome completo' : 'Razão social'}
          registration={form.register('legalName')}
          error={errors.legalName}
        />
        <Field
          id="document"
          label={type === 'INDIVIDUAL' ? 'CPF' : 'CNPJ'}
          inputMode={type === 'INDIVIDUAL' ? 'numeric' : 'text'}
          hint="Só para identificar a organização; fica cifrado e aparece mascarado."
          registration={form.register('document')}
          error={errors.document}
        />
        <Field
          id="tradeName"
          label="Nome de exibição"
          hint="Como atletas e equipe verão a organização."
          registration={tradeName}
          error={errors.tradeName}
        />
        <Field
          id="slug"
          label="Endereço"
          hint="Letras minúsculas, números e hífen. Aparece nos links do painel."
          registration={form.register('slug', { onChange: () => setSlugEdited(true) })}
          error={errors.slug}
        />
        <Field
          id="contactEmail"
          label="E-mail de contato"
          type="email"
          registration={form.register('contactEmail')}
          error={errors.contactEmail}
        />
        <Field
          id="contactPhone"
          label="Telefone (opcional)"
          type="tel"
          registration={form.register('contactPhone', { setValueAs: (v: string) => (v ? v : undefined) })}
          error={errors.contactPhone}
        />
        <div className="field">
          <label className="checkbox">
            <input
              type="checkbox"
              aria-invalid={!!errors.acceptDpa}
              aria-describedby={errors.acceptDpa ? 'acceptDpa-error' : undefined}
              {...form.register('acceptDpa')}
            />{' '}
            Li e aceito o Acordo de Tratamento de Dados (versão {DPA_VERSION}), como controladora dos dados
            dos participantes.
          </label>
          {errors.acceptDpa && (
            <p id="acceptDpa-error" className="field-error">
              Aceite o acordo para continuar.
            </p>
          )}
        </div>
        <div className="actions">
          <button type="submit" disabled={isSubmitting}>
            Criar organização
          </button>
          <Link to="/">Cancelar</Link>
        </div>
      </form>
    </main>
  );
}
