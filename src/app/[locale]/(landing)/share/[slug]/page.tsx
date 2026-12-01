/**
 * `/share/{slug}` —— 公开分享页。
 *
 * 详情弹层 `↗` 把一张资产设为公开后,拿到的就是这个链接。看的人不必登录,
 * 也不必有账号。
 *
 * ## 为什么是 force-dynamic 而不是 ISR
 *
 * 分享是**可随时撤销**的。任何形式的缓存都会让「我关掉了」与「别人还看得
 * 到」之间开一个窗;而这个窗的内容恰好是用户刚刚决定不再公开的东西。
 * 同一条理由让 `/share` 也进了 middleware 的 no-store 名单
 * (那份名单是 opt-in 白名单,新增段必须手工登记 —— 已经连漏三次)。
 *
 * ## 不存在 / 已关闭 / 已下架 一律 notFound()
 *
 * 存在性探针(与 /api/assets/* 的 404 同纪律)。
 */
import { notFound } from 'next/navigation';
import { setRequestLocale } from 'next-intl/server';

import { Link } from '@/core/i18n/navigation';
import { getSharedAsset } from '@/shared/models/asset-share';

export const dynamic = 'force-dynamic';

/**
 * 分享页不进搜索引擎索引:这是用户的私人作品页,不是站点内容。用户主动
 * 发给谁谁能看,但不该在搜索结果里被陌生人翻出来。
 */
export const metadata = {
  title: 'Shared creation · lqwart',
  robots: { index: false, follow: false },
};

function formatDate(epochMs: number): string {
  const date = new Date(epochMs);
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}-${String(date.getUTCDate()).padStart(2, '0')}`;
}

export default async function SharedAssetPage({
  params,
}: {
  params: Promise<{ locale: string; slug: string }>;
}) {
  const { locale, slug } = await params;
  setRequestLocale(locale);

  const asset = await getSharedAsset(slug);
  if (!asset) notFound();

  const isVideo = asset.contentType.startsWith('video/');

  return (
    <main className="mx-auto flex w-full max-w-[900px] flex-col items-center px-5 py-12">
      <div className="w-full overflow-hidden rounded-[20px] border border-white/[0.08] bg-[#101112]">
        {asset.url ? (
          isVideo ? (
            <video
              src={asset.url}
              controls
              playsInline
              className="max-h-[70vh] w-full bg-black object-contain"
            />
          ) : (
            /*
             * 原生 <img> 而不是 next/image:媒体走 媒体域(R2 自定义
             * 域),尺寸逐张不同且已知,优化器在这里只会多一跳。
             */
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={asset.url}
              alt={asset.prompt ?? 'Shared creation'}
              width={asset.width ?? undefined}
              height={asset.height ?? undefined}
              className="max-h-[70vh] w-full bg-black object-contain"
            />
          )
        ) : (
          <div className="flex h-[320px] items-center justify-center text-[13px] text-[#5c6166]">
            This creation is unavailable right now.
          </div>
        )}
      </div>

      {asset.prompt && (
        <div className="mt-6 w-full">
          <p className="text-[11px] font-semibold tracking-wide text-[#5c6166]">
            PROMPT
          </p>
          <p className="mt-1.5 text-[14px] leading-6 whitespace-pre-wrap text-[#edeef0]">
            {asset.prompt}
          </p>
        </div>
      )}

      {/*
        模型只在 `details` 档下有值(`generation` 档只公开图与 prompt)——
        分档在模型层做,这里不必再判一次可见性。
      */}
      {asset.modelSlug && (
        <div className="mt-4 flex w-full flex-wrap gap-1.5">
          <span className="rounded-[8px] bg-white/[0.06] px-2 py-1 text-[12px] text-[#b0b4ba]">
            {asset.modelSlug}
          </span>
          {asset.width && asset.height && (
            <span className="rounded-[8px] bg-white/[0.06] px-2 py-1 text-[12px] text-[#b0b4ba]">
              {asset.width} × {asset.height}
            </span>
          )}
          <span className="rounded-[8px] bg-white/[0.06] px-2 py-1 text-[12px] text-[#b0b4ba]">
            {formatDate(asset.createdAt)}
          </span>
        </div>
      )}

      <Link
        href="/suite/create-image"
        className="mt-10 flex h-11 items-center rounded-full bg-[#fb23c2] px-6 text-[14px] font-semibold text-white transition-all hover:brightness-110"
      >
        Make your own
      </Link>
    </main>
  );
}
