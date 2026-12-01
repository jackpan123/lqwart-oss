/**
 * Article(封面 / 作者 / 日期),对搜索引擎只多不少。
 */
export function BlogJsonLd({ data }: { data: Record<string, unknown>[] }) {
  return (
    <>
      {data.map((item, index) => (
        <script
          key={index}
          type="application/ld+json"
          // JSON-LD 只能整段字符串塞进 script,这是 Next 官方写法。
          dangerouslySetInnerHTML={{
            __html: JSON.stringify(item).replace(/</g, '\\u003c'),
          }}
        />
      ))}
    </>
  );
}

export function webPageJsonLd({
  name,
  description,
  url,
  image,
  siteName,
  siteUrl,
}: {
  name: string;
  description: string;
  url: string;
  image?: string;
  siteName: string;
  siteUrl: string;
}) {
  return {
    '@context': 'https://schema.org',
    '@type': 'WebPage',
    name,
    description,
    url,
    ...(image ? { image } : {}),
    isPartOf: { '@type': 'WebSite', name: siteName, url: siteUrl },
  };
}

export function breadcrumbJsonLd(items: { name: string; item: string }[]) {
  return {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: items.map((entry, index) => ({
      '@type': 'ListItem',
      position: index + 1,
      name: entry.name,
      item: entry.item,
    })),
  };
}

export function articleJsonLd({
  headline,
  description,
  url,
  image,
  datePublished,
  authorName,
  siteName,
  siteUrl,
}: {
  headline: string;
  description: string;
  url: string;
  image?: string;
  datePublished?: string;
  authorName?: string;
  siteName: string;
  siteUrl: string;
}) {
  return {
    '@context': 'https://schema.org',
    '@type': 'Article',
    headline,
    description,
    mainEntityOfPage: url,
    ...(image ? { image: [image] } : {}),
    ...(datePublished ? { datePublished } : {}),
    ...(authorName ? { author: { '@type': 'Person', name: authorName } } : {}),
    publisher: { '@type': 'Organization', name: siteName, url: siteUrl },
  };
}
