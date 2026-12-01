/** Public repository; overridable for forks. */
export const REPO_URL =
  process.env.NEXT_PUBLIC_REPO_URL || 'https://github.com/jackpan123/lqwart-oss';

export const SELF_HOSTING_GUIDE_URL = `${REPO_URL}/blob/main/docs/self-hosting.md`;

/** Keys under `landing.nav` / `landing.footer` paired with their targets. */
export type LandingLink = {
  labelKey: string;
  href: string;
  external?: boolean;
};

export const NAV_LINKS: readonly LandingLink[] = [
  { labelKey: 'nav.studio', href: '/home' },
  { labelKey: 'nav.director', href: '/suite/director' },
  { labelKey: 'nav.pricing', href: '/pricing' },
  { labelKey: 'nav.blog', href: '/blog' },
  { labelKey: 'nav.docs', href: '/docs' },
];

export const FOOTER_COLUMNS: readonly {
  titleKey: string;
  links: readonly LandingLink[];
}[] = [
  {
    titleKey: 'footer.product',
    links: [
      { labelKey: 'nav.studio', href: '/home' },
      { labelKey: 'nav.director', href: '/suite/director' },
      { labelKey: 'nav.pricing', href: '/pricing' },
    ],
  },
  {
    titleKey: 'footer.resources',
    links: [
      { labelKey: 'nav.docs', href: '/docs' },
      { labelKey: 'nav.blog', href: '/blog' },
      { labelKey: 'nav.github', href: REPO_URL, external: true },
    ],
  },
  {
    titleKey: 'footer.legal',
    links: [
      { labelKey: 'footer.about', href: '/about' },
      { labelKey: 'footer.privacy', href: '/privacy-policy' },
      { labelKey: 'footer.terms', href: '/terms-of-service' },
    ],
  },
];
