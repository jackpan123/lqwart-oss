import { describe, expect, it } from 'vitest';

import { getTemplateFilters } from '@/shared/blocks/image-suite/template-filters';

describe('getTemplateFilters · image 域', () => {
  it('汇总页:显示,全量 image 模板,无 hero', () => {
    expect(getTemplateFilters('image')).toEqual({
      show: true,
      resourceType: 'image',
      tools: undefined,
      introTool: undefined,
    });
  });

  it('create-image:显示,只取 text-to-image,hero 取 text-to-image', () => {
    expect(getTemplateFilters('image', 'create-image')).toEqual({
      show: true,
      resourceType: 'image',
      tools: ['text-to-image'],
      introTool: 'text-to-image',
    });
  });

  it.each([
    'image-variations',
    'edit-image',
    'expand-image',
    'image-upscale',
    'change-image-background',
    'multi-view',
    'camera-angle-control',
    'face-swap',
  ])('%s:不显示', (slug) => {
    expect(getTemplateFilters('image', slug)).toEqual({ show: false });
  });
});

describe('getTemplateFilters · video 域', () => {
  it('汇总页:显示,全量 video 模板,无 hero', () => {
    expect(getTemplateFilters('video')).toEqual({
      show: true,
      resourceType: 'video',
      tools: undefined,
      introTool: undefined,
    });
  });

  it.each([
    ['create-video', 'text-to-video'],
    ['animate-video', 'image-to-video'],
  ])('%s:显示,t2v+i2v 合并,hero 取 %s', (slug, intro) => {
    expect(getTemplateFilters('video', slug)).toEqual({
      show: true,
      resourceType: 'video',
      tools: ['image-to-video', 'text-to-video'],
      introTool: intro,
    });
  });

  it.each([
    ['motion-sync', 'motion-sync'],
    ['relight-video', 'relight-video'],
    ['replace-background', 'replace-background'],
  ])('%s:显示,只取 %s', (slug, tool) => {
    expect(getTemplateFilters('video', slug)).toEqual({
      show: true,
      resourceType: 'video',
      tools: [tool],
      introTool: tool,
    });
  });

  it.each([
    'smart-shot',
    'modify-video',
    'reference-video',
    'lip-sync',
    'video-upscale',
    'replace-character',
    'extend-video',
    'add-sound-effect',
    'restyle-video',
  ])('%s:不显示', (slug) => {
    expect(getTemplateFilters('video', slug)).toEqual({ show: false });
  });
});

describe('getTemplateFilters · 其他域', () => {
  it('world:恒显示(自定义视图),hero 取 create-pano', () => {
    expect(getTemplateFilters('world')).toEqual({
      show: true,
      introTool: 'create-pano',
    });
    expect(getTemplateFilters('world', 'create-world')).toEqual({
      show: true,
      introTool: 'create-pano',
    });
  });

  it('character:恒显示(自定义视图),hero 取 create-character', () => {
    expect(getTemplateFilters('character')).toEqual({
      show: true,
      introTool: 'create-character',
    });
  });

  it('audio:不显示', () => {
    expect(getTemplateFilters('audio')).toEqual({ show: false });
    expect(getTemplateFilters('audio', 'create-music')).toEqual({
      show: false,
    });
  });
});
