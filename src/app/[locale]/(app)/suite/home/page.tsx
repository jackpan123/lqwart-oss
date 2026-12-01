import { getMetadata } from '@/shared/lib/seo';

import HomePage from '../../home/page';

export const generateMetadata = getMetadata({
  metadataKey: 'pages.home.metadata',
  canonicalUrl: '/suite/home',
});
export default HomePage;
