import type { MetadataRoute } from 'next';

import { envConfigs } from '@/config';

/** Crawl the public site; keep accounts, the admin console, APIs and search result URLs out. */
export default function robots(): MetadataRoute.Robots {
  return {
    rules: {
      userAgent: '*',
      allow: '/',
      disallow: ['/admin', '/settings', '/api/', '/*?*q='],
    },
    sitemap: `${envConfigs.app_url}/sitemap.xml`,
  };
}
