'use client';

import { useEffect, useState, type ComponentProps } from 'react';
import { ChevronRight, ChevronsUpDown, Loader2, LogIn, LogOut } from 'lucide-react';
import { useTranslations } from 'next-intl';

import { signOut } from '@/core/auth/client';
import { Link, usePathname, useRouter } from '@/core/i18n/navigation';
import { LocaleSelector } from '@/shared/blocks/common/locale-selector';
import { SmartIcon } from '@/shared/blocks/common/smart-icon';
import { ThemeToggler } from '@/shared/blocks/common/theme-toggler';
import { Avatar, AvatarFallback, AvatarImage } from '@/shared/components/ui/avatar';
import { Badge } from '@/shared/components/ui/badge';
import { Button } from '@/shared/components/ui/button';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/shared/components/ui/collapsible';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/shared/components/ui/dropdown-menu';
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarMenuSub,
  SidebarMenuSubButton,
  SidebarMenuSubItem,
  SidebarTrigger,
  useSidebar,
} from '@/shared/components/ui/sidebar';
import { useAppContext } from '@/shared/contexts/app';
import { cn } from '@/shared/lib/utils';
import type { Nav, NavItem } from '@/shared/types/blocks/common';
import type { Sidebar as SidebarConfig } from '@/shared/types/blocks/dashboard';

const ACTIVE = 'bg-sidebar-accent text-sidebar-accent-foreground';

/** True once mounted; pathname-based highlighting waits for it to avoid hydration drift. */
function useMounted() {
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  return mounted;
}

function NavGroup({ nav, className }: { nav: Nav; className?: string }) {
  const pathname = usePathname();
  const mounted = useMounted();
  const isActive = (item: NavItem, exact = false) =>
    Boolean(item.is_active) ||
    (mounted && !!item.url && (exact ? pathname.endsWith(item.url) : pathname.startsWith(item.url)));

  return (
    <SidebarGroup className={className}>
      <SidebarGroupContent className="flex flex-col gap-2">
        {nav.title ? <SidebarGroupLabel>{nav.title}</SidebarGroupLabel> : null}
        <SidebarMenu>
          {nav.items.map((item, i) =>
            item.children?.length ? (
              <Collapsible key={item.title ?? i} asChild defaultOpen={item.is_expand} className="group/collapsible">
                <SidebarMenuItem>
                  <CollapsibleTrigger asChild>
                    <SidebarMenuButton tooltip={item.title} className={cn(isActive(item) && ACTIVE)}>
                      {item.icon ? <SmartIcon name={item.icon as string} /> : null}
                      <span>{item.title}</span>
                      <ChevronRight className="ml-auto transition-transform group-data-[state=open]/collapsible:rotate-90" />
                    </SidebarMenuButton>
                  </CollapsibleTrigger>
                  <CollapsibleContent>
                    <SidebarMenuSub>
                      {item.children.map((child) => (
                        <SidebarMenuSubItem key={child.title ?? child.url}>
                          <SidebarMenuSubButton asChild className={cn(isActive(child, true) && ACTIVE)}>
                            <Link href={child.url ?? ''} target={child.target}>
                              <span className="px-2">{child.title}</span>
                            </Link>
                          </SidebarMenuSubButton>
                        </SidebarMenuSubItem>
                      ))}
                    </SidebarMenuSub>
                  </CollapsibleContent>
                </SidebarMenuItem>
              </Collapsible>
            ) : (
              <SidebarMenuItem key={item.title ?? i}>
                <SidebarMenuButton asChild tooltip={item.title} className={cn(isActive(item) && ACTIVE)}>
                  <Link href={item.url ?? ''} target={item.target}>
                    {item.icon ? <SmartIcon name={item.icon as string} /> : null}
                    <span>{item.title}</span>
                  </Link>
                </SidebarMenuButton>
              </SidebarMenuItem>
            )
          )}
        </SidebarMenu>
      </SidebarGroupContent>
    </SidebarGroup>
  );
}

function initialOf(user: { name?: string | null }) {
  return user.name?.trim().charAt(0).toUpperCase() || 'U';
}

/** Signed-in user menu. Session syncing lives in the app context. */
function UserMenu({ config }: { config: NonNullable<SidebarConfig['user']> }) {
  const t = useTranslations('common.sign');
  const router = useRouter();
  const mounted = useMounted();
  const { isMobile, open } = useSidebar();
  const { openSignModal, isCheckSign, user } = useAppContext();

  if (!mounted || (!user && isCheckSign)) {
    return open ? (
      <div className="flex justify-center p-4">
        <Loader2 className="animate-spin" />
      </div>
    ) : null;
  }

  if (!user) {
    if (!open) return null;
    return (
      <div className="flex justify-center p-4">
        <Button className="w-full" onClick={() => openSignModal()}>
          <LogIn className="mr-1 size-4" />
          {t('sign_in_title')}
        </Button>
      </div>
    );
  }

  const identity = (
    <>
      <Avatar className="size-8 rounded-lg">
        <AvatarImage src={user.image || ''} alt={user.name} />
        <AvatarFallback className="rounded-lg">{initialOf(user)}</AvatarFallback>
      </Avatar>
      <div className="grid flex-1 text-left text-sm leading-tight">
        <span className="truncate font-semibold">{user.name}</span>
        {config.show_email ? <span className="truncate text-xs">{user.email}</span> : null}
      </div>
    </>
  );

  return (
    <SidebarMenu className="px-3">
      <SidebarMenuItem>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <SidebarMenuButton size="lg" className="data-[state=open]:bg-sidebar-accent">
              {identity}
              <ChevronsUpDown className="ml-auto size-4" />
            </SidebarMenuButton>
          </DropdownMenuTrigger>
          <DropdownMenuContent
            className="bg-background w-(--radix-dropdown-menu-trigger-width) min-w-56 rounded-lg"
            side={isMobile ? 'bottom' : 'right'}
            align="end"
            sideOffset={4}
          >
            <DropdownMenuLabel className="flex items-center gap-2 p-1.5 font-normal">{identity}</DropdownMenuLabel>
            <DropdownMenuSeparator />
            {config.nav?.items.map((item) => (
              <DropdownMenuItem key={item.url ?? item.title} asChild className="cursor-pointer">
                <Link href={item.url ?? ''} target={item.target} className="flex items-center gap-2">
                  {item.icon ? <SmartIcon name={item.icon as string} /> : null}
                  {item.title}
                </Link>
              </DropdownMenuItem>
            ))}
            {config.nav?.items.length ? <DropdownMenuSeparator /> : null}
            <DropdownMenuItem
              className="cursor-pointer"
              onClick={async () => {
                await signOut();
                router.push(config.signout_callback || '/sign-in');
              }}
            >
              <LogOut />
              {t('sign_out_title')}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </SidebarMenuItem>
    </SidebarMenu>
  );
}

/** Config-driven admin sidebar. */
export function AdminSidebar({
  config,
  ...props
}: ComponentProps<typeof Sidebar> & { config: SidebarConfig }) {
  const { open, state } = useSidebar();
  const collapsed = state === 'collapsed';
  const { header, footer } = config;

  return (
    <Sidebar collapsible={config.collapsible ?? 'icon'} {...props}>
      {header ? (
        <SidebarHeader>
          <SidebarMenu>
            <SidebarMenuItem className="flex items-center">
              {header.brand && (open || !header.show_trigger) ? (
                <SidebarMenuButton asChild className="data-[slot=sidebar-menu-button]:!p-1.5">
                  <Link href={header.brand.url ?? '/'}>
                    {header.brand.logo ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={header.brand.logo.src} alt={header.brand.logo.alt ?? ''} className="w-8 shrink-0 rounded-md" />
                    ) : null}
                    <span className="text-base font-semibold">{header.brand.title}</span>
                    {header.version ? (
                      <Badge variant="secondary" className="px-1 py-0">
                        v{header.version}
                      </Badge>
                    ) : null}
                  </Link>
                </SidebarMenuButton>
              ) : null}
              {header.show_trigger ? <SidebarTrigger className="ml-auto" /> : null}
            </SidebarMenuItem>
          </SidebarMenu>
        </SidebarHeader>
      ) : null}

      <SidebarContent>
        {config.buttons?.length ? (
          <div className="flex flex-col gap-2 p-3">
            {config.buttons.map((button, i) => (
              <Button
                key={i}
                asChild
                variant={button.variant ?? 'outline'}
                size={button.size ?? 'default'}
                className={cn(collapsed && 'size-6 justify-center p-0 [&_svg]:size-4')}
              >
                <Link href={button.url ?? ''} target={button.target ?? '_self'} title={button.title}>
                  {button.icon ? <SmartIcon name={button.icon as string} className="size-4 shrink-0" /> : null}
                  {button.title && !collapsed ? <span className="whitespace-nowrap">{button.title}</span> : null}
                </Link>
              </Button>
            ))}
          </div>
        ) : null}
        {config.main_navs?.map((nav, i) => <NavGroup key={nav.title ?? i} nav={nav} />)}
        {config.library}
        {config.bottom_nav ? <NavGroup nav={config.bottom_nav} className="mt-auto" /> : null}
      </SidebarContent>

      <SidebarFooter>
        {config.user ? <UserMenu config={config.user} /> : null}
        {footer && open ? (
          <div className="flex w-full items-center gap-4 border-t px-4 py-3">
            {footer.nav?.items.map((item, i) => (
              <Link key={i} href={item.url ?? ''} target={item.target ?? '_self'} className="hover:text-primary">
                {item.icon ? <SmartIcon name={item.icon as string} size={20} /> : null}
              </Link>
            ))}
            <div className="flex-1" />
            {footer.show_theme ? <ThemeToggler /> : null}
            {footer.show_locale ? <LocaleSelector /> : null}
          </div>
        ) : null}
      </SidebarFooter>
    </Sidebar>
  );
}
