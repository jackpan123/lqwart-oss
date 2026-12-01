import { respData, respErr } from '@/shared/lib/resp';
import {
  mark,
  record,
  runWithTiming,
  withServerTiming,
} from '@/shared/lib/server-timing';
import { getHeldCredits, getRemainingCredits } from '@/shared/models/credit';
import { getActiveOwner } from '@/shared/models/user';

export async function POST(req: Request) {
  const start = performance.now();
  return runWithTiming(async () => {
    try {
      return withServerTiming(await handle(start));
    } catch (e) {
      console.log('get user credits failed:', e);
      record('total', performance.now() - start);
      return withServerTiming(respErr('get user credits failed'));
    }
  });
}

async function handle(start: number) {
  {
    // 团队工作区第二期:按当前主体(Personal = 本人,工作区 = 组织池)出三口径。
    const owner = await getActiveOwner();
    if (!owner) {
      record('total', performance.now() - start);
      return respErr('no auth, please sign in');
    }

    // 三口径下发。
    // 旧键 remainingCredits 保留，但语义升级为 available（balance − held）：
    // H-day 切换前 D1 无 reservation 写入方，held 恒 0，数值与旧口径一致，
    // 既有消费方零改动兼容；切换后 held>0 时旧键自动收紧为「可用」口径。
    // 拆开只为分段计时。
    const [balanceCredits, heldCredits] = await Promise.all([
      mark('balance', () => getRemainingCredits(owner)),
      mark('held', () => getHeldCredits(owner)),
    ]);
    const availableCredits = balanceCredits - heldCredits;

    record('total', performance.now() - start);
    return respData({
      remainingCredits: availableCredits,
      balanceCredits,
      heldCredits,
      availableCredits,
    });
  }
}
