'use client';

import type { ReactNode } from 'react';
import Image from 'next/image';

import { OriMascot } from '@/shared/blocks/ori/ori-mascot';
import { showcaseMediaUrl } from '@/shared/lib/demo-media';

/**
 * 76px 图 + 28px 渐变标题 + 一句灰描述 + 可选动作)。
 *
 * ## 五种实例收在一个组件里,靠 `kind` 分流
 *
 * 拆成五个组件的话,
 * 每个 `kind` 要哪些回调在类型上写死(判别联合),装配层漏传一个回调编译期就红,
 * 不会上线一颗点了没反应的按钮。
 *
 * | kind | 何时 | 动作 |
 * |---|---|---|
 * | `library-empty` | 库里一条都没有(任何作用域、无筛选) | 无 |
 * | `nothing-from-chat` | Current chat + 聊天页 + 这个会话还没产物 | 描述里的 All Creations 链 |
 * | `no-matches-in-chat` | Current chat + 有筛选但筛空 | `Clear filters`(留在 Current chat) |
 * | `no-chat-open` | Current chat + **非**聊天页 | `Start a new chat` + All Creations 链 |
 * | `load-failed` | 首屏读取失败、什么都没画出来 | `Try again` |
 *
 * ## 图为什么两种
 *
 * `no-chat-open` 使用共享 OriMascot,其当前240px原件已按展示性资源方针转存
 * 旧面板的尺寸不代表当前 Creations 的验收目标。
 *
 * ## 为什么盖满而不是居中一小块
 *
 * 2026-09-02 资产面板采用 `size-full` + 半透明底 + 13px 背景模糊:「盖在网格
 * 位置上的一层」,右栏在飞的占位格 / 旧网格淡出时它压在上面才不穿帮。上下两道
 * 渐隐是同一个意图的延伸 —— 让这层的边缘化进面板底色,而不是一块硬边的卡。
 * 2026-10-12 移动 Creations 的 No chat open 为透明底,compact 不添加这些层。
 */

const EMPTY_FOR_NOW_IMAGE =
  showcaseMediaUrl('suite/presets/library/empty-for-now.webp') ?? '';

export type AssetEmptyStateProps =
  | {
      kind: 'library-empty';
      /** Upload 作用域下那句话不同(`Your first upload changes that.`)。 */
      uploadScope?: boolean;
    }
  | {
      kind: 'nothing-from-chat';
      /** 描述里的 `All Creations` 链:清筛选 + 切到 All Creations。 */
      onShowAll: () => void;
    }
  | {
      kind: 'no-matches-in-chat';
      /** 清筛选但**留在** Current chat —— 用户要的是这个会话的东西,不是全库。 */
      onClearFilters: () => void;
    }
  | {
      kind: 'no-chat-open';
      onShowAll: () => void;
      /** 聊天页 = 回到空态 / 新会话;别的页 = 去 `/suite/chat`。由装配层决定。 */
      onStartNewChat: () => void;
    }
  | {
      kind: 'load-failed';
      onRetry: () => void;
    };

export function AssetEmptyState(
  props: AssetEmptyStateProps & { compact?: boolean }
) {
  const { kind, compact = false } = props;
  return (
    /*
     * `role="alert"` 只挂在读取失败那一种上:其余四种是「这里没东西」的平静陈述,
     * 读屏不该把它们当成打断式的警报念出来;而失败那一种是全仓资产库唯一保留
     * 的 alert(方案 §3.7),这里换了版式也不换 role。
     */
    <div
      data-testid={`asset-empty-state-${kind}`}
      role={kind === 'load-failed' ? 'alert' : undefined}
      className={`relative flex size-full items-center justify-center overflow-hidden p-2 ${compact ? '' : 'bg-[rgba(19,20,21,0.7)] backdrop-blur-[13px]'}`}
    >
      {!compact && (
        <>
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 top-0 h-[36.73%] bg-linear-to-b from-[#121314] via-[rgba(18,19,20,0.6)] via-[49.867%] to-[rgba(18,19,20,0)]"
          />
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 bottom-0 h-[36.73%] bg-linear-to-t from-[#121314] via-[rgba(18,19,20,0.6)] via-[49.867%] to-[rgba(18,19,20,0)]"
          />
        </>
      )}
      <div className="relative flex flex-col items-center gap-[22px] pb-[60px] text-center">
        {kind === 'no-chat-open' ? (
          <OriMascot
            size={compact ? 76 : 60}
            fit={compact ? 'cover' : 'contain'}
            decoding={compact ? 'async' : undefined}
            loading={compact ? 'eager' : undefined}
            style={compact ? { color: 'transparent' } : undefined}
          />
        ) : (
          // unoptimized:贴图在 R2 公开域上、尺寸就是 76px,过 Next 优化器只是
          // 白白多一跳(与 asset-card / asset-empty-cta 同一处置)。
          <Image
            src={EMPTY_FOR_NOW_IMAGE}
            alt=""
            width={76}
            height={76}
            unoptimized
            loading="eager"
            className="size-[76px] object-cover"
          />
        )}
        <div className="flex flex-col items-center gap-2 whitespace-nowrap">
          <h2
            className={`font-display bg-linear-to-r from-white to-white/65 bg-clip-text ${compact ? 'text-[20px]' : 'text-[28px]'} leading-8 font-semibold text-transparent`}
            style={{ fontVariationSettings: "'opsz' 14, 'wdth' 100" }}
          >
            {TITLE[kind]}
          </h2>
          <div className="text-[14px] leading-5 font-medium tracking-[-0.03px] text-[#696e77]">
            <Description {...props} />
          </div>
        </div>
        <Action {...props} />
      </div>
    </div>
  );
}

const TITLE: Record<AssetEmptyStateProps['kind'], string> = {
  'library-empty': 'Nothing here yet',
  'nothing-from-chat': 'Nothing from this chat yet',
  'no-matches-in-chat': 'No matches in this chat',
  'no-chat-open': 'No chat open',
  'load-failed': 'Couldn’t load creations',
};

function Description(
  props: AssetEmptyStateProps & { compact?: boolean }
): ReactNode {
  switch (props.kind) {
    case 'library-empty':
      return props.uploadScope
        ? 'Upload a file to get started.'
        : 'Create something to get started.';
    case 'nothing-from-chat':
      return (
        <>
          See everything you&apos;ve made in{' '}
          <AllCreationsLink onClick={props.onShowAll} />.
        </>
      );
    case 'no-matches-in-chat':
      return 'Try adjusting or clearing your filters.';
    case 'no-chat-open':
      return (
        <>
          <p>Creations from one chat show up here.</p>
          <p>
            {"See everything you've made in "}
            <AllCreationsLink
              onClick={props.onShowAll}
              compact={props.compact}
            />
            .
          </p>
        </>
      );
    case 'load-failed':
      return 'Something went wrong while loading your creations.';
  }
}

function Action(
  props: AssetEmptyStateProps & { compact?: boolean }
): ReactNode {
  switch (props.kind) {
    case 'library-empty':
    case 'nothing-from-chat':
      return null;
    case 'no-matches-in-chat':
      return (
        <ActionButton
          testId="asset-empty-state-clear-filters"
          onClick={props.onClearFilters}
        >
          Clear filters
        </ActionButton>
      );
    case 'no-chat-open':
      return (
        <ActionButton
          testId="asset-empty-state-start-chat"
          onClick={props.onStartNewChat}
          compact={props.compact}
        >
          Start a new chat
        </ActionButton>
      );
    case 'load-failed':
      return (
        <ActionButton testId="asset-empty-state-retry" onClick={props.onRetry}>
          Try again
        </ActionButton>
      );
  }
}

function AllCreationsLink({
  onClick,
  compact = false,
}: {
  onClick: () => void;
  compact?: boolean;
}) {
  return (
    <button
      type="button"
      data-testid="asset-empty-state-show-all"
      onClick={onClick}
      className={`cursor-pointer underline decoration-solid underline-offset-2 ${compact ? '[outline-color:-webkit-focus-ring-color]' : 'transition-colors hover:text-[#b0b4ba]'}`}
    >
      All Creations
    </button>
  );
}

/**
 * font-semibold leading-5 tracking-[-0.03px]`)。底色取全站的主按钮白
 * (#edeef0 → hover 纯白,与 `AssetGoGenerateCta` 那颗同一套)。
 */
function ActionButton({
  testId,
  onClick,
  children,
  compact = false,
}: {
  testId: string;
  onClick: () => void;
  children: ReactNode;
  compact?: boolean;
}) {
  return (
    <button
      type="button"
      data-testid={testId}
      onClick={onClick}
      className={`inline-flex h-10 cursor-pointer items-center justify-center rounded-[12px] bg-[#edeef0] px-3.5 py-2.5 text-sm leading-5 font-semibold tracking-[-0.03px] whitespace-nowrap text-[#111113] transition-colors hover:bg-white active:bg-white ${compact ? '[outline-color:currentColor] outline-none' : ''}`}
    >
      {children}
    </button>
  );
}
