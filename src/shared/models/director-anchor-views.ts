/**
 * 给**已有**锚点补视图(2026-10-23):场景 / 道具的多视角图、角色的 Face ID。
 *
 * 此前只有 create_anchors 一个入口,场景设计师补多视图只能再建一个名叫
 * 「便利店 · 多视图」的新锚点(线上 dst_4f1a3e1b… 实锤):画布上多出三张场景卡,
 * 原卡的「多视角」图位却一直空着;多视图也没拿主图当参考,跟主图未必是同一
 * 个场景。这里改为:
 *
 *   - 以该实体的主图为参考图生成(同一个场景 / 同一张脸);
 *   - 产物**追加到同一个实体**的 refs 第二位(主图之后),封面不动 ——
 *     画布的第二图位(多视角 / 参考)读的正是这一位;
 *   - 作业打标 `toolParams.directorAnchor = { kind, name, view }`:画布据此把
 *     「生成中」挂到对应卡片的第二图位;create_anchors 的认领逻辑跳过带
 *     view 的单(director-anchors.ts adoptableAnchorJobs),不会把多视角图
 *     认成主图。
 *
 * 幂等:种子 = story × entity × view,提示词由实体名 / 描述确定性拼出,所以
 * 跨回合原样重呼收敛成内核 duplicate(零新预留),等单超时后下一回合再调
 * 一次即可把已付费的那张认领回来。
 */
import 'server-only';

import { directorDefaultModel } from '@/shared/contracts/director-model-policy';

import { listStoryEntities, updateCreativeEntity } from './creative-entity';
import {
  listCreativeEntityVersions,
  saveCreativeEntityVersion,
} from './creative-entity-versions';
import {
  submitDirectorGeneration,
  type DirectorSubmitOutcome,
} from './director-media-tools';
import type { TurnJobWaiter } from './director-turn-jobs';
import { fetchImageModelCatalog } from './model-catalog';

export const DIRECTOR_ANCHOR_VIEWS = ['multi_view', 'face_id'] as const;
export type DirectorAnchorView = (typeof DIRECTOR_ANCHOR_VIEWS)[number];

type AnchorKind = 'character' | 'location' | 'prop';

/** creative_entity.kind → 锚点类型(与 director-anchors.ts anchorKindOf 同口径)。 */
function anchorKindOf(kind: string): AnchorKind {
  if (kind === 'world' || kind === 'background') return 'location';
  if (kind === 'character') return 'character';
  return 'prop';
}

/** 哪类锚点能补哪种视图:角色补 Face ID,场景 / 道具补多视角。 */
function viewAllowed(kind: AnchorKind, view: DirectorAnchorView): boolean {
  return view === 'face_id' ? kind === 'character' : kind !== 'character';
}

function viewPrompt(
  kind: AnchorKind,
  view: DirectorAnchorView,
  name: string,
  description: string
): string {
  const about = description ? ` ${description}` : '';
  if (view === 'face_id') {
    return (
      `Face reference of ${name}.${about} ` +
      'The exact same person as the reference image: head-and-shoulders, ' +
      'facing the camera, neutral expression, plain white background, even ' +
      'soft lighting, no text.'
    );
  }
  if (kind === 'location') {
    return (
      `Multi-view sheet of the location ${name}.${about} ` +
      'The exact same set as the reference image — same architecture, layout, ' +
      'props, lighting and time of day — shown in four panels from different ' +
      'camera positions: wide front, reverse angle, side angle, close detail. ' +
      'No people, no text.'
    );
  }
  return (
    `Multi-view sheet of the prop ${name}.${about} ` +
    'The exact same object as the reference image — same shape, materials, ' +
    'colours and markings — shown front, side, back and top on a neutral ' +
    'studio background. No people, no text.'
  );
}

export interface DirectorAnchorViewResult {
  entityId: string;
  view: DirectorAnchorView;
  name: string | null;
  /** 成功时为挂到实体上的视图图 URL。 */
  url: string | null;
  /**
   * 实体已有版本时,把视图加成参考视图后存下的新版本 id(ShotSpec 绑定要用
   * 它的 referenceViewIds);实体没有版本 / 版本没变时为 null。
   */
  versionId?: string | null;
  jobId: string | null;
  pending: boolean;
  error: string | null;
}

export async function addDirectorAnchorViews(params: {
  userId: string;
  storyId: string;
  waiter: TurnJobWaiter;
  aspectRatio: string | null;
  items: { entityId: string; view: DirectorAnchorView }[];
  budgetMs: number;
  modelSlug?: string;
  onSubmitted?: (outcome: DirectorSubmitOutcome) => void;
  onFailed?: (jobId: string) => void;
}): Promise<{ views: DirectorAnchorViewResult[]; modelName: string | null }> {
  const { userId, storyId, waiter, items } = params;
  const failAll = (error: string, modelName: string | null = null) => ({
    modelName,
    views: items.map((item) => ({
      ...item,
      name: null,
      url: null,
      jobId: null,
      pending: false,
      error,
    })),
  });

  let entities: Awaited<ReturnType<typeof listStoryEntities>>;
  try {
    entities = await listStoryEntities(userId, storyId);
  } catch (err) {
    console.error('[director-anchor-views] entity lookup failed', err);
    return failAll('could not read this film’s anchors — try again');
  }
  if (!entities) return failAll('story not found');
  const byId = new Map(entities.map((entity) => [entity.id, entity]));

  const catalog = await fetchImageModelCatalog().catch(() => null);
  const pool = catalog?.createModels ?? [];
  const model = params.modelSlug
    ? pool.find((entry) => entry.slug === params.modelSlug)
    : directorDefaultModel(pool, 'image');
  if (!model) return failAll('no image model is available right now');
  const modelName = model.name ?? model.slug;

  const results = await Promise.all(
    items.map(async (item): Promise<DirectorAnchorViewResult> => {
      const base = { entityId: item.entityId, view: item.view };
      const entity = byId.get(item.entityId);
      if (!entity) {
        return {
          ...base,
          name: null,
          url: null,
          jobId: null,
          pending: false,
          error:
            'that entityId is not an anchor of this film — use an id from list_anchors',
        };
      }
      const kind = anchorKindOf(entity.kind);
      const main = entity.thumbUrl ?? entity.refs[0] ?? null;
      const named = { ...base, name: entity.name };
      if (!viewAllowed(kind, item.view)) {
        return {
          ...named,
          url: null,
          jobId: null,
          pending: false,
          error:
            item.view === 'face_id'
              ? 'face_id is only for characters'
              : 'multi_view is for locations and props; characters take face_id',
        };
      }
      if (!main) {
        return {
          ...named,
          url: null,
          jobId: null,
          pending: false,
          error: 'this anchor has no main image yet — create_anchors it first',
        };
      }

      const outcome = await submitDirectorGeneration({
        userId,
        storyId,
        tool: 'create-image',
        modelSlug: model.slug,
        idempotencySeed: `${storyId}:anchor-view:${entity.id}:${item.view}`,
        referenceImageUrls: [main],
        input: {
          prompt: viewPrompt(
            kind,
            item.view,
            entity.name,
            (entity.description ?? '').slice(0, 300)
          ),
          imageCount: 1,
          aspectRatio:
            item.view === 'face_id' ? '1:1' : (params.aspectRatio ?? '16:9'),
          toolParams: {
            directorAnchor: { kind, name: entity.name, view: item.view },
          },
        },
      });
      if (outcome.ok && outcome.jobId && !outcome.duplicate) {
        params.onSubmitted?.(outcome);
      }
      if (!outcome.ok || !outcome.jobId) {
        return {
          ...named,
          url: null,
          jobId: outcome.jobId ?? null,
          pending: false,
          error: outcome.message ?? outcome.error ?? 'submit failed',
        };
      }

      const snap = await waiter.wait(outcome.jobId, params.budgetMs);
      if (!snap.terminal) {
        return {
          ...named,
          url: null,
          jobId: outcome.jobId,
          pending: true,
          error:
            'still rendering — call add_anchor_views again with the same items next turn to attach it for free',
        };
      }
      const asset = snap.assets.find((a) => a.contentType.startsWith('image/'));
      if (!asset) {
        if (snap.status !== 'SUCCEEDED') params.onFailed?.(outcome.jobId);
        return {
          ...named,
          url: null,
          jobId: outcome.jobId,
          pending: false,
          error: snap.error ?? 'the view image did not come back',
        };
      }
      return {
        ...named,
        url: asset.url,
        jobId: outcome.jobId,
        pending: false,
        error: null,
      };
    })
  );

  /*
   * 串行落库:同一实体可能同时补两种视图,并发 read-modify-write 会互相
   * 覆盖 refs。每次都从最新快照读,视图插在主图之后(第二位),封面不动。
   */
  for (const result of results) {
    if (!result.url) continue;
    try {
      const fresh = (await listStoryEntities(userId, storyId))?.find(
        (entity) => entity.id === result.entityId
      );
      if (!fresh) {
        result.error = 'the anchor vanished before the view could be attached';
        result.url = null;
        continue;
      }
      const main = fresh.thumbUrl ?? fresh.refs[0];
      const rest = fresh.refs.filter(
        (url) => url !== main && url !== result.url
      );
      const refs = [...(main ? [main] : []), result.url, ...rest].slice(0, 8);
      /* 视图身份记在 view_refs 上(0146):画布第二图位与分镜参考图认这个
         标记,不按 refs 顺序猜。 */
      const updated = await updateCreativeEntity(userId, fresh.id, {
        refs,
        viewRefs: { ...fresh.viewRefs, [result.view]: result.url },
      });
      if (!updated) {
        result.error = 'the view rendered but could not be attached';
        result.url = null;
        continue;
      }
      result.versionId = await addViewToCurrentVersion(
        userId,
        fresh.id,
        main ?? null,
        result.url,
        result.view
      );
    } catch (err) {
      console.error('[director-anchor-views] attach failed', err);
      result.error =
        'the view rendered but saving it failed — call add_anchor_views again';
      result.url = null;
    }
  }

  return { views: results, modelName };
}

/**
 * ShotSpec 走版本化的参考视图(compileDirectorShotReferences 只认版本里登记的
 * referenceViews),只挂到 refs 上的视图在那条路上选不到。实体已有当前版本时,
 * 存一个新版本:把视图加进含主图的外观(只有一个外观时就加进它),angle 记
 * other。版本不可变,旧 ShotSpec 仍绑旧版本;新版本 id 回给模型去重绑。
 * 失败只记日志 —— 视图已经挂在实体上,不该因为版本没跟上而报失败。
 */
async function addViewToCurrentVersion(
  userId: string,
  entityId: string,
  mainUrl: string | null,
  viewUrl: string,
  view: DirectorAnchorView
): Promise<string | null> {
  try {
    const state = await listCreativeEntityVersions(userId, entityId);
    const current = state.versions.find(
      (version) => version.id === state.currentRevisionId
    );
    if (!current) return null;
    const spec = structuredClone(current.spec);
    let changed = false;
    for (const appearance of spec.appearances) {
      const views = appearance.referenceViews;
      const owns =
        spec.appearances.length === 1 ||
        (mainUrl !== null && views.some((v) => v.url === mainUrl));
      if (!owns || views.length >= 8 || views.some((v) => v.url === viewUrl))
        continue;
      let id: string = view;
      for (let n = 2; views.some((v) => v.id === id); n++) id = `${view}-${n}`;
      views.push({ id, angle: 'other', url: viewUrl });
      changed = true;
    }
    if (!changed) return null;
    const saved = await saveCreativeEntityVersion(userId, entityId, {
      baseRevisionId: current.id,
      spec,
    });
    return saved.id;
  } catch (err) {
    console.error('[director-anchor-views] version sync failed', err);
    return null;
  }
}
