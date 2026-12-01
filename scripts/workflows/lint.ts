/**
 * Workflow manifest lint CLI(蓝图 05-13 B.5 LicenseLintGate + AC5 一致性)。
 *
 * 扫 workflows/*\/manifest.yaml:① zod schema + license 门禁(红线/条款/
 * 漂移);② registry 节与 migrations_postgres 已 seed 行的一致性(冲突即红,
 * 未上架 missing 合法)。任一 violation → 退出码 1(CI 阻断 merge,门序在
 * modal deploy 之前——非白名单权重永不被部署)。
 *
 * 用法:pnpm workflows:lint [slug]
 */
import { readdir, readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { parse as parseYaml } from 'yaml';
import {
  checkManifestMigrationConsistency,
} from '@/platform/registry/manifest-seed';
import {
  type ApiGraph,
  checkWorkflowGraphs,
  type UiGraph,
} from '@/platform/registry/workflow-graph';
import { lintWorkflowManifest } from '@/shared/contracts/workflow-manifest';

const WORKFLOWS_DIR = resolve('workflows');
const MIGRATIONS_DIR = resolve('src/config/db/migrations_postgres');

(async () => {
  const only = process.argv[2];
  const slugs = (await readdir(WORKFLOWS_DIR, { withFileTypes: true }))
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
    .filter((name) => !only || name === only);

  if (slugs.length === 0) {
    console.error(`workflows/ 下无${only ? ` ${only}` : ''}目录`);
    process.exit(1);
  }

  const migrationSqls = await Promise.all(
    (await readdir(MIGRATIONS_DIR))
      .filter((f) => f.endsWith('.sql'))
      .sort()
      .map((f) => readFile(join(MIGRATIONS_DIR, f), 'utf8'))
  );

  let failed = false;
  for (const slug of slugs) {
    const path = join(WORKFLOWS_DIR, slug, 'manifest.yaml');
    let raw: unknown;
    try {
      raw = parseYaml(await readFile(path, 'utf8'));
    } catch (e) {
      console.error(`✗ ${slug}: manifest.yaml 读取/解析失败:${e}`);
      failed = true;
      continue;
    }

    const lint = lintWorkflowManifest(raw);
    if (!lint.ok || !lint.manifest) {
      failed = true;
      console.error(`✗ ${slug}: license/schema lint ${lint.violations.length} 条`);
      for (const v of lint.violations) console.error(`    ${v}`);
      continue;
    }

    // precision.evidenceRef 落地检查:契约层是零 IO 的,只能校验声明完整性,
    // 「证据文件真的在」必须在这里查 —— 否则填个不存在的路径就能骗过门禁。
    if (lint.manifest.precision) {
      const ref = lint.manifest.precision.evidenceRef;
      try {
        await readFile(resolve(ref), 'utf8');
      } catch {
        failed = true;
        console.error(`✗ ${slug}: precision.evidenceRef 指向的文件不存在:${ref}`);
        continue;
      }
    }

    // workflow_api.json ↔ workflow.json ↔ manifest 结构一致性(runbook §4.3)
    try {
      const apiGraph = JSON.parse(
        await readFile(join(WORKFLOWS_DIR, slug, 'workflow_api.json'), 'utf8')
      ) as ApiGraph;
      const uiGraph = JSON.parse(
        await readFile(join(WORKFLOWS_DIR, slug, 'workflow.json'), 'utf8')
      ) as UiGraph;
      const graphs = checkWorkflowGraphs(lint.manifest, apiGraph, uiGraph);
      if (!graphs.ok) {
        failed = true;
        console.error(`✗ ${slug}: workflow 图一致性 ${graphs.violations.length} 条`);
        for (const v of graphs.violations) console.error(`    ${v}`);
        continue;
      }
    } catch (e) {
      failed = true;
      console.error(`✗ ${slug}: workflow(.api).json 读取失败:${e}`);
      continue;
    }

    if (lint.manifest.registry) {
      const consistency = checkManifestMigrationConsistency(
        lint.manifest,
        migrationSqls
      );
      if (!consistency.ok) {
        failed = true;
        console.error(`✗ ${slug}: manifest 与迁移 seed 冲突(AC5)`);
        for (const c of consistency.conflicts) console.error(`    ${c}`);
        continue;
      }
      console.log(
        `✓ ${slug}: lint 绿;seed 一致(matched=${consistency.matched.length}, 未上架=${consistency.missing.length})`
      );
    } else {
      console.log(`✓ ${slug}: lint 绿(无 registry 节,不参与 seed 校验)`);
    }
  }

  process.exit(failed ? 1 : 0);
})();
