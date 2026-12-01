/**
 * 锚点域工具(M2 从 director-agent-turn.ts 原样抽取):
 * create_anchors / add_anchor_views / list_anchors / set_anchor_version /
 * present_cast_review。
 *
 * 先把角色定妆表与场地板生成出来当"锚",之后每一镜都带着锚渲染 ——
 * 不做就是我们 08-31 那条广告「四镜四个不同的女人」的结局。
 */
import { z } from 'zod';

import type { DirectorAssetReviewGroup } from '@/shared/contracts/director';
import { CreativeEntityVersionInput } from '@/shared/contracts/director-shot-spec';
import { getUuid } from '@/shared/lib/hash';

import { saveCreativeEntityVersion } from '../creative-entity-versions';
import {
  addDirectorAnchorViews,
  DIRECTOR_ANCHOR_VIEWS,
} from '../director-anchor-views';
import {
  createDirectorAnchors,
  listDirectorAnchors,
  type DirectorAnchor,
} from '../director-anchors';
import {
  fail,
  progressSchema,
  WAIT_IMAGE_MS,
  type DirectorToolContext,
  type DirectorToolDefinition,
} from './common';

export function createCreateAnchorsTool(
  ctx: DirectorToolContext
): DirectorToolDefinition<typeof parameters> {
  const parameters = z.object({
    items: z
      .array(
        z.object({
          kind: z.enum(['character', 'location', 'prop']),
          name: z
            .string()
            .min(1)
            .max(80)
            .describe(
              'The name you will use for this character or set in the script.'
            ),
          description: z
            .string()
            .min(1)
            .max(300)
            .describe(
              'One line of who or what this is — shown to the user on the review card.'
            ),
          appearance: z
            .string()
            .min(1)
            .max(1200)
            .describe(
              'What it looks like. Do NOT write "character sheet" or any layout instruction here — the layout is added for you.'
            ),
          redo: z
            .boolean()
            .optional()
            .describe(
              'Reshoot this anchor with a new look even though one already exists. Costs new credits — leave it off for retries and pick-ups.'
            ),
        })
      )
      .min(1)
      .max(16),
    modelSlug: z
      .string()
      .optional()
      .describe(
        'A slug from catalogue.image; defaults to the flagship quality model. Use a lower tier only when the user explicitly requests it.'
      ),
    progress: progressSchema,
  });
  return {
    name: 'create_anchors',
    description:
      'Create the reference images that lock this film: a character sheet for every character (the same face from several angles plus expressions) and a location plate for every set, plus any hero prop. Call this ONCE with the whole cast and every location, BEFORE you render any shot. Every later shot passes the anchorIds it needs, and that is what keeps the same face and the same set across the film. Calling it again with the same names never bills twice — it adopts the sheet that is already rendering or already done, so when an anchor comes back pending, just call create_anchors again next turn with the same items. Set redo on an item only when the user wants a genuinely new look; that costs new credits.',
    parameters,
    execute: async ({ items, modelSlug }, { toolCallId }) => {
      const { userId, storyId } = ctx;
      const { anchors, modelName } = await createDirectorAnchors({
        userId,
        storyId,
        waiter: ctx.waiter,
        aspectRatio: ctx.getAspectLock(),
        items,
        budgetMs: ctx.budgetMs(WAIT_IMAGE_MS),
        /* 锚点也是真金白银下的单,必须进本回合的 Credits Used 明细
           (审查实锤 F3:8 张定妆表花掉几百分而浮层只列 token 那一条)。 */
        onSubmitted: ctx.recordSpend,
        onFailed: ctx.dropSpend,
        ...(modelSlug ? { modelSlug } : {}),
      });
      const landed = anchors.filter((a) => a.refUrl);
      if (landed.length > 0) {
        /* 一批锚点是**一次**工具调用的产出,所以只有 toolCallId、没有
           单一 jobId(每张定妆表各有各的作业)。真正的逐张进度要等
           `createDirectorAnchors` 长出按条回调的口子 —— 见
           `agent-contract-09`(subagent_* 六种事件仍无写入方)。 */
        ctx.emitMedia(
          'image',
          landed.map((a) => a.refUrl as string),
          { model: modelName ?? undefined, toolCallId }
        );
      }
      /* 在途的定妆表也要进 stillRendering:接力棒据此歇 45s 而不是 5s,
         下一跳同样的 create_anchors 调用会把它们认领回来。 */
      const rendering = anchors.filter((a) => a.pending && a.jobId);
      for (const a of rendering) ctx.stillRendering.add(a.jobId as string);
      return {
        ok: true as const,
        anchors,
        created: landed.length,
        pending: rendering.length,
        failed: anchors.length - landed.length - rendering.length,
      };
    },
  };
}

export function createAddAnchorViewsTool(
  ctx: DirectorToolContext
): DirectorToolDefinition<typeof parameters> {
  const parameters = z.object({
    items: z
      .array(
        z.object({
          entityId: z
            .string()
            .min(1)
            .describe('An anchor entityId from list_anchors / create_anchors.'),
          view: z
            .enum(DIRECTOR_ANCHOR_VIEWS)
            .describe(
              'multi_view for a location or prop (several angles of the same set/object); face_id for a character (front head-and-shoulders of the same face).'
            ),
        })
      )
      .min(1)
      .max(16),
    modelSlug: z
      .string()
      .optional()
      .describe(
        'A slug from catalogue.image; defaults to the flagship quality model.'
      ),
    progress: progressSchema,
  });
  return {
    name: 'add_anchor_views',
    description:
      'Add a view to anchors that ALREADY exist: multi_view images for locations and props, face_id portraits for characters. Each view is rendered from that anchor\'s main image and attached to the SAME anchor (its second slot on the canvas) — never create_anchors a new anchor named like "X · 多视图" for this. When the anchor already has a version, the view is also added to a NEW version as a reference view (returned as versionId) — bind that versionId in set_shot_spec to use it. Calling again with the same items never bills twice; a pending view is picked up for free next turn.',
    parameters,
    execute: async ({ items, modelSlug }, { toolCallId }) => {
      const { views, modelName } = await addDirectorAnchorViews({
        userId: ctx.userId,
        storyId: ctx.storyId,
        waiter: ctx.waiter,
        aspectRatio: ctx.getAspectLock(),
        items,
        budgetMs: ctx.budgetMs(WAIT_IMAGE_MS),
        onSubmitted: ctx.recordSpend,
        onFailed: ctx.dropSpend,
        ...(modelSlug ? { modelSlug } : {}),
      });
      const landed = views.filter((view) => view.url);
      if (landed.length > 0) {
        ctx.emitMedia(
          'image',
          landed.map((view) => view.url as string),
          { model: modelName ?? undefined, toolCallId }
        );
      }
      const rendering = views.filter((view) => view.pending && view.jobId);
      for (const view of rendering)
        ctx.stillRendering.add(view.jobId as string);
      return {
        ok: true as const,
        views,
        attached: landed.length,
        pending: rendering.length,
        failed: views.length - landed.length - rendering.length,
      };
    },
  };
}

export function createListAnchorsTool(
  ctx: DirectorToolContext
): DirectorToolDefinition<typeof parameters> {
  const parameters = z.object({ progress: progressSchema });
  return {
    name: 'list_anchors',
    description:
      'List the anchors already built for this film — do this at the start of a turn so you never re-create a character that already exists, and so you know which anchorIds to pass when you shoot.',
    parameters,
    execute: async () => {
      const anchors = await listDirectorAnchors(ctx.userId, ctx.storyId);
      if (!anchors) return fail('not_found', 'story not found');
      return { ok: true as const, anchors };
    },
  };
}

export function createSetAnchorVersionTool(
  ctx: DirectorToolContext
): DirectorToolDefinition<typeof parameters> {
  const parameters = CreativeEntityVersionInput.extend({
    entityId: z.string(),
    progress: progressSchema,
  });
  return {
    name: 'set_anchor_version',
    description:
      'Save an immutable identity/appearance/reference-view/locale-voice version for an attached asset. Use only its existing refs from list_anchors; label an existing sheet as other rather than inventing separate angles. Preserve old versions. Does not generate or charge.',
    parameters,
    execute: async ({ entityId, spec, baseRevisionId }) => {
      const { userId, storyId } = ctx;
      const anchors = await listDirectorAnchors(userId, storyId);
      if (!anchors?.some((a) => a.entityId === entityId))
        return fail(
          'invalid_input',
          'The asset must be attached to this story'
        );
      return {
        ok: true,
        version: await saveCreativeEntityVersion(userId, entityId, {
          spec,
          baseRevisionId,
        }),
      };
    },
  };
}

export function createPresentCastReviewTool(
  ctx: DirectorToolContext
): DirectorToolDefinition<typeof parameters> {
  const parameters = z.object({
    headline: z
      .string()
      .min(1)
      .max(120)
      .describe(
        'e.g. "Meet the cast & locations" or "Coco & the sets — ready for your eye."'
      ),
    note: z
      .string()
      .max(400)
      .optional()
      .describe('One concrete thing you want the user to eyeball.'),
    progress: progressSchema,
  });
  return {
    name: 'present_cast_review',
    description:
      'Ask for a cast decision only if the user requested involvement or a material creative ambiguity remains. Include the recommended option and reason. Do not use this as a mandatory approval checkpoint in autonomous production. This card ends the turn.',
    parameters,
    execute: async ({ headline, note }) => {
      const { userId, storyId } = ctx;
      const anchors = await listDirectorAnchors(userId, storyId);
      if (!anchors) return fail('not_found', 'story not found');
      const askId = `ask_${getUuid()}`;
      /* 契约上限是最后一道,这里先截断:卡消失比名字被截更糟。 */
      const shape = (anchor: DirectorAnchor, index: number) => ({

        id: anchor.entityId ?? `${anchor.kind}-${index}`,
        kind: 'image' as const,
        url: anchor.refUrl,
        name: anchor.name.slice(0, 100),
        description: anchor.description.slice(0, 500),
      });
      /*
       * characters / locations / props 三个字段 —— 加第四类锚点没有位置放,
       * 契约与卡片两处都得改。现在按 anchor.kind 动态分组、空组不进数组
       */
      const GROUP_LABELS: Record<string, string> = {
        character: 'Characters',
        location: 'Locations',
        prop: 'Props',
      };
      const byKind = new Map<string, DirectorAnchor[]>();
      for (const anchor of anchors) {
        const bucket = byKind.get(anchor.kind);
        if (bucket) bucket.push(anchor);
        else byKind.set(anchor.kind, [anchor]);
      }
      const groups: DirectorAssetReviewGroup[] = [];
      for (const [kind, members] of byKind) {
        if (members.length === 0) continue;
        /* 认不出的新锚点类型也要有人话组名(首字母大写 + 复数),
           而不是把它从卡上吞掉。 */
        const label =
          GROUP_LABELS[kind] ??
          `${kind.charAt(0).toUpperCase()}${kind.slice(1)}s`;
        /* 组 id 用小写复数,与 assetReviewFromCastReview(老 cast_review
           在渲染端才是同一个 key。 */
        groups.push({
          id: label.toLowerCase(),
          label,
          items: members.map(shape),
        });
      }
      ctx.pushEvent({
        kind: 'ui_block',
        payload: {
          blockType: 'asset_review',
          askId,
          title: headline,
          ...(note ? { note } : {}),
          groups,
        },
        messageId: ctx.messageId,
      });
      await ctx.commit();
      ctx.askIds.push(askId);
      ctx.terminateTurn();
      return { ok: true as const, presented: anchors.length };
    },
  };
}
