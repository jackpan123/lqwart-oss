import { cookies } from 'next/headers';
import { preconnect } from 'react-dom';

import { AppShell } from '@/shared/blocks/home/app-shell';
import { mediaOrigin } from '@/shared/lib/media-transform';

export default async function AppShellLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  // 工具页 / 资产库的首屏最大元素是媒体域上的缩略图(LQW-208):提前握手,
  // 让 DNS + TLS 与会话、/api/assets 请求并行,不再排在接口返回之后。
  // React 会把它提升成 <head> 里的 <link rel="preconnect">。
  const media = mediaOrigin();
  if (media) preconnect(media);

  // 折叠状态存 cookie 而非 localStorage:这里(服务端)读到后首屏就渲染成
  const cookieStore = await cookies();
  const sidebarCollapsed =
    cookieStore.get('sidebar-collapsed')?.value === 'true';

  return (
    <div className="flex h-screen w-full flex-col overflow-hidden bg-[#090a0a] text-[#edeef0]">
      <AppShell defaultCollapsed={sidebarCollapsed}>{children}</AppShell>
    </div>
  );
}
