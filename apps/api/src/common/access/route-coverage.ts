import type { INestApplication } from '@nestjs/common';
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { DiscoveryService, MetadataScanner, Reflector } from '@nestjs/core';
import type { PermissionKey } from '@crm/shared-types';
import { AUTHENTICATED, IS_PUBLIC, ORG_MEMBER, REQUIRED_PERMISSION } from './access.decorators';

export interface UndeclaredRoute {
  controller: string;
  handler: string;
}

/**
 * Lista rotas sem `@Public()`, `@Authenticated()`, `@RequirePermission()` nem `@OrgMember()` (RBAC §11, teste de cobertura).
 * O guard global já nega essas rotas em tempo de execução; este teste impede que elas cheguem ao `main`.
 */
export function findUndeclaredRoutes(app: INestApplication): UndeclaredRoute[] {
  const discovery = app.get(DiscoveryService);
  const scanner = app.get(MetadataScanner);
  const reflector = app.get(Reflector);
  const missing: UndeclaredRoute[] = [];

  for (const wrapper of discovery.getControllers()) {
    const instance = wrapper.instance as object | undefined;
    if (!instance) continue;
    const prototype = Object.getPrototypeOf(instance) as object;
    const controllerClass = wrapper.metatype as new (...args: never[]) => unknown;

    for (const name of scanner.getAllMethodNames(prototype)) {
      const handler = (prototype as Record<string, unknown>)[name] as (...args: unknown[]) => unknown;
      const isRoute =
        Reflect.getMetadata(METHOD_METADATA, handler) !== undefined &&
        Reflect.getMetadata(PATH_METADATA, handler) !== undefined;
      if (!isRoute) continue;
      const targets = [handler, controllerClass];
      const declared =
        reflector.getAllAndOverride(IS_PUBLIC, targets) ||
        reflector.getAllAndOverride(AUTHENTICATED, targets) ||
        reflector.getAllAndOverride(REQUIRED_PERMISSION, targets) ||
        reflector.getAllAndOverride(ORG_MEMBER, targets);
      if (!declared) missing.push({ controller: controllerClass.name, handler: name });
    }
  }
  return missing;
}

export interface OrganizationRoute {
  method: string;
  /** Caminho sem o prefixo global, com parâmetros (`/orgs/:orgSlug/members/:membershipId`). */
  path: string;
  /** Permissão exigida; `null` = só membership ativa (`@OrgMember`). */
  permission: PermissionKey | null;
  controller: string;
  handler: string;
}

const METHOD_NAMES = ['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'ALL', 'OPTIONS', 'HEAD', 'SEARCH'];

/**
 * Rotas de organização (com `@RequirePermission` ou `@OrgMember`), para gerar os testes de matriz e de acesso
 * cruzado (RBAC §11): uma rota nova entra nos testes sem ninguém lembrar de acrescentá-la.
 */
export function listOrganizationRoutes(app: INestApplication): OrganizationRoute[] {
  const discovery = app.get(DiscoveryService);
  const scanner = app.get(MetadataScanner);
  const reflector = app.get(Reflector);
  const routes: OrganizationRoute[] = [];
  for (const wrapper of discovery.getControllers()) {
    const instance = wrapper.instance as object | undefined;
    if (!instance) continue;
    const prototype = Object.getPrototypeOf(instance) as object;
    const controllerClass = wrapper.metatype as new (...args: never[]) => unknown;
    const base = String(Reflect.getMetadata(PATH_METADATA, controllerClass) ?? '');
    for (const name of scanner.getAllMethodNames(prototype)) {
      const handler = (prototype as Record<string, unknown>)[name] as (...args: unknown[]) => unknown;
      const method = Reflect.getMetadata(METHOD_METADATA, handler) as number | undefined;
      const sub = Reflect.getMetadata(PATH_METADATA, handler) as string | undefined;
      if (method === undefined || sub === undefined) continue;
      const targets = [handler, controllerClass];
      const requirement = reflector.getAllAndOverride<{ permission: PermissionKey } | undefined>(
        REQUIRED_PERMISSION,
        targets,
      );
      const member = reflector.getAllAndOverride<boolean | undefined>(ORG_MEMBER, targets);
      if (!requirement && !member) continue;
      const path = `/${[base, sub]
        .map((p) => p.replace(/^\/|\/$/g, ''))
        .filter(Boolean)
        .join('/')}`;
      routes.push({
        method: METHOD_NAMES[method]!,
        path,
        permission: requirement?.permission ?? null,
        controller: controllerClass.name,
        handler: name,
      });
    }
  }
  return routes;
}
