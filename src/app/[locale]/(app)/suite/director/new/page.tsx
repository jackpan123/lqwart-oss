'use client';

/**
 * `/suite/director/new` —— `Create New` 的真落点。
 *
 * 框:点下去直接建一条**空** story 再跳进编辑器,顶栏名就是 `Untitled`,
 * 什么项目都没建出来。
 *
 * 为什么是**客户端**建、而不是在 RSC 里建完 `redirect()`:
 * `<Link prefetch>` 会把 RSC 载荷预取,预取即执行服务端组件 —— 鼠标扫过
 * 那颗钮就会凭空多出一条 `Untitled` 项目。放在 effect 里,预取只会取到这
 * 张空壳页,建项目必须等真导航过来。
 *
 * 双跑防护:
 *  - `startedRef` 挡住 React StrictMode 的双次 effect(dev 下会跑两遍);
 *  - 成功后走 `router.replace`,浏览器「后退」不会回到本页再建一条。
 */
import { useEffect, useRef, useState } from 'react';

import { Link, useRouter } from '@/core/i18n/navigation';
import { useAppContext } from '@/shared/contexts/app';

type Phase = 'creating' | 'signed-out' | 'failed';

export default function DirectorNewProjectPage() {
  const router = useRouter();
  const { openSignModal } = useAppContext();
  const [phase, setPhase] = useState<Phase>('creating');
  const startedRef = useRef(false);

  useEffect(() => {
    if (startedRef.current) return;
    startedRef.current = true;

    void (async () => {
      try {
        const res = await fetch('/api/director/stories', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          // 空 brief 只有带上 `empty` 才放行(见 DirectorStoryCreateInput)。
          body: JSON.stringify({ brief: '', empty: true }),
        });
        const payload = (await res.json()) as {
          success: boolean;
          data?: { project: { id: string }; story: { id: string } };
          error?: { code: string };
        };

        if (payload.success && payload.data) {
          router.replace(
            `/suite/director/${payload.data.story.id}?projectId=${payload.data.project.id}`
          );
          return;
        }

        if (payload.error?.code === 'unauthenticated') {
          setPhase('signed-out');
          openSignModal();
          return;
        }
        setPhase('failed');
      } catch (err) {
        console.error('[director/new] create failed', err);
        setPhase('failed');
      }
    })();
  }, [openSignModal, router]);

  return (
    <div className="flex h-full w-full flex-col items-center justify-center gap-[12px] px-[24px] text-center">
      {phase === 'creating' ? (
        <>
          <span
            aria-hidden="true"
            className="size-[22px] animate-spin rounded-full border-2 border-white/20 border-t-white/80"
          />
          <p className="text-[13px] leading-[20px] text-[#b0b4ba]">
            Creating your project…
          </p>
        </>
      ) : (
        <>
          <p className="font-display text-[18px] leading-[26px] font-semibold text-white">
            {phase === 'signed-out'
              ? 'Sign in to start a project'
              : "Couldn't create the project"}
          </p>
          <p className="text-[13px] leading-[20px] text-[#b0b4ba]">
            {phase === 'signed-out'
              ? 'Your Director projects live in your account.'
              : 'Something went wrong on our side — please try again.'}
          </p>
          <Link
            href="/suite/director"
            className="mt-[4px] flex h-[36px] cursor-pointer items-center rounded-full bg-white px-[16px] text-[13px] font-bold text-[#0b0c0e] transition-colors hover:bg-white/90"
          >
            Back to Director
          </Link>
        </>
      )}
    </div>
  );
}
