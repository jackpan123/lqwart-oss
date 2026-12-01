import { setRequestLocale } from 'next-intl/server';

import { CharactersWorlds } from '@/shared/blocks/characters-worlds/characters-worlds';
import { getMetadata } from '@/shared/lib/seo';

/**
 * `/suite/characters-and-worlds` —— 角色 / 世界 / 物件 / 背景 / 风格总览页
 * 裸路由 `/characters-and-worlds` 302 到这里(与 brand-kit / media 同一先例)。
 *
 * 不做静态生成:(app)/layout.tsx 服务端读 cookies(),整棵布局树只能动态渲染
 * (理由与 suite/media/page.tsx 头注相同);数据全部走客户端
 * `/api/creative-entities`(+ `/world-shots`)。
 *
 * 三层壳照参考 DOM:`relative … px-2 pb-2` > `absolute inset-0` > 页面根
 * `flex h-full w-full flex-col overflow-hidden` —— 胶囊行定死在顶部,分区在
 * 自己的 `overflow-y-auto` 里滚;第一层的 `flex h-full min-h-0 flex-col` 给
 * 滚动区提供有界高度(app-shell 的内容列是普通 block,不给这层就滚不起来)。
 */

export const generateMetadata = getMetadata({
  metadataKey: 'pages.characters-and-worlds.metadata',
  canonicalUrl: '/suite/characters-and-worlds',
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
        <div className="absolute inset-0 flex h-full w-full flex-col overflow-hidden">
          <CharactersWorlds />
        </div>
      </div>
    </div>
  );
}
