import type { ReactElement } from 'react';
import { render } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';

import en from '@/config/locale/messages/en/pages/director-studio.json';
import zh from '@/config/locale/messages/zh/pages/director-studio.json';

/**
 * Director 工作台组件的测试渲染:套真实的 `pages.director-studio` 文案
 * 套上 provider。
 */
export function renderDirector(ui: ReactElement, locale: 'zh' | 'en' = 'zh') {
  const wrap = (node: ReactElement) => (
    <NextIntlClientProvider
      locale={locale}
      messages={{ pages: { 'director-studio': locale === 'zh' ? zh : en } }}
    >
      {node}
    </NextIntlClientProvider>
  );
  const result = render(wrap(ui));
  return {
    ...result,
    rerender: (node: ReactElement) => result.rerender(wrap(node)),
  };
}
