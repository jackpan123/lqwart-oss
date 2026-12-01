'use client';

/**
 * 三件此前缺掉的事:
 *  1. **URL 状态机**:开 = `?quickStart={type}`、关 = 删该参数(顺带一律
 *     删 `quickStartSource`)。之前只在首载读一次,于是弹窗开着刷新丢状态、
 *     关掉后参数还留在地址栏、再刷新又弹回来;
 *  2. **sessionStorage 草稿**:没带参数时回落读草稿把弹窗复原 —— 未登录
 *     用户被弹去登录、跳回来不必从头再填;
 *  3. **context 触发口**:卡片 / carousel / 列表页 / banner 四个入口都能
 *     调 `useOpenQuickStartDialog()`,不用一层层穿 props;弹窗本体走
 *     `next/dynamic(ssr:false)` 懒加载,不进首屏包。
 */
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import dynamic from 'next/dynamic';

import { quickStartSpec, type QuickStartSpec } from './quick-start-config';
import {
  clearQuickStartDraft,
  readQuickStartDraft,
  type QuickStartDraft,
} from './quick-start-draft';
import {
  QUICK_START_EXPOSE_SOURCE,
  toQuickStartSource,
  type QuickStartSource,
} from './quick-start-source';
import { toStoryType, type StoryType } from './story-types';

const QuickStartDialog = dynamic(
  () => import('./quick-start-dialog').then((m) => m.QuickStartDialog),
  { ssr: false }
);

export type OpenQuickStartDialog = (
  type: StoryType,
  source?: QuickStartSource
) => void;

const QuickStartDialogContext = createContext<OpenQuickStartDialog | null>(
  null
);

export function useOpenQuickStartDialog(): OpenQuickStartDialog {
  const open = useContext(QuickStartDialogContext);
  if (!open) {
    throw new Error(
      'useOpenQuickStartDialog called outside <QuickStartDialogProvider> — wrap the surface in the provider'
    );
  }
  return open;
}

/**
 * 过渡期用:区块可能还挂在没有 Provider 的旧树上(director-home 由装配
 * 阶段接线)。拿不到就返回 null,由调用方回落到 props 回调。
 */
export function useOptionalOpenQuickStartDialog(): OpenQuickStartDialog | null {
  return useContext(QuickStartDialogContext);
}

function syncQuickStartParam(type: StoryType | null): void {
  if (typeof window === 'undefined') return;
  const params = new URLSearchParams(window.location.search);
  if (type) params.set('quickStart', type);
  else params.delete('quickStart');
  params.delete('quickStartSource');
  const query = params.toString();
  window.history.replaceState(
    null,
    '',
    `${window.location.pathname}${query ? `?${query}` : ''}`
  );
}

export function QuickStartDialogProvider({
  children,
}: {
  children: ReactNode;
}) {
  const [initialDraft, setInitialDraft] = useState<QuickStartDraft | null>(
    null
  );
  const [spec, setSpec] = useState<QuickStartSpec | null>(null);
  const [source, setSource] = useState<QuickStartSource>(
    QUICK_START_EXPOSE_SOURCE.navigation
  );

  const open = useCallback<OpenQuickStartDialog>((type, nextSource) => {
    const next = quickStartSpec(type);
    if (!next) return;
    setInitialDraft(null);
    setSource(nextSource ?? QUICK_START_EXPOSE_SOURCE.director_page);
    setSpec(next);
    syncQuickStartParam(type);
  }, []);

  const close = useCallback(() => {
    clearQuickStartDraft();
    setSpec(null);
    setInitialDraft(null);
    syncQuickStartParam(null);
  }, []);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const raw = params.get('quickStart');
    const draft = readQuickStartDraft();
    if (raw) {
      const type = toStoryType(raw);
      if (!type) {
        syncQuickStartParam(null);
        return;
      }
      if (type === 'micro-drama' && draft?.configId === type)
        setInitialDraft(draft);
      setSource(toQuickStartSource(params.get('quickStartSource')));
      setSpec(quickStartSpec(type));
      syncQuickStartParam(type);
      return;
    }
    const draftType = toStoryType(draft?.configId);
    if (!draftType) return;
    if (draftType === 'micro-drama') setInitialDraft(draft);
    if (draft?.source) setSource(toQuickStartSource(draft.source));
    setSpec(quickStartSpec(draftType));
    // 只在首载消费一次深链/草稿。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const value = useMemo(() => open, [open]);

  return (
    <QuickStartDialogContext.Provider value={value}>
      {children}
      {spec ? (
        <QuickStartDialog
          key={spec.id}
          spec={spec}
          source={source}
          initialDraft={initialDraft}
          onClose={close}
        />
      ) : null}
    </QuickStartDialogContext.Provider>
  );
}
