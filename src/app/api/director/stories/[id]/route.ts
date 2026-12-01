/**
 * `/api/director/stories/[id]` —— 单条 story 的读写面。
 *
 * - `GET`:编辑器壳读单条 story(标题 + brief + 画幅/渲染档锁)。
 * - `PATCH`:就地改名 + 渲染锁(画幅 / 渲染档)+ 连载两本(recap /
 *   cliffhanger,0107)。五个键都可选,只写给出的那几个;一个都没给 =
 *   空补丁,拒。剧集的一集改名不改 project.name(剧名是整部剧的)。
 *
 * ## 为什么 PATCH 收三个键
 *
 * `story.timeline.format.aspect_ratio` 并落库),库里本来就有
 * `director_story.aspect_ratio` / `render_tier` 两列,但此前**唯一的写入方是
 * agent 工具** —— 这条路由只有 GET,人手改不了,于是短暂另开过一条
 * `POST /api/director/exports/render-lock`。story 级的写面归 story 路由,
 * 那条已经并进这里并删除,不让两条端点长期并存。
 *
 * 改名同理:顶栏显示的是 `story.title`,而此前就地改名只写 `project.name`,
 * 用户改完一重拉就**弹回旧名**。`renameDirectorStory` 两张表一起写。
 */
import { z } from 'zod';

import {
  DIRECTOR_ASPECT_RATIOS,
  DIRECTOR_RENDER_TIERS,
  DirectorEpisodeNotesPatchInput,
  DirectorStory,
} from '@/shared/contracts/director';
import { directorStyleById } from '@/shared/contracts/director-styles';
import { errorJson, itemJson } from '@/shared/lib/bff-envelope';
import {
  DirectorEpisodeNotesConflictError,
  getDirectorStory,
  patchDirectorStoryEpisodeNotes,
  patchDirectorStoryRenderLock,
  renameDirectorStory,
} from '@/shared/models/director';
import { getSignUser } from '@/shared/models/user';

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const user = await getSignUser();
    if (!user) return errorJson('unauthenticated', 'sign in required');

    const { id } = await params;
    const story = await getDirectorStory(user.id, id);
    if (!story) return errorJson('validation', 'story not found');

    return itemJson(DirectorStory.parse(story));
  } catch (err) {
    console.error('[api/director/stories/:id] read failed', err);
    return errorJson('internal', 'story lookup failed');
  }
}

const PatchBody = z.object({
  /* 与 project 改名同一上限(空白串会被 trim 掉后被 min(1) 拒)。 */
  title: z.string().trim().min(1).max(120).optional(),
  aspectRatio: z.enum(DIRECTOR_ASPECT_RATIOS).optional(),
  renderTier: z.enum(DIRECTOR_RENDER_TIERS).optional(),
  /* 风格库 id(0144);null = 清掉。只收库里存在的 id。 */
  styleId: z
    .string()
    .refine((id) => directorStyleById(id) !== null, 'unknown style')
    .nullable()
    .optional(),
  /* 对白语言(0143):改编出海建剧时直接锁成英语。 */
  dialogueLanguage: z.string().trim().min(1).max(20).optional(),
  /* 连载两本(0107):null / 空白串 = 清掉;只在剧集上有意义,单体片也收。 */
  ...DirectorEpisodeNotesPatchInput.shape,
});

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const user = await getSignUser();
    if (!user) return errorJson('unauthenticated', 'sign in required');

    const parsed = PatchBody.safeParse(await request.json().catch(() => ({})));
    if (!parsed.success) return errorJson('validation', 'invalid story patch');

    const {
      title,
      aspectRatio,
      renderTier,
      styleId,
      dialogueLanguage,
      recapText,
      cliffhangerText,
      expectedNotes,
    } = parsed.data;
    // A guarded notes update must be one atomic statement, without earlier writes.
    if (
      expectedNotes &&
      (title !== undefined ||
        aspectRatio !== undefined ||
        renderTier !== undefined ||
        styleId !== undefined ||
        dialogueLanguage !== undefined)
    ) {
      return errorJson(
        'validation',
        'save episode notes separately from title or render settings'
      );
    }
    if (
      title === undefined &&
      aspectRatio === undefined &&
      renderTier === undefined &&
      styleId === undefined &&
      dialogueLanguage === undefined &&
      recapText === undefined &&
      cliffhangerText === undefined
    ) {
      return errorJson('validation', 'empty patch');
    }

    const { id } = await params;

    /* 改名与渲染锁是两条独立的 UPDATE(锁那条只写显式给出的列)。
       两个键一起来时先改名 —— 改名失败即"查无此 story",不必再发第二条。 */
    let story = null;
    if (title !== undefined) {
      /* 剧集改名绝不动 project.name(剧名是整部剧的),先读一条判剧集。 */
      const existing = await getDirectorStory(user.id, id);
      if (!existing) return errorJson('validation', 'story not found');
      story = await renameDirectorStory(user.id, id, title, {
        skipProjectRename: existing.episodeNo !== null,
      });
      if (!story) return errorJson('validation', 'story not found');
    }
    if (
      aspectRatio !== undefined ||
      renderTier !== undefined ||
      styleId !== undefined ||
      dialogueLanguage !== undefined
    ) {
      story = await patchDirectorStoryRenderLock(user.id, id, {
        aspectRatio,
        renderTier,
        styleId,
        dialogueLanguage,
      });
      if (!story) return errorJson('validation', 'story not found');
    }
    if (recapText !== undefined || cliffhangerText !== undefined) {
      story = await patchDirectorStoryEpisodeNotes(user.id, id, {
        recapText,
        cliffhangerText,
        expectedNotes,
      });
      if (!story) return errorJson('validation', 'story not found');
    }
    if (!story) return errorJson('validation', 'story not found');

    return itemJson(DirectorStory.parse(story));
  } catch (err) {
    if (err instanceof DirectorEpisodeNotesConflictError) {
      return errorJson('conflict', err.message);
    }
    console.error('[api/director/stories/:id] patch failed', err);
    return errorJson('internal', 'story patch failed');
  }
}
