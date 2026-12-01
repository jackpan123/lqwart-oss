'use client';

import Image from 'next/image';

import { useRouter } from '@/core/i18n/navigation';
import { appHomeAsset } from '@/shared/blocks/home/assets';
import { OaCloseBold } from '@/shared/blocks/icons/oa';
import { useAppContext } from '@/shared/contexts/app';

const GLOW_WASH = [
  'radial-gradient(51% 39% at 50% 58%, rgba(195,135,88,0.88) 34%, rgba(195,135,88,0.55) 58%, rgba(195,135,88,0.11) 82%, rgba(195,135,88,0) 100%)',
  'radial-gradient(51% 46% at 50% 34%, rgba(70,102,116,0.64) 34%, rgba(70,102,116,0.4) 58%, rgba(70,102,116,0.08) 82%, rgba(70,102,116,0) 100%)',
].join(', ');

/**
 * 几何是从那张合成图的轮廓上量出来的卡面外沿(含白边),再折算成容器百分比 ——
 * 位置/尺寸全走百分比,整组才跟着面板宽度一起缩放,不会在窄面板里散架。左右两侧
 * `rotate` 是 CSS 方向(顺时针为正):中间不转,越往外转得越开、也压得越低。
 * `z` 显式写死是因为要「越靠中间越压在上面」,而 DOM 顺序得保持从左到右 ——
 * 两者只能二选一,读代码的人更需要后者。
 *
 * 图刻意选人像/近景素材并居中裁切:这几张 R2 源图里有两张(marketing-r2-t2、
 * 画框外(最窄的一张也还剩 50px 余量)。**改卡片宽高比之前先回来看这行**,
 * 卡片变宽就会把别人的水印露到我们自己的页面上。
 */
const FAN_CARDS: ReadonlyArray<{
  src: string;
  left: string;
  top: string;
  width: string;
  height: string;
  rotate: number;
  z: number;
  play?: boolean;
}> = [
  {
    src: appHomeAsset('inspirations/anime-r1-t3-poster.webp'),
    left: '13.25%',
    top: '63.8%',
    width: '16.23%',
    height: '41.65%',
    rotate: -14,
    z: 10,
  },
  {
    src: appHomeAsset('inspirations/marketing-r2-t2-poster.webp'),
    left: '29%',
    top: '54.9%',
    width: '18.36%',
    height: '54.24%',
    rotate: -7.5,
    z: 20,
  },
  {
    src: appHomeAsset('inspirations/film-r1-t1-poster.webp'),
    left: '50%',
    top: '50.75%',
    width: '27.15%',
    height: '69.01%',
    rotate: 0,
    z: 30,
    play: true,
  },
  {
    src: appHomeAsset('inspirations/marketing-r1-t1-poster.webp'),
    left: '71%',
    top: '54.9%',
    width: '18.36%',
    height: '54.24%',
    rotate: 7.5,
    z: 20,
  },
  {
    src: appHomeAsset('inspirations/film-r1-t2-poster.webp'),
    left: '86.75%',
    top: '63.8%',
    width: '16.23%',
    height: '41.65%',
    rotate: 14,
    z: 10,
  },
];

/** 中间那张卡右上角的播放钮。尺寸/位置按卡片百分比,跟着整组缩放。 */
function FanPlayBadge() {
  return (
    <span
      aria-hidden="true"
      className="absolute flex aspect-square w-[19.2%] -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border border-white/70 bg-white/25 backdrop-blur-[2px]"
      style={{ left: '83.1%', top: '16.3%' }}
    >
      <svg viewBox="0 0 100 100" className="size-full text-white">
        <path
          d="M40 28 71 50 40 72Z"
          fill="currentColor"
          stroke="currentColor"
          strokeWidth="9"
          strokeLinejoin="round"
        />
      </svg>
    </span>
  );
}

/**
 * ## 为什么两态共用这一张画面
 *
 * 「库里一条都没有」和「还没登录」在这一页上给用户的下一步是同一个:去生成。
 * 差别只有两处 —— 那句话怎么说、按钮点下去干什么 —— 而这两处**只有本组件知道**
 * (它读得到 `user`)。装配层照 `unauthenticated` 再判一次,等于把同一个判断写两遍,
 * 而两遍早晚会不一致。
 *
 * ## 匿名访客必须拿到 CTA(fe-M9)
 *
 * 这一页此前那个静态壳的唯一真行为就是这颗按钮:没登录 ⇒ 弹登录框。整页换成真
 * 资产库时若只留一句 "Sign in ...",匿名访客在这一页上会**一个可点的东西都
 * 没有**,而这一页恰恰是侧边栏 ASSETS 组的落点(进得来、走不动)。
 *
 * ## 文案为什么要等 `isCheckSign`
 *
 * 会话检查跑完之前 `user` 恒为 null。照它说话,已登录用户会先看到一句冲他喊
 * "Sign up" 的招募词、几百毫秒后再闪回 "Nothing here yet" —— 那句话在那一帧里是
 * **错的**。按钮的行为不受这条影响:`user` 还没到就当没登录弹登录框,与全站其余
 * CTA 一致。
 */
export function AssetGoGenerateCta() {
  const router = useRouter();
  const { user, isCheckSign, setIsShowSignModal } = useAppContext();

  const anonymous = !isCheckSign && !user;

  const handleGenerate = () => {
    if (!user) {
      setIsShowSignModal(true);
      return;
    }
    router.push('/suite/create-image');
  };

  return (
    <div className="inline-flex size-full flex-col items-center justify-center p-3">
      <div className="relative flex size-full flex-col items-center justify-center gap-[42px] rounded-[11px] px-3 pt-3 pb-[106px]">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 rounded-[11px]"
        >
          <div
            className="absolute inset-0 rounded-[11px] opacity-[0.04]"
            style={{ backgroundImage: GLOW_WASH }}
          />
          <div className="absolute inset-0 overflow-hidden rounded-[11px] opacity-[0.26]">
            <div
              className="absolute top-[-34.47%] left-[-17.95%] h-[140.7%] w-[135.97%]"
              style={{ backgroundImage: GLOW_WASH }}
            />
          </div>
        </div>

        {/* banner。`isolate` 把卡片那几个 z-index 关在这一层里 —— 否则它们是本
            页唯一带 z 的定位元素,会连带压到下面静态流里的文案与按钮上去。*/}
        <div className="relative isolate aspect-[1035/413] w-full max-w-[526px] shrink-0">
          {FAN_CARDS.map((card) => (
            <div
              key={card.src}
              className="absolute overflow-hidden rounded-[13.5%] border-[3px] border-white bg-[#1a1c1e] shadow-[0_10px_30px_rgba(0,0,0,0.45)]"
              style={{
                left: card.left,
                top: card.top,
                width: card.width,
                height: card.height,
                zIndex: card.z,
                // translate 先把卡片中心挪到锚点,再绕自身中心转,顺序不能颠倒。
                transform: `translate(-50%, -50%) rotate(${card.rotate}deg)`,
              }}
            >
              {/* unoptimized:素材在 R2 公开域上,尺寸已经是缩略图,过 Next 优化器
                  只是白白多一跳(与 asset-card.tsx 同一处置)。 */}
              <Image
                src={card.src}
                alt=""
                fill
                unoptimized
                className="object-cover"
              />
              {card.play ? <FanPlayBadge /> : null}
            </div>
          ))}
        </div>

        <div className="flex shrink-0 flex-col items-center gap-4">
          <div className="flex shrink-0 flex-col items-center">
            <p className="w-full max-w-[420px] text-center text-sm leading-5 font-medium tracking-[-0.03px] text-[#edeef0]">
              {anonymous
                ? 'Create amazing content in minutes.'
                : 'Nothing here yet — create amazing content in minutes.'}
            </p>
          </div>
          <button
            type="button"
            onClick={handleGenerate}
            className="relative inline-flex h-10 cursor-pointer items-center justify-center gap-2 rounded-[14px] bg-[#edeef0] px-4 py-3 text-sm font-medium whitespace-nowrap text-[#111113] transition-colors hover:bg-white active:bg-white"
          >
            {/* 已登录支不说 FREE:那时候扣的是积分,喊免费就是在骗人。 */}
            <span className="shrink-0 text-center">
              {anonymous ? 'Sign up to create for FREE' : 'Start creating'}
            </span>
          </button>
        </div>
      </div>
    </div>
  );
}

function NoResultsGlyph() {
  return (
    <svg
      width={108}
      height={108}
      viewBox="0 0 108 108"
      fill="none"
      aria-hidden="true"
    >
      <defs>
        <linearGradient
          id="oa-nr-back"
          x1="20"
          y1="22"
          x2="88"
          y2="86"
          gradientUnits="userSpaceOnUse"
        >
          <stop stopColor="#ff5ad6" />
          <stop offset="1" stopColor="#d900a6" />
        </linearGradient>
        <linearGradient
          id="oa-nr-front"
          x1="54"
          y1="40"
          x2="54"
          y2="94"
          gradientUnits="userSpaceOnUse"
        >
          <stop stopColor="#ffd0f2" stopOpacity="0.92" />
          <stop offset="0.45" stopColor="#ff6ddb" stopOpacity="0.88" />
          <stop offset="1" stopColor="#e0009f" stopOpacity="0.95" />
        </linearGradient>
        <linearGradient
          id="oa-nr-sheen"
          x1="18"
          y1="44"
          x2="52"
          y2="72"
          gradientUnits="userSpaceOnUse"
        >
          <stop stopColor="#ffffff" stopOpacity="0.55" />
          <stop offset="1" stopColor="#ffffff" stopOpacity="0" />
        </linearGradient>
      </defs>

      {/* 后片:只需要露出顶边那道 tab 与右肩,其余都会被前片盖住。 */}
      <path
        d="M14 34c0-4.4 3.6-8 8-8h16.7c2.5 0 4.9 1.2 6.4 3.2l4.3 5.8H86c4.4 0 8 3.6 8 8v34c0 4.4-3.6 8-8 8H22c-4.4 0-8-3.6-8-8z"
        fill="url(#oa-nr-back)"
      />
      {/* 前片:半透明玻璃,底边比后片略宽,做出「盖在前面」的厚度。 */}
      <path
        d="M10 50c0-4.4 3.6-8 8-8h72c4.4 0 8 3.6 8 8v33c0 4.4-3.6 8-8 8H18c-4.4 0-8-3.6-8-8z"
        fill="url(#oa-nr-front)"
      />
      <path
        d="M10 50c0-4.4 3.6-8 8-8h72c4.4 0 8 3.6 8 8v33c0 4.4-3.6 8-8 8H18c-4.4 0-8-3.6-8-8z"
        fill="url(#oa-nr-sheen)"
      />
      <path
        d="M10 50c0-4.4 3.6-8 8-8h72c4.4 0 8 3.6 8 8v33c0 4.4-3.6 8-8 8H18c-4.4 0-8-3.6-8-8z"
        stroke="#ffffff"
        strokeOpacity="0.35"
        strokeWidth="1.5"
      />

      {/*
        脸。整张脸的中心刻意偏左(x≈47 而不是前片正中的 54),右下要让位给放大镜 ——
        居中摆的话镜圈会正好压在嘴角上。
        嘴是 frown:**中间高、两端低**。写成两端高就成了笑脸,而这一页恰恰是
        「什么都没找到」,笑着说这句话很怪。
      */}
      <g stroke="#ffffff" strokeWidth="3.6" strokeLinecap="round" fill="none">
        <path d="M33.5 60c2.7 1.1 4.8 2.9 6.3 5.4" />
        <path d="M54.2 65.4c1.5-2.5 3.6-4.3 6.3-5.4" />
        <path d="M36.5 80.5c2.6-4.8 6.1-7.2 10.5-7.2s7.9 2.4 10.5 7.2" />
      </g>

      {/*
        放大镜。骑在文件夹右下角的边线上(圆心 x=77 已经贴着前片右沿 98 内侧,
        印了个图案」,而它要说的是「我拿着镜子找过了」。
        镜片只上一层 14% 的白,底下那层粉透上来才有玻璃感;填死白色会变成一个
        突兀的实心圆。
      */}
      <g>
        <circle cx="79" cy="77" r="10.5" fill="#ffffff" fillOpacity="0.14" />
        <circle
          cx="79"
          cy="77"
          r="10.5"
          stroke="#ffffff"
          strokeWidth="3.6"
          fill="none"
        />
        <path
          d="M87 85 95 93"
          stroke="#ffffff"
          strokeWidth="4.2"
          strokeLinecap="round"
        />
      </g>
    </svg>
  );
}

/**
 * 「筛过之后一条都不剩」的空态 —— 与上面那张 CTA 画面是**两件事**。
 *
 * `Clear filters`,而不是那张五卡扇形。两者的下一步根本不同 —— 库里空了要去
 * 生成,筛没了要把筛选去掉。上错了那张画面,用户会被劝去生成新东西,而他真正
 * 想要的那批资产就躺在两个筛选条件之外。
 **/
export function AssetNoResults({ onClear }: { onClear: () => void }) {
  return (
    <div className="flex size-full flex-col items-center justify-center gap-2">
      <NoResultsGlyph />
      <span className="text-sm leading-5 font-normal text-[#696e77]">
        No items to display
      </span>
      <button
        type="button"
        data-testid="asset-no-results-clear"
        onClick={onClear}
        className="relative inline-flex h-8 cursor-pointer items-center justify-center gap-2 rounded-[10px] px-[10px] py-2 text-[12px] font-medium whitespace-nowrap text-[#b0b4ba] transition-colors hover:bg-[#ddeaf8]/[0.08] active:bg-[#d3edf8]/[0.11]"
      >
        <span className="flex size-4 shrink-0 items-center justify-center">
          <OaCloseBold size={16} />
        </span>
        <span className="shrink-0 text-center">Clear filters</span>
      </button>
    </div>
  );
}
