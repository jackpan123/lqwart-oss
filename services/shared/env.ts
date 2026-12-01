/**
 * 环境变量读取工具(W1 B 轨)。
 * services/shared/ 是 platform-api 与 platform-worker 的公共地盘;
 * src/ 归 Next 应用与内核,服务侧公共代码一律放这里。
 */

/** 读取正整数型 env;缺省或非法(NaN/<=0)时回退默认值。 */
export function intFromEnv(name: string, fallback: number): number {
  const raw = process.env[name];
  if (!raw) return fallback;
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

/** Cloud Run 注入 PORT(默认 8080);本地起服务用 PORT=xxxx 覆盖。 */
export function portFromEnv(): number {
  return intFromEnv('PORT', 8080);
}

/** Cloud Run 注入的 revision 名;本地运行时为 'local'。 */
export function revision(): string {
  return process.env.K_REVISION ?? 'local';
}

/**
 * 本进程跑的是哪一版代码。由部署面注入(cloudbuild.yaml 的
 * `--update-env-vars`,值来自 scripts/release/fingerprint.mjs)。
 *
 * 没注入时是字面量 `'unknown'` —— 这两个诊断字段**永远在**,只是可能答
 * 「不知道」。少一个字段会让「对版本」这件事静悄悄地办不成;答 unknown 则当场
 * 就能看出来「这个 revision 根本没拿到注入值」。
 */
export function releaseSha(): string {
  return process.env.RELEASE_SHA ?? 'unknown';
}

/**
 * 本进程**期望**的那批迁移的指纹(构建期由 fingerprint.mjs 按 _journal.json
 * 算出)。跟库里 migrate 那一步写下的标记一对,就知道代码与迁移有没有错位
 * —— 对版逻辑在 src/platform/runtime/release-status.ts。
 */
export function migrationJournalHash(): string {
  return process.env.MIGRATION_JOURNAL_HASH ?? 'unknown';
}
