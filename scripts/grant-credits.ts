/**
 * 给用户发放积分(运营/测试用)。
 *
 * 走 `grantCreditsForUser` 而不是手写 INSERT:那个函数负责把一行 grant 记录
 * 的**全部**字段填对(transaction_no / status / remaining_credits / expires_at
 * / scene),而消费侧的 FIFO 队列正是按这些列选行的。手写 SQL 漏一列不会当场
 * 报错,只会让这批积分在扣费时被静默跳过 —— 用户看得到余额却花不掉。
 *
 * ## 默认不写库
 *
 * 这个脚本凭空造钱。没有确认闸的话,一次误跑(或者复制粘贴时多敲一个回车)
 * 就是一笔无中生有的账,而 credit 表是money-safe 对账的输入。所以默认只打印
 * 计划,`--confirm` 才真发。
 *
 * ## 用法
 *
 *   # 看一眼要做什么(不写库)
 *   pnpm credits:grant --email=admin@example.com --credits=10000
 *
 *   # 真发
 *   pnpm credits:grant --email=admin@example.com --credits=10000 --confirm
 *
 *   # 带有效期(缺省 = 永不过期)
 *   pnpm credits:grant --email=… --credits=500 --valid-days=30 --confirm
 *
 * ⚠️ 通过 `scripts/with-env.ts` 读 env —— 默认 `.env`,那是**生产 Supabase**。
 * 发之前先看清打印出来的用户邮箱是不是你要的那一个。
 */
import { eq } from 'drizzle-orm';

import { db } from '@/core/db';
import { user as userTable } from '@/config/db/schema';
import {
  getRemainingCredits,
  grantCreditsForUser,
} from '@/shared/models/credit';

function arg(name: string): string | undefined {
  const found = process.argv.slice(2).find((a) => a.startsWith(`--${name}=`));
  return found?.slice(name.length + 3);
}
const flag = (name: string) => process.argv.slice(2).includes(`--${name}`);

async function main() {
  const email = arg('email');
  const userId = arg('user-id');
  const creditsRaw = arg('credits');
  const validDaysRaw = arg('valid-days');
  const description = arg('description') ?? 'admin grant';

  if ((!email && !userId) || !creditsRaw) {
    console.error('❌ 缺参数:需要 --email(或 --user-id)与 --credits\n');
    console.log('用法:');
    console.log(
      '  pnpm credits:grant --email=admin@example.com --credits=10000'
    );
    console.log('  加 --confirm 才真发;缺省只打印计划,不写库。');
    process.exit(1);
  }

  const credits = Number(creditsRaw);
  if (!Number.isInteger(credits) || credits <= 0) {
    console.error(`❌ --credits 必须是正整数,收到:${creditsRaw}`);
    process.exit(1);
  }

  const validDays = validDaysRaw ? Number(validDaysRaw) : undefined;
  if (validDaysRaw && (!Number.isInteger(validDays) || validDays! <= 0)) {
    console.error(`❌ --valid-days 必须是正整数,收到:${validDaysRaw}`);
    process.exit(1);
  }

  const [target] = await db()
    .select()
    .from(userTable)
    .where(email ? eq(userTable.email, email) : eq(userTable.id, userId!));

  if (!target) {
    console.error(`❌ 找不到用户:${email ?? userId}`);
    process.exit(1);
  }

  const before = await getRemainingCredits(target.id);

  console.log('');
  console.log(`  用户    ${target.name ?? '(无名)'} <${target.email}>`);
  console.log(`  当前余额 ${before}`);
  console.log(`  本次发放 +${credits}`);
  console.log(`  发放后   ${before + credits}`);
  console.log(`  有效期   ${validDays ? `${validDays} 天` : '永不过期'}`);
  console.log(`  备注    ${description}`);
  console.log('');

  if (!flag('confirm')) {
    console.log('🟡 dry-run:什么都没写。确认无误后加 --confirm 重跑。');
    return;
  }

  await grantCreditsForUser({
    user: target as Parameters<typeof grantCreditsForUser>[0]['user'],
    credits,
    ...(validDays ? { validDays } : {}),
    description,
  });

  // 复查而不是相信入参:发放后的真实余额来自同一条 FIFO 查询,
  // 与用户在顶栏看到的数字同源。
  const after = await getRemainingCredits(target.id);
  console.log(`✅ 已发放。余额 ${before} → ${after}`);
  if (after !== before + credits) {
    console.warn(
      `⚠️ 余额变化与预期不符(预期 ${before + credits}),请查 credit 表。`
    );
  }
}

main()
  .then(() => process.exit(0))
  .catch((error) => {
    console.error('\n❌ 发放失败:', error);
    process.exit(1);
  });
