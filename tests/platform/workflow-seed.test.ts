/**
 * manifest → seed 生成 + 迁移一致性(蓝图 05-13 AC5:manifest = seed 单一
 * 源;手工 seed 与 manifest 冲突 → 红,未上架 missing 合法)+ 真实
 * workflows/ 资产扫描(全 manifest lint 绿、已 seed 行与迁移一致)。
 */
import { describe, expect, it } from 'vitest';
import {
  checkManifestMigrationConsistency,
  deriveRouteConstraints,
  extractSeededRows,
  manifestToSeedRows,
  seedRowsToSql,
} from '@/platform/registry/manifest-seed';
import {
  lintWorkflowManifest,
  WorkflowManifestSchema,
  type WorkflowManifest,
} from '@/shared/contracts/workflow-manifest';

const SHA = 'b'.repeat(64);

const baseManifest = (over: Record<string, unknown> = {}): WorkflowManifest =>
  WorkflowManifestSchema.parse({
    slug: 'seed-fixture',
    canonicalModelId: 'seedfix-1.0',
    capability: 'image.t2i',
    mediaType: 'image',
    inputSchema: {},
    dependencies: {
      models: [
        {
          name: 'weights.safetensors',
          source: 'hf:org/weights',
          revision: 'r1',
          sha256: SHA,
          license: 'apache-2.0',
          commercialUse: 'allowed',
        },
      ],
      customNodes: [],
    },
    runtime: { gpu: 'L4', timeoutSeconds: 600, memorySnapshot: false, maxContainers: 2 },
    benchmark: { p95LatencySeconds: null, unitCostUsdEst: null, goldenSampleRef: 'g/' },
    registry: {
      family: 'seedfix',
      displayName: 'Seed Fixture',
      capabilities: { t2i: true },
      priority: 50,
      enabled: true,
      pricing: {
        priceVersionId: 'pv0-seedfix-1.0',
        credits: 4,
        unit: 'job',
        unitCostUsdEst: 0.01,
        effectiveAtMs: 1786060800000,
      },
    },
    ...over,
  });

describe('manifestToSeedRows / seedRowsToSql', () => {
  it('三表行派生 + SQL 与 0009 先例同构(幂等 ON CONFLICT)', () => {
    const sql = seedRowsToSql(manifestToSeedRows(baseManifest()));
    expect(sql).toContain(
      `INSERT INTO canonical_model (id, family, display_name, media_type, capabilities, status) VALUES`
    );
    expect(sql).toContain(
      `('seedfix-1.0', 'seedfix', 'Seed Fixture', 'image', '{"t2i":true}', 'live')`
    );
    expect(sql).toContain(`('modal:seed-fixture', 'seedfix-1.0', 'modal', 'seed-fixture', 50, true)`);
    expect(sql).toContain(`to_timestamp(1786060800000 / 1000.0)`);
    expect(sql.match(/ON CONFLICT DO NOTHING;/g)).toHaveLength(3);
    expect(sql.match(/--> statement-breakpoint/g)).toHaveLength(2);
  });

  it('全 allowed 依赖 → route 无 constraints 列(与 0009 格式一致)', () => {
    const rows = manifestToSeedRows(baseManifest());
    expect(rows.route.constraints).toBeNull();
    expect(seedRowsToSql(rows)).toContain(
      'INSERT INTO model_provider_route (id, canonical_model_id, provider_slug, provider_model_id, priority, enabled) VALUES'
    );
  });

  it('conditional/region 依赖 → constraints.license 取最严 + geoBlock 并集(B.5 过渡承载)', () => {
    const m = baseManifest({
      dependencies: {
        models: [
          {
            name: 'ltx-2.safetensors',
            source: 'hf:Lightricks/LTX-2',
            revision: 'r1',
            sha256: SHA,
            license: 'ltx-2-community',
            commercialUse: 'conditional',
            condition: '以许可证原文为准',
            surfacedAt: '/settings/license',
          },
          {
            name: 'hunyuan.safetensors',
            source: 'hf:tencent/Hunyuan',
            revision: 'r1',
            sha256: SHA,
            license: 'tencent-hunyuan-community',
            commercialUse: 'region-restricted',
            regions: ['EU', 'UK', 'KR'],
          },
        ],
        customNodes: [],
      },
    });
    const constraints = deriveRouteConstraints(m);
    expect(constraints?.license?.commercialUse).toBe('region-restricted'); // 最严
    expect(constraints?.geoBlock).toEqual(['EU', 'KR', 'UK']); // 排序并集
    const sql = seedRowsToSql(manifestToSeedRows(m));
    expect(sql).toContain(', constraints) VALUES');
    expect(sql).toContain('"geoBlock":["EU","KR","UK"]');
  });

  it('缺 registry 节 → 拒绝生成(上架决策字段必须齐备)', () => {
    expect(() =>
      manifestToSeedRows(baseManifest({ registry: undefined }))
    ).toThrow(/registry/);
  });
});

describe('checkManifestMigrationConsistency(AC5 三态)', () => {
  const migration = seedRowsToSql(manifestToSeedRows(baseManifest()));

  it('迁移行与 manifest 一致 → matched 全量、零冲突', () => {
    const r = checkManifestMigrationConsistency(baseManifest(), [migration]);
    expect(r.ok).toBe(true);
    expect(r.matched).toHaveLength(3);
    expect(r.missing).toHaveLength(0);
  });

  it('迁移里尚无该行(未上架)→ missing 合法不判红', () => {
    const r = checkManifestMigrationConsistency(baseManifest(), ['-- empty']);
    expect(r.ok).toBe(true);
    expect(r.missing).toHaveLength(3);
  });

  it('手工 seed 与 manifest 冲突(credits 5→4 漂移)→ 红', () => {
    const drifted = migration.replace(', 4,', ', 5,');
    const r = checkManifestMigrationConsistency(baseManifest(), [drifted]);
    expect(r.ok).toBe(false);
    expect(r.conflicts.some((c) => c.includes('model_price'))).toBe(true);
  });

  it('反向漂移:迁移残留 manifest 已不声明的 constraints 列 → 红(review 修正)', () => {
    // 场景:依赖曾是 conditional(迁移行带 constraints license JSON),后改回
    // allowed(manifest 派生 constraints=null)——陈旧合规数据不得静默残留。
    const stale = migration.replace(
      'INSERT INTO model_provider_route (id, canonical_model_id, provider_slug, provider_model_id, priority, enabled) VALUES\n' +
        `  ('modal:seed-fixture', 'seedfix-1.0', 'modal', 'seed-fixture', 50, true)`,
      'INSERT INTO model_provider_route (id, canonical_model_id, provider_slug, provider_model_id, priority, enabled, constraints) VALUES\n' +
        `  ('modal:seed-fixture', 'seedfix-1.0', 'modal', 'seed-fixture', 50, true, '{"license":{"id":"ltx-2","commercialUse":"conditional"}}')`
    );
    expect(stale).not.toBe(migration); // replace 真的发生了
    const r = checkManifestMigrationConsistency(baseManifest(), [stale]);
    expect(r.ok).toBe(false);
    expect(r.conflicts.some((c) => c.includes('未声明的列 constraints'))).toBe(true);
  });

  it('提取器解析 JSON 值内逗号/引号不错位', () => {
    const rows = extractSeededRows(migration);
    const cm = rows.find((r) => r.table === 'canonical_model');
    expect(cm?.vals).toHaveLength(6);
    expect(cm?.vals[4]).toBe(`'{"t2i":true}'`);
  });
});
