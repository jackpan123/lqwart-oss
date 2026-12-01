/**
 * `/api/version` —— Worker 那一面的「你是哪一版」。
 *
 * 四条部署面各自独立上线(CF Workers Builds 的前端、Cloud Build 的两个 Cloud Run
 * 镜像、Supabase 的迁移),错位时**不报错**,只表现为某条路由偶发 500 或某个字段
 * 永远是空的。两个后端面把版本报在自己的探针上(services/shared/env.ts),这条
 * 路由是前端面的那一个。
 *
 * ## 只能有这四个键
 *
 * 它**公网无鉴权**(运维要能直接在浏览器里打开对版本),所以约束不是「返回什么
 * 有用」,而是「只能返回这些」:service / releaseSha / migrationJournalHash /
 * definitionVersion。探针类接口最容易被顺手加字段(「顺便把 flag 也报出来吧」),
 * 而 flag 名单、灰度名单、供应商配没配,全都是暗发布期不该对公网讲的东西。
 * tests/app/version-route.test.ts 按**精确键集**钉着这一点。
 *
 * ## 两个值从哪来
 *
 * 构建期注入:next.config.mjs 的 `env` 把 fingerprint.mjs 算出的两个值内联进
 * 服务端产物。**没有 `NEXT_PUBLIC_` 前缀** —— 那会把它们一并塞进客户端包,而
 * 这里要的只是服务端能答得出来。没注入时是字面量 `unknown`:一个诊断字段不该
 * 把页面弄崩。
 *
 * `no-store` 不是洁癖:一条被边缘缓存住的版本号会在下一次部署后继续报旧版,
 * 而这正是它唯一要回答的问题(#115 的前科:500 被钉在边缘 4 小时)。
 */
import artifact from '@/config/definitions/generated/pilot-v1.client.json';
import type { CompiledClientArtifact } from '@/shared/contracts/tool-definition';

/** 版本探针不许被预渲染成一张静态页。 */
export const dynamic = 'force-dynamic';

const DEFINITION_VERSION = (artifact as unknown as CompiledClientArtifact)
  .definitionVersion;

export function GET(): Response {
  return Response.json(
    {
      service: 'web',
      releaseSha: process.env.LQWART_RELEASE_SHA ?? 'unknown',
      migrationJournalHash:
        process.env.LQWART_MIGRATION_JOURNAL_HASH ?? 'unknown',
      definitionVersion: DEFINITION_VERSION,
    },
    { headers: { 'Cache-Control': 'no-store' } }
  );
}
