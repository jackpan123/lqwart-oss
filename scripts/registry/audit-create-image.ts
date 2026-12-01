#!/usr/bin/env node
import { matchingCapabilityRoutes } from '@/platform/registry/capability-routes';
import { and, eq } from 'drizzle-orm';

import { closeDb, db } from '@/core/db';
import { canonicalModel, modelProviderRoute } from '@/config/db/schema';

type AuditModel = {
  id: string;
  capabilities: string | null;
};

type AuditRoute = {
  id: string;
  canonicalModelId: string;
  constraints: string | null;
};

function parseCapabilities(raw: string | null): Record<string, unknown> {
  if (!raw) return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    return parsed && typeof parsed === 'object'
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

async function main(): Promise<void> {
  const database = db();
  const [models, routes] = (await Promise.all([
    database
      .select({
        id: canonicalModel.id,
        capabilities: canonicalModel.capabilities,
      })
      .from(canonicalModel)
      .where(
        and(
          eq(canonicalModel.mediaType, 'image'),
          eq(canonicalModel.status, 'live')
        )
      ),
    database
      .select({
        id: modelProviderRoute.id,
        canonicalModelId: modelProviderRoute.canonicalModelId,
        constraints: modelProviderRoute.constraints,
      })
      .from(modelProviderRoute)
      .where(eq(modelProviderRoute.enabled, true)),
  ])) as [AuditModel[], AuditRoute[]];

  const routesByModel = new Map<string, AuditRoute[]>();
  for (const route of routes) {
    const group = routesByModel.get(route.canonicalModelId) ?? [];
    group.push(route);
    routesByModel.set(route.canonicalModelId, group);
  }

  const violations: string[] = [];
  for (const model of models) {
    const capabilities = parseCapabilities(model.capabilities);
    if (capabilities.validation_only === true) continue;
    for (const lane of ['t2i', 'i2i'] as const) {
      if (capabilities[lane] !== true) continue;
      const matches = matchingCapabilityRoutes(
        routesByModel.get(model.id) ?? [],
        `image.${lane}`
      );
      if (matches.length !== 1) {
        violations.push(
          `${model.id}:${lane}: expected 1 enabled route, got ${matches.length} [${matches
            .map((route) => route.id)
            .join(',')}]`
        );
      }
    }
  }

  if (violations.length > 0) {
    for (const violation of violations) console.error(violation);
    process.exitCode = 1;
    return;
  }

  console.log(`create-image route audit passed (${models.length} models)`);
}

main()
  .catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await closeDb();
  });
