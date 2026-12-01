import { redirect } from '@/core/i18n/navigation';
import { DEFAULT_VARIATIONS_MODEL } from '@/shared/blocks/image-suite/data';

export default async function Page({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  // 默认模型消费 data.ts 常量(单一真相源)——此前写死字符串,改常量不生效。
  redirect({
    href: `/suite/image-variations/${DEFAULT_VARIATIONS_MODEL}`,
    locale,
  });
}
