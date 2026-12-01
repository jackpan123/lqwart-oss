'use client';

/**
 * 回合进行中的实时进度行。
 *
 *  1. 回合刚开、还没有任何工具事件时,一行灰字 `Here we go`(带流光);
 *  2. 有工具事件后,一行 `{品牌小图标} … has been at it for 2m 39s`,
 *     其下一张流光边框卡,逐条累加本回合的步骤,已完成打勾、最后一条在跑。
 *
 * (Ori 是他们 agent 的名字),我们写 `Working on it for …`。
 *
 * system prompt 里要求每次调用必带 `progress.title` 的原因。
 *
 * 计时起点用**服务端**事件时间戳(回合首事件的 createdAt),而不是客户端
 * 新回合开始时归零。两边时钟有偏差时按 0 夹取,不显示负数。
 */
import { useEffect, useState } from 'react';
import { Check, Loader2, X } from 'lucide-react';

import { BrandMark } from '@/shared/blocks/common/brand-mark';

export interface DirectorProgressStep {
  key: string;
  title: string;
  done: boolean;
  failed?: boolean;
}

/*
 * 流光:仓库没有 `animate-shimmer` 这个 utility(magicui/text-shimmer.tsx
 * 引用的那个 keyframes 从来没定义过,是死的),按 home-landing/faq.tsx 的
 * 先例就地内联一段 keyframes,类名加 `lq-dir-` 前缀避免外溢。
 *
 * 边框流光用「::before 铺满 + mask 只留 1px 边」的做法而不是 conic-gradient
 * 转角度:后者要 `@property` 注册自定义属性才动得起来,浏览器支持面更窄,
 * 不动时会静默变成一条死边。伪元素必须 `pointer-events:none` —— 它盖在整
 * 张卡上,不关掉的话卡里的文字连选都选不中。
 */
const PROGRESS_STYLES = `
@keyframes lq-dir-sheen{0%{background-position:-180px 0}100%{background-position:280px 0}}
@keyframes lq-dir-sweep{0%{background-position:130% 0}100%{background-position:-30% 0}}
.lq-dir-sheen{
  background-image:linear-gradient(90deg,#6f7479 0%,#6f7479 38%,#edeef0 50%,#6f7479 62%,#6f7479 100%);
  background-size:280px 100%;background-repeat:no-repeat;
  -webkit-background-clip:text;background-clip:text;color:transparent;
  animation:lq-dir-sheen 2s linear infinite;
}
.lq-dir-glow::before{
  content:'';position:absolute;inset:0;border-radius:inherit;padding:1px;pointer-events:none;
  background:linear-gradient(90deg,rgba(214,225,255,.08) 0%,rgba(251,35,194,.55) 45%,rgba(214,225,255,.45) 55%,rgba(214,225,255,.08) 100%);
  background-size:220% 100%;
  -webkit-mask:linear-gradient(#000 0 0) content-box,linear-gradient(#000 0 0);
  -webkit-mask-composite:xor;
  mask:linear-gradient(#000 0 0) content-box,linear-gradient(#000 0 0);
  mask-composite:exclude;
  animation:lq-dir-sweep 2.6s linear infinite;
}
@keyframes lq-dir-dot{0%,100%{opacity:.3;transform:scale(.8)}50%{opacity:1;transform:scale(1)}}
.lq-dir-dot{animation:lq-dir-dot 1.2s ease-in-out infinite}
@media (prefers-reduced-motion:reduce){
  .lq-dir-sheen{animation:none;-webkit-background-clip:border-box;background-clip:border-box;background-image:none;color:#8a9095}
  .lq-dir-glow::before{animation:none}
  .lq-dir-dot{animation:none}
}
`;

/**
 * 的 `Here we go` —— 一条要跑好几分钟的回合里,那句静态字看着像卡死了。
 */
const WAITING_PHRASES = [
  'On it',
  'Getting started',
  'Here we go',
  'Just a sec',
  'Warming up',
] as const;

function formatElapsed(ms: number): string {
  const total = Math.floor(Math.max(0, ms) / 1000);
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return minutes > 0 ? `${minutes}m ${seconds}s` : `${seconds}s`;
}

export function DirectorAgentProgress({
  startedAt,
  steps,
}: {
  /** 本回合首个事件的时间戳(ms);还没有事件时给 null。 */
  startedAt: number | null;
  steps: DirectorProgressStep[];
}) {
  const [now, setNow] = useState(() => Date.now());
  const [phrase, setPhrase] = useState(0);

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  /*     卸载 —— 条件在 return 之后判,hook 不能进条件分支。 */
  useEffect(() => {
    const timer = setInterval(
      () => setPhrase((i) => (i + 1) % WAITING_PHRASES.length),
      3000
    );
    return () => clearInterval(timer);
  }, []);

  if (steps.length === 0) {
    /* `<style>` 是 flow content 不是 phrasing content —— 塞进 <p> 里浏览器
       会当场把 <p> 断开重排(React 的水合也会警告)。放在外层。 */
    return (
      <div className="flex items-center gap-2.5 text-[13px] leading-5 font-medium text-[#b0b4ba]">
        <style>{PROGRESS_STYLES}</style>
        <span className="flex h-3 w-[15px] shrink-0 items-center gap-0.5">
          <span className="lq-dir-dot block size-[3px] rounded-full bg-[#fb23c2]" />
          <span className="lq-dir-dot block size-[3px] rounded-full bg-[#fb23c2] [animation-delay:150ms]" />
          <span className="lq-dir-dot block size-[3px] rounded-full bg-[#fb23c2] [animation-delay:300ms]" />
        </span>
        <span className="lq-dir-sheen min-w-0">{WAITING_PHRASES[phrase]}</span>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-2">
      <style>{PROGRESS_STYLES}</style>
      <div className="flex items-center gap-1.5 text-[12px] text-[#8a9095]">
        <BrandMark size={12} className="shrink-0 text-[#b0b4ba]" />
        Working on it for {formatElapsed(startedAt ? now - startedAt : 0)}
      </div>
      <div className="lq-dir-glow relative rounded-[14px] bg-white/[0.02] p-3">
        <ul className="space-y-1.5">
          {steps.map((step) => (
            <li
              key={step.key}
              className={`flex items-start gap-2 text-[12px] leading-[18px] ${
                step.failed
                  ? 'text-[#ff7a8a]'
                  : step.done
                    ? 'text-[#8a9095]'
                    : 'text-[#edeef0]'
              }`}
            >
              <span className="mt-0.5 flex size-3.5 shrink-0 items-center justify-center">
                {step.failed ? (
                  <X size={11} />
                ) : step.done ? (
                  <Check size={11} />
                ) : (
                  <Loader2 size={11} className="animate-spin" />
                )}
              </span>
              <span className="min-w-0 flex-1">{step.title}</span>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
