import type { AnchorHTMLAttributes, ComponentProps, ComponentType } from 'react';
import defaultMdxComponents from 'fumadocs-ui/mdx';
import type { MDXComponents } from 'mdx/types';

import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from '@/shared/components/ui/accordion';
import { cn } from '@/shared/lib/utils';

type AnchorProps = AnchorHTMLAttributes<HTMLAnchorElement>;

const isExternal = (href?: string) => Boolean(href && /^(https?:)?\/\//.test(href));

/** External links open in a new tab with rel="nofollow noopener noreferrer". */
function externalProps(href?: string): Partial<AnchorProps> {
  return isExternal(href)
    ? { target: '_blank', rel: 'nofollow noopener noreferrer', className: 'text-primary' }
    : {};
}

function MdxLink(props: AnchorProps) {
  return <a {...externalProps(props.href)} {...props} />;
}

/** Applies the external-link rules to a custom link component. */
export function withNoFollow(Inner: ComponentType<AnchorProps>) {
  function NoFollowLink(props: AnchorProps) {
    return <Inner {...externalProps(props.href)} {...props} />;
  }
  return NoFollowLink;
}

function MdxImage({ src, className, ...props }: ComponentProps<'img'>) {
  // Imported images arrive as objects with a `src` field.
  const resolved =
    typeof src === 'object' && src !== null && 'src' in src ? (src as { src: string }).src : src;
  // eslint-disable-next-line @next/next/no-img-element, jsx-a11y/alt-text
  return <img {...props} src={resolved} className={cn('rounded-lg border', className)} />;
}

function MdxVideo({ className, ...props }: ComponentProps<'video'>) {
  return <video controls loop className={cn('rounded-md border', className)} {...props} />;
}

export function getMDXComponents(overrides?: MDXComponents): MDXComponents {
  const components: MDXComponents = {
    ...defaultMdxComponents,
    a: MdxLink,
    img: MdxImage,
    Video: MdxVideo,
    Accordion,
    AccordionItem,
    AccordionTrigger,
    AccordionContent,
    ...overrides,
  };
  if (overrides?.a && overrides.a !== MdxLink) {
    components.a = withNoFollow(overrides.a as ComponentType<AnchorProps>);
  }
  return components;
}

export const useMDXComponents = getMDXComponents;
