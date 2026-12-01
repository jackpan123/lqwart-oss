/**
 * template / template_tool_intro(0050)的 PGlite 级测试:迁移链真跑,
 * 所以每条断言同时在验迁移本身(表在、CHECK 在、索引不挡插入)。
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { sql } from 'drizzle-orm';

import * as schema from '@/config/db/schema.postgres';

import { createKernelTestDb, expectRejects, type KernelTestDb } from '../kernel/helpers';

let testDb: KernelTestDb;
vi.mock('@/core/db', () => ({ db: () => testDb }));
vi.mock('@/config/db/schema', () => import('@/config/db/schema.postgres'));
vi.stubEnv('NEXT_PUBLIC_MEDIA_BASE_URL', 'https://media.test');

beforeEach(async () => {
  ({ db: testDb } = await createKernelTestDb());
});

function row(overrides: Partial<typeof schema.template.$inferInsert> = {}) {
  return {
    id: 'tpl-1',
    resourceType: 'video',
    tool: 'text-to-video',
    name: 'A',
    prompt: 'p',
    formId: 'byte-plus-seedance-2:text2video',
    originInput: { prompt: 'p', duration: 5 },
    content: {
      cover: { r2Key: 'templates/v1/video/tpl-1/cover.webp', width: 1280, height: 720 },
      video: { r2Key: 'templates/v1/video/tpl-1/video.mp4', width: 1280, height: 720, duration: 5 },
    },
    sortOrder: 10,
    source: 'builtin',
    ...overrides,
  } satisfies typeof schema.template.$inferInsert;
}

describe('0050 迁移', () => {
  it('template 表可写可读,默认 status=live', async () => {
    await testDb.insert(schema.template).values(row());
    const [got] = await testDb.select().from(schema.template);
    expect(got.status).toBe('live');
    expect(got.content).toMatchObject({ video: { duration: 5 } });
  });

  it('resource_type / status / source 受 CHECK 约束', async () => {
    // 0051:character 放行(PR-5 角色模板入表),audio 仍被拒。
    await testDb.insert(schema.template).values(
      row({
        id: 'c-ok',
        resourceType: 'character',
        tool: 'create-character',
        formId: null,
        originInput: { prompt: 'p', style: 'Pixar', model: 'nano-banana-pro' },
        content: { cover: { r2Key: 'templates/v1/character/c-ok/cover.webp' }, style: 'Pixar' },
      })
    );
    await expectRejects(
      testDb.insert(schema.template).values(row({ resourceType: 'audio' as never })),
      /ck_template_resource_type|CHECK/i
    );
    await expectRejects(
      testDb.insert(schema.template).values(row({ status: 'draft' as never })),
      /ck_template_status|CHECK/i
    );
    await expectRejects(
      testDb.insert(schema.template).values(row({ source: 'x' as never })),
      /ck_template_source|CHECK/i
    );
  });

  it('template_tool_intro 以 tool 为主键', async () => {
    await testDb.insert(schema.templateToolIntro).values({
      tool: 'text-to-video',
      title: 'Text to Video',
      description: 'Turn any idea into a cinematic video',
      previewVideoR2Key: 'templates/v1/intro/text-to-video.mp4',
    });
    await expectRejects(
      testDb.insert(schema.templateToolIntro).values({ tool: 'text-to-video', title: 'dup' }),
      /UNIQUE|PRIMARY KEY|duplicate key/i
    );
    const result = await testDb.execute<{ count: string }>(
      sql`select count(*)::text as count from template_tool_intro`
    ).then((r) => r as any);
    const [{ count }] = result.rows;
    expect(count).toBe('1');
  });
});

const { listTemplates, getTemplate, getToolIntro, upsertSyncedTemplates, upsertToolIntros,
  listTemplatesAdmin, updateTemplate, deleteTemplate, createTemplate,
  encodeTemplateCursor, decodeTemplateCursor, presetFromRow } = await import(
  '@/shared/models/template'
);

async function seedMany() {
  await testDb.insert(schema.template).values([
    row({ id: 'v-1', tool: 'text-to-video', sortOrder: 30 }),
    row({ id: 'v-2', tool: 'image-to-video', sortOrder: 20 }),
    row({ id: 'v-3', tool: 'motion-sync', sortOrder: 10 }),
    row({ id: 'v-4', tool: 'text-to-video', sortOrder: 10 }),
    row({ id: 'v-hidden', tool: 'text-to-video', sortOrder: 99, status: 'hidden' }),
    row({ id: 'i-1', resourceType: 'image', tool: 'text-to-image', sortOrder: 5,
      formId: 'create-image:reference:nano-banana-pro',
      originInput: { prompt: 'p', aspectRatio: '16:9', resolution: '2k', imageCount: 2, autoEnhancePrompt: true,
        visualReferences: [{ imageUrl: 'https://media.test/templates/v1/image/i-1/input-0.webp' }] } }),
  ]);
}

describe('listTemplates', () => {
  it('按 resourceType + tools 过滤,hidden 不出,顺序 sort_order desc, id desc', async () => {
    await seedMany();
    const all = await listTemplates({ resourceType: 'video', pageSize: 50 });
    expect(all.items.map((i) => i.id)).toEqual(['v-1', 'v-2', 'v-4', 'v-3']);
    const merged = await listTemplates({ resourceType: 'video', tools: ['image-to-video', 'text-to-video'], pageSize: 50 });
    expect(merged.items.map((i) => i.id)).toEqual(['v-1', 'v-2', 'v-4']);
    const ms = await listTemplates({ resourceType: 'video', tools: ['motion-sync'], pageSize: 50 });
    expect(ms.items.map((i) => i.id)).toEqual(['v-3']);
  });

  it('游标翻页:pageSize=2 三页取完,末页 hasMore=false', async () => {
    await seedMany();
    const p1 = await listTemplates({ resourceType: 'video', pageSize: 2 });
    expect(p1.items.map((i) => i.id)).toEqual(['v-1', 'v-2']);
    expect(p1.hasMore).toBe(true);
    const c1 = decodeTemplateCursor(p1.nextCursor!)!;
    const p2 = await listTemplates({ resourceType: 'video', pageSize: 2, cursor: c1 });
    expect(p2.items.map((i) => i.id)).toEqual(['v-4', 'v-3']);
    expect(p2.hasMore).toBe(false);
    expect(p2.nextCursor).toBeNull();
  });

  it('presetFromRow:R2 键 → 公开 URL,图像设置从 originInput 推导', async () => {
    await seedMany();
    const preset = presetFromRow((await getTemplate('i-1'))!);
    expect(preset.poster).toBe('https://media.test/templates/v1/video/tpl-1/cover.webp');
    expect(preset.refs).toEqual(['https://media.test/templates/v1/image/i-1/input-0.webp']);
    expect(preset.canonicalModelId).toBe('gemini-3-pro-image');
    expect(preset.aspectRatio).toBe('16:9');
    expect(preset.resolutionTier).toBe('2K');
    expect(preset.imageCount).toBe(2);
    expect(preset.autoPolish).toBe(true);
    const video = presetFromRow((await getTemplate('v-1'))!);
    expect(video.videoUrl).toBe('https://media.test/templates/v1/video/tpl-1/video.mp4');
    expect(video.videoDuration).toBe(5);
    expect(video.resourceType).toBe('video');
    expect(video.tool).toBe('text-to-video');
  });

  it('presetFromRow:world 行投影 panoUrl / inputImageUrl,poster 取 cover;非 world 行没有这两个键', async () => {
    await seedMany();
    await testDb.insert(schema.template).values(
      row({
        id: 'w-1',
        resourceType: 'world',
        tool: 'create-pano',
        name: 'Mountain Lake at Sunset',
        prompt: 'long caption',
        formId: null,
        sortOrder: 1,
        originInput: {
          inputType: 'image',
          prompt: 'short prompt',
          imageUrl: 'https://media.test/templates/v1/world/w-1/inputImage.png',
        },
        content: {
          cover: { r2Key: 'templates/v1/world/w-1/cover.webp' },
          pano: { r2Key: 'templates/v1/world/w-1/pano.png' },
          inputImage: { r2Key: 'templates/v1/world/w-1/inputImage.png' },
          worldId: 'wid-1',
          sourceWorldUrl: 'https://marble.worldlabs.ai/world/x',
        },
      })
    );
    const world = presetFromRow((await getTemplate('w-1'))!);
    expect(world.resourceType).toBe('world');
    expect(world.tool).toBe('create-pano');
    expect(world.name).toBe('Mountain Lake at Sunset');
    expect(world.prompt).toBe('long caption');
    expect(world.poster).toBe('https://media.test/templates/v1/world/w-1/cover.webp');
    expect(world.panoUrl).toBe('https://media.test/templates/v1/world/w-1/pano.png');
    expect(world.inputImageUrl).toBe('https://media.test/templates/v1/world/w-1/inputImage.png');
    expect(world.videoUrl).toBeUndefined();
    const video = presetFromRow((await getTemplate('v-1'))!);
    expect('panoUrl' in video).toBe(false);
    expect('inputImageUrl' in video).toBe(false);
  });

  it('presetFromRow:character 行投影 style,poster 取 cover;非 character 行没有 style 键', async () => {
    await seedMany();
    await testDb.insert(schema.template).values(
      row({
        id: 'char-blake',
        resourceType: 'character',
        tool: 'create-character',
        name: 'Blake',
        prompt: 'Full body shot of a rugged pirate captain',
        formId: null,
        sortOrder: 23,
        originInput: { prompt: 'Full body shot of a rugged pirate captain', style: 'Photorealistic', model: 'nano-banana-pro' },
        content: { cover: { r2Key: 'templates/v1/character/char-blake/cover.webp' }, style: 'Photorealistic' },
      })
    );
    const preset = presetFromRow((await getTemplate('char-blake'))!);
    expect(preset.resourceType).toBe('character');
    expect(preset.tool).toBe('create-character');
    expect(preset.name).toBe('Blake');
    expect(preset.style).toBe('Photorealistic');
    expect(preset.poster).toBe('https://media.test/templates/v1/character/char-blake/cover.webp');
    const page = await listTemplates({ resourceType: 'character', pageSize: 100 });
    expect(page.items.map((i) => i.id)).toEqual(['char-blake']);
    const video = presetFromRow((await getTemplate('v-1'))!);
    expect('style' in video).toBe(false);
  });
});

describe('cursor', () => {
  it('往返一致;坏 token 返回 null', () => {
    const token = encodeTemplateCursor({ sortOrder: 3, id: 'abc' });
    expect(decodeTemplateCursor(token)).toEqual({ sortOrder: 3, id: 'abc' });
    expect(decodeTemplateCursor('not-base64url!!')).toBeNull();
    expect(decodeTemplateCursor(Buffer.from('{"x":1}').toString('base64url'))).toBeNull();
  });
});

describe('sync upsert', () => {
  it('重跑覆盖同步字段但不覆盖 status', async () => {
    await upsertSyncedTemplates([row({ id: 's-1', name: 'old', sortOrder: 1 })]);
    await updateTemplate('s-1', { status: 'hidden' });
    await upsertSyncedTemplates([row({ id: 's-1', name: 'new', sortOrder: 2 })]);
    const got = await getTemplate('s-1');
    expect(got?.name).toBe('new');
    expect(got?.sortOrder).toBe(2);
    expect(got?.status).toBe('hidden');
    expect(got?.syncedAt).toBeInstanceOf(Date);
  });

  it('intro upsert + getToolIntro 投影 URL', async () => {
    await upsertToolIntros([{ tool: 'text-to-video', title: 'Text to Video', description: 'd',
      previewVideoR2Key: 'templates/v1/intro/text-to-video.mp4' }]);
    expect(await getToolIntro('text-to-video')).toEqual({
      tool: 'text-to-video', title: 'Text to Video', description: 'd',
      previewVideoUrl: 'https://media.test/templates/v1/intro/text-to-video.mp4',
    });
    expect(await getToolIntro('nope')).toBeNull();
  });
});

describe('admin', () => {
  it('listTemplatesAdmin 分页 + 筛选含 hidden;update/delete/create', async () => {
    await seedMany();
    const page = await listTemplatesAdmin({ resourceType: 'video', page: 1, limit: 3 });
    expect(page.total).toBe(5);
    expect(page.items).toHaveLength(3);
    const hidden = await listTemplatesAdmin({ status: 'hidden', page: 1, limit: 10 });
    expect(hidden.items.map((i) => i.id)).toEqual(['v-hidden']);
    await updateTemplate('v-3', { name: 'renamed', sortOrder: 77 });
    expect((await getTemplate('v-3'))?.name).toBe('renamed');
    await deleteTemplate('v-3');
    expect(await getTemplate('v-3')).toBeUndefined();
    const created = await createTemplate(row({ id: 'manual-1', source: 'manual' }));
    expect(created.source).toBe('manual');
  });
});
