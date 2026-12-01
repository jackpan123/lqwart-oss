import { describe, expect, it } from 'vitest';

import { isSidebarItemActive } from '@/shared/blocks/home/app-sidebar';
import { SIDEBAR_GROUPS } from '@/shared/blocks/home/data';

const tools = SIDEBAR_GROUPS.find((g) => g.label === 'Tools')!.items;
const item = (label: string) => tools.find((i) => i.label === label)!;

describe('sidebar Tools entries', () => {
  it('Video -> /suite/create-video', () => {
    expect(item('Video').href).toBe('/suite/create-video');
  });
  it('Image -> /suite/create-image', () => {
    expect(item('Image').href).toBe('/suite/create-image');
  });
  it.each([
    '/suite/create-image',
    '/suite/create-image/z-image',
    '/suite/image',
  ])('Image lights up on %s', (pathname) => {
    expect(isSidebarItemActive(pathname, item('Image'))).toBe(true);
  });
  it('Image stays off on edit-image', () => {
    expect(isSidebarItemActive('/suite/edit-image', item('Image'))).toBe(false);
  });
});

/** LQW-245: 表驱动 —— 各 pathname 只点亮对应那一格。 */
describe('sidebar Tools tile highlight (LQW-245)', () => {
  const lit = (pathname: string) =>
    tools.filter((i) => isSidebarItemActive(pathname, i)).map((i) => i.label);

  it.each([
    ['/suite/create-video/byte-plus-seedance-2-5', 'Video'],
    ['/suite/animate-video/byte-plus-seedance-2', 'Video'],
    ['/suite/video', 'Video'],
    ['/suite/create-voice-over', 'Audio'],
    ['/suite/create-voice-over/eleven-v3', 'Audio'],
    ['/suite/audio', 'Audio'],
    ['/suite/create-image/z-image', 'Image'],
    ['/suite/image', 'Image'],
    ['/suite/world', 'World'],
    ['/suite/character', 'Character'],
  ])('%s lights only %s', (pathname, label) => {
    expect(lit(pathname)).toEqual([label]);
  });

  it.each([
    '/suite/edit-image',
    '/suite/lip-sync',
    '/suite/image-variations',
    '/home',
  ])('%s lights no tile', (pathname) => {
    expect(lit(pathname)).toEqual([]);
  });
});

