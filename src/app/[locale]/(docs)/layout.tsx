import type { ReactNode } from 'react';
import Image from 'next/image';
import { DocsLayout } from 'fumadocs-ui/layouts/notebook';
import { RootProvider } from 'fumadocs-ui/provider';

import { envConfigs } from '@/config';
import { i18n, source } from '@/core/docs/source';

import '@/config/style/docs.css';

const LANGUAGES = [
  { name: 'English', locale: 'en' },
  { name: '简体中文', locale: 'zh' },
];

/** fumadocs UI strings that differ from its English defaults. */
const UI_TEXT: Record<string, { search: string }> = {
  zh: { search: '搜索文档' },
};

export default async function DocsRootLayout({
  children,
  params,
}: {
  children: ReactNode;
  params: Promise<{ locale?: string }>;
}) {
  const locale = (await params).locale ?? i18n.defaultLanguage;

  return (
    <RootProvider
      i18n={{ locale, locales: LANGUAGES, translations: UI_TEXT[locale] }}
      search={{ options: { api: '/api/docs/search' } }}
    >
      <DocsLayout
        i18n={i18n}
        tree={source.pageTree[locale]}
        tabMode="sidebar"
        sidebar={{ tabs: [] }}
        nav={{
          mode: 'top',
          transparentMode: 'top',
          title: (
            <span className="flex items-center gap-2">
              <Image src={envConfigs.app_logo} alt="" width={28} height={28} />
              <span className="text-primary text-lg font-bold">{envConfigs.app_name}</span>
            </span>
          ),
        }}
      >
        {children}
      </DocsLayout>
    </RootProvider>
  );
}
