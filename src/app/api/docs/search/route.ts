import { docs } from '@/.source';
import { createFromSource } from 'fumadocs-core/search/server';
import { loader } from 'fumadocs-core/source';

import { iconHelper } from '@/core/docs/source';

/*
 * The search index (Orama) has no Chinese tokenizer, so it is built from a
 * single-language view of the guide: every page is indexed with English rules.
 */
const searchable = loader({
  baseUrl: '/docs',
  source: docs.toFumadocsSource(),
  i18n: { defaultLanguage: 'en', languages: ['en'] },
  icon: iconHelper,
});

export const { GET } = createFromSource(searchable, { language: 'english' });
