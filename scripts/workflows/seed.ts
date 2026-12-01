/**
 * Workflow manifest → registry seed SQL 生成 CLI(蓝图 05-13 B.9 T1)。
 *
 * 从 workflows/{slug}/manifest.yaml 的 registry 节生成三表 idempotent
 * INSERT(格式与 0009 先例同构),stdout 输出——新上架时把输出落成
 * drizzle 迁移文件,manifest 保持单一源(AC5:后续手改迁移会被
 * workflows:lint 判红)。生成前先过 license 门禁:非白名单权重不产 seed。
 *
 * 用法:pnpm workflows:seed <slug>
 */
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { parse as parseYaml } from 'yaml';
import {
  manifestToSeedRows,
  seedRowsToSql,
} from '@/platform/registry/manifest-seed';
import { lintWorkflowManifest } from '@/shared/contracts/workflow-manifest';

(async () => {
  const slug = process.argv[2];
  if (!slug) {
    console.error('用法:pnpm workflows:seed <slug>');
    process.exit(1);
  }

  const path = resolve('workflows', slug, 'manifest.yaml');
  const raw = parseYaml(await readFile(path, 'utf8'));

  const lint = lintWorkflowManifest(raw);
  if (!lint.ok || !lint.manifest) {
    console.error(`✗ ${slug} license/schema lint 未过,拒绝生成 seed:`);
    for (const v of lint.violations) console.error(`    ${v}`);
    process.exit(1);
  }

  console.log(seedRowsToSql(manifestToSeedRows(lint.manifest)));
})();
