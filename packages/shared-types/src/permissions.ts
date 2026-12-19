/**
 * Catálogo de permissões (RBAC §3). Fonte única: a API verifica estas chaves, a migração sincroniza a tabela
 * `permissions` a partir daqui (teste de integração confere) e a interface usa os rótulos.
 * Remover uma permissão exige migração que a retire dos papéis personalizados (RBAC §3).
 */

export type PermissionScope = 'ORGANIZATION' | 'EVENT';
export type PermissionSensitivity = 'LOW' | 'MEDIUM' | 'HIGH';

export interface PermissionDefinition {
  key: string;
  scope: PermissionScope;
  sensitivity: PermissionSensitivity;
  /** Exige MFA verificado há ≤ 10 min (step-up, RBAC §6). */
  requiresMfa: boolean;
  group: PermissionGroup;
  description: string;
}

export type PermissionGroup =
  'organization' | 'events' | 'registrations' | 'finance' | 'operations' | 'communication';

export const PERMISSION_GROUP_LABELS: Record<PermissionGroup, string> = {
  organization: 'Organização e equipe',
  events: 'Eventos e estrutura esportiva',
  registrations: 'Inscrições e participantes',
  finance: 'Financeiro',
  operations: 'Operação do evento',
  communication: 'Comunicação e atendimento',
};

const ORG = 'ORGANIZATION' as const;
const EVENT = 'EVENT' as const;
const p = <const K extends string>(
  group: PermissionGroup,
  key: K,
  scope: PermissionScope,
  sensitivity: PermissionSensitivity,
  requiresMfa: boolean,
  description: string,
) => ({ key, scope, sensitivity, requiresMfa, group, description }) as const;

export const PERMISSIONS = [
  // 3.1 Organização e equipe
  p('organization', 'organization.read', ORG, 'LOW', false, 'Ver dados da organização'),
  p('organization', 'organization.update', ORG, 'MEDIUM', false, 'Editar dados, logotipo, endereço'),
  p(
    'organization',
    'organization.update_payout_account',
    ORG,
    'HIGH',
    true,
    'Alterar conta de recebimento de repasses',
  ),
  p('organization', 'members.read', ORG, 'LOW', false, 'Listar membros e papéis'),
  p('organization', 'members.invite', ORG, 'MEDIUM', false, 'Convidar membros'),
  p(
    'organization',
    'members.update_role',
    ORG,
    'HIGH',
    true,
    'Trocar papel ou escopo de eventos de um membro',
  ),
  p('organization', 'members.revoke', ORG, 'MEDIUM', true, 'Revogar acesso de um membro'),
  p('organization', 'roles.manage', ORG, 'HIGH', true, 'Criar, editar e excluir papéis personalizados'),
  p('organization', 'audit.read', ORG, 'MEDIUM', false, 'Ver trilha de auditoria'),
  p(
    'organization',
    'settings.privacy',
    ORG,
    'HIGH',
    true,
    'Políticas de retenção, documentos da organização',
  ),
  // 3.2 Eventos e estrutura esportiva
  p('events', 'events.create', ORG, 'MEDIUM', false, 'Criar e duplicar eventos'),
  p('events', 'events.read', EVENT, 'LOW', false, 'Ver configuração do evento, inclusive rascunhos'),
  p(
    'events',
    'events.update',
    EVENT,
    'MEDIUM',
    false,
    'Editar dados, estrutura esportiva, campos, documentos',
  ),
  p('events', 'events.publish', EVENT, 'MEDIUM', false, 'Publicar, pausar e retomar inscrições'),
  p('events', 'events.cancel', EVENT, 'HIGH', true, 'Cancelar evento (reembolso em massa)'),
  p('events', 'pricing.manage', EVENT, 'MEDIUM', false, 'Lotes, preços e taxa de serviço repassada'),
  p('events', 'coupons.manage', EVENT, 'MEDIUM', false, 'Criar, editar e desativar cupons'),
  p('events', 'courtesies.issue', EVENT, 'MEDIUM', false, 'Emitir cortesias'),
  // 3.3 Inscrições e participantes
  p('registrations', 'registrations.read', EVENT, 'MEDIUM', false, 'Listar e ver inscrições'),
  p('registrations', 'registrations.create_manual', EVENT, 'MEDIUM', false, 'Inscrição manual e importação'),
  p('registrations', 'registrations.change_category', EVENT, 'MEDIUM', false, 'Trocar divisão ou categoria'),
  p('registrations', 'registrations.transfer', EVENT, 'MEDIUM', false, 'Transferir titularidade'),
  p('registrations', 'registrations.cancel', EVENT, 'MEDIUM', false, 'Cancelar inscrição'),
  p('registrations', 'registrations.reclassify', EVENT, 'MEDIUM', false, 'Reclassificar inscritos'),
  p('registrations', 'participants.read_contact', EVENT, 'MEDIUM', false, 'Ver e-mail e telefone'),
  p('registrations', 'participants.read_document', EVENT, 'MEDIUM', false, 'Ver documento sem máscara'),
  p('registrations', 'participants.read_sensitive', EVENT, 'HIGH', false, 'Ver respostas sensíveis'),
  p('registrations', 'participants.read_health', EVENT, 'HIGH', true, 'Ver dados e documentos de saúde'),
  p(
    'registrations',
    'participants.update',
    EVENT,
    'MEDIUM',
    false,
    'Corrigir dados cadastrais do participante',
  ),
  p('registrations', 'participants.export', EVENT, 'HIGH', true, 'Exportar lista de participantes'),
  // 3.4 Financeiro
  p('finance', 'finance.read_event', EVENT, 'MEDIUM', false, 'Painel financeiro do evento'),
  p('finance', 'finance.read_org', ORG, 'MEDIUM', false, 'Painel consolidado, extrato e repasses'),
  p('finance', 'finance.export', ORG, 'MEDIUM', true, 'Exportar extrato'),
  p('finance', 'orders.read', EVENT, 'MEDIUM', false, 'Ver pedidos e pagamentos'),
  p('finance', 'refunds.request', EVENT, 'MEDIUM', false, 'Solicitar reembolso'),
  p('finance', 'refunds.approve', EVENT, 'HIGH', true, 'Aprovar e executar reembolso'),
  p('finance', 'payouts.manage', ORG, 'HIGH', true, 'Registrar e conciliar repasses'),
  // 3.5 Operação do evento
  p('operations', 'checkin.perform', EVENT, 'LOW', false, 'Credenciar participantes'),
  p('operations', 'checkin.undo', EVENT, 'MEDIUM', false, 'Desfazer um check-in'),
  p('operations', 'bibs.manage', EVENT, 'MEDIUM', false, 'Faixas e números de peito'),
  p('operations', 'results.manage', EVENT, 'MEDIUM', false, 'Importar, corrigir e publicar resultados'),
  // 3.6 Comunicação e atendimento
  p(
    'communication',
    'communications.send_operational',
    EVENT,
    'MEDIUM',
    false,
    'Enviar aviso operacional aos inscritos',
  ),
  p('communication', 'communications.send_marketing', ORG, 'MEDIUM', false, 'Campanhas para quem consentiu'),
  p('communication', 'support.manage', EVENT, 'MEDIUM', false, 'Chamados e solicitações dos atletas'),
  p('communication', 'privacy_requests.manage', ORG, 'HIGH', true, 'Atender solicitações de titulares'),
] as const satisfies readonly PermissionDefinition[];

export type PermissionKey = (typeof PERMISSIONS)[number]['key'];

export const PERMISSION_KEYS: readonly PermissionKey[] = PERMISSIONS.map((d) => d.key);

const BY_KEY = new Map<string, PermissionDefinition>(PERMISSIONS.map((d) => [d.key, d]));

export function isPermissionKey(value: string): value is PermissionKey {
  return BY_KEY.has(value);
}

export function permissionDefinition(key: PermissionKey): PermissionDefinition {
  return BY_KEY.get(key)!;
}
