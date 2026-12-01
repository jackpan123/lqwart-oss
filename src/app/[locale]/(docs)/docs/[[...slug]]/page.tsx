import { notFound } from 'next/navigation';
import { createRelativeLink } from 'fumadocs-ui/mdx';
import { DocsBody, DocsDescription, DocsPage, DocsTitle } from 'fumadocs-ui/page';

import { source } from '@/core/docs/source';
import { getMDXComponents } from '@/mdx-components';

type Params = Promise<{ slug?: string[]; locale?: string }>;

// Guide pages are static; unknown slugs render on demand and are cached for a day.
export const revalidate = 86400;
export const dynamic = 'force-static';
export const dynamicParams = true;

async function pageFor(params: Params) {
  const { slug, locale } = await params;
  const page = source.getPage(slug, locale);
  if (!page) notFound();
  return page;
}

export function generateStaticParams() {
  return source.generateParams('slug', 'locale');
}

export async function generateMetadata({ params }: { params: Params }) {
  const { data } = await pageFor(params);
  return { title: data.title, description: data.description };
}

export default async function GuidePage({ params }: { params: Params }) {
  const page = await pageFor(params);
  const Body = page.data.body;
  return (
    <DocsPage toc={page.data.toc} full={page.data.full} tableOfContent={{ style: 'clerk' }}>
      <DocsTitle>{page.data.title}</DocsTitle>
      <DocsDescription>{page.data.description}</DocsDescription>
      <DocsBody>
        {/* Relative links between .mdx files resolve to their routes. */}
        <Body components={getMDXComponents({ a: createRelativeLink(source, page) })} />
      </DocsBody>
    </DocsPage>
  );
}
