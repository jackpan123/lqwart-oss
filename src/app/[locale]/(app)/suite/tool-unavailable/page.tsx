import { Link } from '@/core/i18n/navigation';

export default async function Page({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  const zh = locale === 'zh';
  return (
    <div className="flex h-full flex-col items-center justify-center gap-4 p-8 text-center">
      <h1 className="text-xl font-semibold">
        {zh ? '此功能已下架' : 'This tool has been retired'}
      </h1>
      <p className="max-w-md text-sm text-neutral-400">
        {zh
          ? '当前暂不可用。已生成的作品仍保留在资产库中。'
          : 'This tool is currently unavailable. Your existing creations remain in the asset library.'}
      </p>
      <Link
        href="/suite/ai-tools"
        className="rounded-lg bg-white px-4 py-2 text-black"
      >
        {zh ? '查看可用工具' : 'Browse available tools'}
      </Link>
    </div>
  );
}
