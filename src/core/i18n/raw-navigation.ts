import { createNavigation } from 'next-intl/navigation';

import { routing } from './config';

/** Locale-aware navigation primitives (see navigation.ts for the Link used by the app). */
const navigation = createNavigation(routing);

export const Link = navigation.Link;
export const redirect = navigation.redirect;
export const usePathname = navigation.usePathname;
export const useRouter = navigation.useRouter;
export const getPathname = navigation.getPathname;
