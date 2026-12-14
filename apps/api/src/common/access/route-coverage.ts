import type { INestApplication } from '@nestjs/common';
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { DiscoveryService, MetadataScanner, Reflector } from '@nestjs/core';
import { AUTHENTICATED, IS_PUBLIC, REQUIRED_PERMISSION } from './access.decorators';

export interface UndeclaredRoute {
  controller: string;
  handler: string;
}

/**
 * Lista rotas sem `@Public()`, `@Authenticated()` nem `@RequirePermission()` (RBAC §11, teste de cobertura).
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
        reflector.getAllAndOverride(REQUIRED_PERMISSION, targets);
      if (!declared) missing.push({ controller: controllerClass.name, handler: name });
    }
  }
  return missing;
}
