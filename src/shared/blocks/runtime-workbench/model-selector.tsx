'use client';

/**
 * 暗发布面的**模型清单**。
 *
 * 单独一个文件、并且由外壳用 `next/dynamic({ssr:false})` 在**点开之后**才装 ——
 * 那省下的是**这段渲染代码**的下载,**不是**清单数据:`snapshot.models`(每条
 * 都带着兼容度、拦截原因、现行价)由 RSC 入口整份传给外壳,首屏的 Flight 载荷
 * 里一定已经有它了。所以别把这条懒加载当成一层遮蔽 —— 这一面能不能被打开,
 * 唯一的把关是那道灰度闸(它决定这份快照会不会被投影出来),不是这里。
 *
 * 只列 `previewable` 的模型。快照里那些 previewable=false 的行是**服务端诊断
 * 用的**(投影器要靠它们回答「为什么没上架」),不是给浏览器摆的:一条摆出来
 * 就是一条点了必被拒的模型。
 *
 * 判定**结果**可以露(能不能点、为什么不能),判定**依据**里属于供给侧的那半
 * (供应商、路由 id)在快照契约那一层就已经不存在了 —— 这里没有第二次把关的
 * 机会,也不需要。
 */
import type { RuntimeCatalogModel } from '@/shared/contracts/runtime-catalog';
import { cn } from '@/shared/lib/utils';

export interface RuntimeModelSelectorProps {
  models: RuntimeCatalogModel[];
  activeModelId: string;
  onSelect: (modelId: string) => void;
}

/** 拦截原因 → 一句人话。认不出来的原因码**原样显示**(它就是诊断信息本身)。 */
const BLOCK_REASON_TEXT: Record<string, string> = {
  MODEL_NOT_FOUND: 'not in the registry',
  MODEL_NOT_LIVE: 'not live',
  CAPABILITY_UNSUPPORTED: 'capability unsupported',
  NO_ACTIVE_PRICE: 'no active price',
  NO_ENABLED_ROUTE: 'no enabled route',
  AMBIGUOUS_ENABLED_ROUTES: 'ambiguous routes',
  DEFINITION_INCOMPATIBLE: 'definition not runnable yet',
};

const reasonText = (reason: string): string =>
  Object.prototype.hasOwnProperty.call(BLOCK_REASON_TEXT, reason)
    ? BLOCK_REASON_TEXT[reason]!
    : reason;

export function RuntimeModelSelector({
  models,
  activeModelId,
  onSelect,
}: RuntimeModelSelectorProps) {
  const previewable = models.filter((model) => model.previewable);

  return (
    <div
      data-model-selector="shadow"
      role="listbox"
      aria-label="Shadow preview models"
      className="flex flex-col gap-1 rounded-xl border border-white/10 bg-[#181a1b] p-1"
    >
      {previewable.length === 0 ? (
        <p className="px-3 py-2 text-xs text-white/40">
          No models are available in the shadow preview.
        </p>
      ) : (
        previewable.map((model) => {
          const active = model.modelId === activeModelId;
          return (
            <button
              key={model.modelId}
              type="button"
              role="option"
              aria-selected={active}
              data-model-option={model.modelId}
              data-compatibility={model.compatibility}
              onClick={() => onSelect(model.modelId)}
              className={cn(
                'flex flex-col items-start gap-0.5 rounded-lg px-3 py-2 text-left transition-colors',
                active ? 'bg-white/[0.10]' : 'hover:bg-white/[0.06]'
              )}
            >
              <span className="flex w-full items-center justify-between gap-2">
                <span className="text-sm text-white/90">
                  {model.displayName}
                </span>
                <span
                  data-model-badge={model.compatibility}
                  className="rounded-full bg-white/[0.08] px-2 py-0.5 text-[10px] uppercase tracking-wide text-white/50"
                >
                  {model.compatibility}
                </span>
              </span>

              <span className="text-[11px] text-white/40">
                {model.activePrice
                  ? `${model.activePrice.credits} credits / ${model.activePrice.unit}`
                  : 'no active price'}
                {model.selectable ? '' : ' · preview only'}
              </span>

              {model.blockReasons.length > 0 && (
                <span
                  data-block-reasons={model.blockReasons.join(',')}
                  className="text-[11px] text-amber-200/60"
                >
                  {model.blockReasons.map(reasonText).join(' · ')}
                </span>
              )}
            </button>
          );
        })
      )}
    </div>
  );
}

export default RuntimeModelSelector;
