import { setRequestLocale } from 'next-intl/server';

import { MediaLibrary } from '@/shared/blocks/assets/media-library';
import { getMetadata } from '@/shared/lib/seo';

/**
 * ## 硬契约一:纯壳,一个 per-user 字节都不能渲进 HTML
 *
 * 这里不许出现 `getSignUser` / `auth(` / `cookies(` / `revalidate`,也不许
 * `generateStaticParams` —— `(app)/layout.tsx:13` 服务端读 `cookies()`(侧栏
 * 折叠态 SSR),整棵布局树只能动态渲染;SSG/ISR 会让本页在生产撞
 * `DYNAMIC_SERVER_USAGE` 直接 500,而本地 dev 看不出来。数据全部走客户端
 * `/api/assets`(middleware 的 matcher 把整个 `/api` 排除在外)。
 *
 * ## 硬契约二:下面三层壳是功能性的,不是排版偏好
 *
 * ① `flex h-full min-h-0 flex-col` —— `app-shell.tsx:55` 是普通 block 容器,
 *    block 里没有 flex 主轴 ⇒ `AssetLibrary` 的 `flex-1` 不成立 ⇒ 内部滚动区
 *    永不溢出 ⇒ `onScroll` 永不触发 ⇒ 游标翻页彻底失效,而第一屏看起来完全
 *    正常(fe-B1,见 `asset-library.tsx:7-23`)。
 * ② `relative flex h-full w-full min-h-0 px-2 pb-2` —— 参考 DOM 307,与
 *    `suite-shell.tsx:105` 是同一套 `px-2 pb-2`。
 * ③ `absolute inset-0 left-2 w-full …` —— 参考 DOM 308。`inset-0` 会盖掉 ② 的
 *    `w-full` 与 `inset-0` 一起写是 over-constrained:ltr 下 `right` 被忽略,
 *    面板宽 = 父 padding-box 宽 ⇒ 右沿**故意越出父级 8px**。第一版嫌它越界
 *    (`app-shell.tsx:55`)是 `overflow-y-auto`(⇒ overflow-x 也算作 auto),
 *    越界就传不到滚动容器。用 `clip` 而不是 `hidden`:另一轴才能保持 visible,
 *    换成 `hidden` 会给这一层自己造出一个滚动盒,把 ① 的高度契约搅坏。
 *
 *    ③ 还扛着 `@container/assets` —— 工具条那五个断点(440/540/664/748/920)量的
 *    就是这一层的宽。**别把它挪回 `AssetLibrary` 根**:那里比这层窄 18px
 *    面板这一层上。右面板变体走的是另一条路(容器在它自己的根上),见
 *    `asset-library.tsx` 的 `VARIANT` 表。
 */

export const generateMetadata = getMetadata({
  metadataKey: 'pages.media.metadata',
  canonicalUrl: '/suite/media',
});

export default async function Page({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);

  return (
    <div className="flex h-full min-h-0 flex-col overflow-x-clip">
      <div className="relative flex h-full min-h-0 w-full px-2 pb-2">
        <div className="@container/assets absolute inset-0 left-2 flex h-full w-full flex-col overflow-hidden rounded-[20px] border border-[rgba(214,225,255,0.02)] bg-[#121314]">
          <MediaLibrary />
        </div>
      </div>
    </div>
  );
}
