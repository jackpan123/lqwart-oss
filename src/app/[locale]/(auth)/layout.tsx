import { Link } from '@/core/i18n/navigation';
import { envConfigs } from '@/config';
import { BrandMark, LocaleSelector } from '@/shared/blocks/common';

export default function AuthLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <div className="flex h-screen w-screen items-center justify-center bg-[#090a0a] text-[#edeef0]">
      {/*
        这一屏底色写死 #090a0a,不跟主题走。位图 app_logo 是近黑盘,贴上来
        等于隐形 —— 所以品牌锁定用矢量的 BrandMark + currentColor 顶白。
      */}
      <div className="absolute top-4 left-4">
        <Link href="/" className="flex items-center gap-1.5">
          <BrandMark size={24} className="text-white" />
          <span className="font-display text-lg font-semibold text-white">
            {envConfigs.app_name}
          </span>
        </Link>
      </div>
      <div className="absolute top-4 right-4 flex items-center gap-4">
        <LocaleSelector type="button" />
      </div>
      <div className="w-full px-4">{children}</div>
    </div>
  );
}
