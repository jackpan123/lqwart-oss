'use client';

/**
 *   的 sunken 层,用错了)
 * - tab 条 `gap-3 px-2 py-2.5`、每个 tab `h-[46px] flex-1`、图标在上文字在下、
 *   **激活 tab 底部有一个 4×6 的实心小三角**(此前完全没有)
 *   的 `activeAssetTab`),刷新不再弹回 Media
 *
 * 诚实边界:
 * - Music 的 Generate 在面板内真提交(create-music 总线 + 轮询落轨);
 * - Voiceover 的 Generate 跳全功能工作台(音色必须从两库里选,面板内
 *   硬造默认音色=半假功能)—— 代价是那一单**没有 director 标**,产物
 *   进不了故事资源库,详见下方 `onGenerate` 处的 TODO;
 *   (fal-ai/whisper,迁移 0109),Caption 底栏的 `[Auto captions][+]` 与
 *   三源弹层见 `auto-captions-popover.tsx`(无源时它自己不渲染);
 * - 2026-09-06 第三批:Music/Voiceover 已改吃**故事级资源库**
 *   (`GET /api/director/stories/[id]/resources?resourceType=audio`),因此
 *   长出了「生成了还没落轨」的行、`IN USE` 徽章的真对照、`Add to timeline`,
 *   以及失败行三件套(`Generation failed` / `Credits refunded` / `Retry`)。
 *   Media tab 同源(见 director-panel-media-library)。
 *
 * ## 2026-09-07 两池隔离批:打标不再是「有就打」
 *
 * 资产库读面开始按「`job.input` 里有没有 `toolParams.directorStoryId`」把
 * Director 的生成件整体排除(排除谓词在 models/media-asset),两池从此真隔离。
 * 「漏标」的性质因此变了:此前一条没打标的 Director 生成件顶多是「两边都能
 * 看见」,现在是**钱花了、Director 面板里没有、却只出现在 /suite/media**。
 * 本文件的两个漏标口子各自收口:
 *   1. Music 的面板内生成:storyId 缺席时**禁用 Generate**,不再静默降级成
 *      无标提交(此前写的是 `...(storyId ? { toolParams } : {})`);
 *   2. Voiceover 的 Generate 仍跳全局工作台 = **已知漏网**,原因与堵法写在
 *      `onGenerate` 处的 TODO 上,本批没做。
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';

import { isToolAvailable } from '@/config/tools/availability';
import { assetUrl } from '@/shared/blocks/image-suite/asset-url';
import { useJobPoll } from '@/shared/blocks/world-suite/use-job-poll';
import {
  DIRECTOR_RESOURCE_IMPORT_MAX,
  type DirectorBoard,
  type DirectorClip,
  type DirectorResourceKind,
  type DirectorShot,
  type DirectorStoryResource,
} from '@/shared/contracts/director';
import { cn } from '@/shared/lib/utils';

import {
  DirectorPanelAudioLibrary,
  type AudioTrackKind,
} from './director-panel-audio-row';
import { DirectorPanelCaptionRow } from './director-panel-caption-row';
import {
  IconAdd,
  IconCaptionFill,
  IconEnhance1,
  IconMediaFill,
  IconMusicFill,
  IconVoiceoverFill,
} from './director-panel-icons';
import { DirectorPanelMediaLibrary } from './director-panel-media-library';
import {
  useDirectorPanelPrefs,
  type AssetTabKey,
} from './director-panel-prefs';
import {
  DirectorButton,
  DirectorPanelEmptyState,
  PANEL_SURFACE,
} from './director-panel-ui';
import { useDirectorStudioT } from './director-studio-i18n';
import {
  ImportAudioPopover,
  type ImportAudioItem,
} from './import-audio-popover';
import type { PanelAudioItem } from './shot-media';
import type { DirectorBoardApi } from './use-director-board';
import { useDirectorStoryResources } from './use-director-resources';
import type { DirectorTimelineApi } from './use-director-timeline';

export interface DrawerMusicModel {
  slug: string;
  name: string;
  credits: number;
}

/*   音乐/配音为我方多出的两轨)。 */
const TABS = [
  { key: 'shots', label: 'media', icon: IconMediaFill },
  { key: 'music', label: 'music', icon: IconMusicFill },
  { key: 'vo', label: 'voiceover', icon: IconVoiceoverFill },
  { key: 'subtitle', label: 'caption', icon: IconCaptionFill },
] as const satisfies ReadonlyArray<{
  key: AssetTabKey;
  label: string;
  icon: (props: { className?: string }) => React.ReactElement;
}>;

const MEDIA_KINDS = [
  'image',
  'video',
] as const satisfies ReadonlyArray<DirectorResourceKind>;
const AUDIO_KINDS = [
  'audio',
] as const satisfies ReadonlyArray<DirectorResourceKind>;

/** URL 版音频探长(上传流的 probeAudioDurationMs 同款做法,失败回 null)。 */
function probeAudioUrlMs(url: string): Promise<number | null> {
  return new Promise((resolve) => {
    const audio = document.createElement('audio');
    const timer = setTimeout(() => resolve(null), 15_000);
    audio.preload = 'metadata';
    audio.onloadedmetadata = () => {
      clearTimeout(timer);
      resolve(
        Number.isFinite(audio.duration)
          ? Math.round(audio.duration * 1000)
          : null
      );
    };
    audio.onerror = () => {
      clearTimeout(timer);
      resolve(null);
    };
    audio.src = url;
  });
}

/**
 * Music 的面板内生成(真提交 create-music 总线 + 轮询落轨)。
 * "expected never" 实锤)—— 时长在落轨前从产物真探,探不到兜 30s。
 */
function MusicGenerate({
  model,
  storyId,
  onLanded,
  createClip,
}: {
  model: DrawerMusicModel;
  /**
   * 打标位。给了它,这一单才会出现在故事资源库里 —— 在跑的时候 Music tab
   * 就有一条 `Generating…` 的行,而不是「点完什么都没发生、几十秒后突然
   * 冒出一条音轨」。打标的键与 agent 那条路(models/director-media-tools
   *
   * **null 时一律不提交**(2026-09-07 两池隔离批)。它只在板还没加载完的那
   * 几百毫秒里是 null(`board?.story.id`,story 是必填字段);此前那个窗口里
   * 点 Generate 会把整段 `toolParams` 省掉、发出一条**无标**的 create-music
   * 单。隔离之后这条单的下场是:分扣了、Music tab 里永远不出现、只孤零零躺在
   * /suite/media 里。所以宁可把钮按住(带可见理由),也不发这一单 ——
   * 「缺标就静默降级」这条路不许再走回来。
   */
  storyId: string | null;
  onLanded: () => void;
  createClip: DirectorTimelineApi['createClip'];
}) {
  const [open, setOpen] = useState(false);
  const [prompt, setPrompt] = useState('');
  const [jobId, setJobId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const idemRef = useRef<string | null>(null);

  const poll = useJobPoll(jobId, {
    onSettled: (view) => {
      setJobId(null);
      if (view.status === 'completed' && view.assetRefs[0]) {
        const url = assetUrl(view.assetRefs[0]);
        if (!url) return;
        void probeAudioUrlMs(url).then((durationMs) =>
          createClip({
            track: 'bgm',
            kind: 'resource',
            resourceUrl: url,
            resourceType: 'audio',
            timelineStartMs: 0,
            durationMs: durationMs ?? 30_000,
            speed: 1,
            volume: 0.4,
          }).then(() => onLanded())
        );
      } else if (view.status === 'failed') {
        setError('Generation failed — credits were refunded.');
      }
    },
  });

  const submit = async () => {
    /* storyId 是这一单能回到故事资源库的唯一凭据(理由见上方 props 注释)。
       钮那边已经按住了,这里是第二道闸 —— 顺带把 storyId 收窄成 string。 */
    if (!prompt.trim() || jobId || !storyId) return;
    setError(null);
    idemRef.current ??= crypto.randomUUID();
    try {
      const res = await fetch(
        `/api/forms/creations/${encodeURIComponent(`create-music:${model.slug}`)}`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Idempotency-Key': idemRef.current,
          },
          body: JSON.stringify({
            input: {
              tool: 'create-music',
              prompt: prompt.trim(),
              /* 无条件打标。**不许**再退回 `...(storyId ? {…} : {})` 那种
                 条件写法:那正是无标漏网单的来源(见 props 注释)。 */
              toolParams: {
                directorStoryId: storyId,
                directorTrack: 'bgm',
              },
            },
          }),
        }
      );
      const payload = (await res.json()) as {
        data?: { jobId?: string };
        error?: { code?: string };
      };
      if (payload.data?.jobId) {
        idemRef.current = null;
        setJobId(payload.data.jobId);
      } else {
        setError(
          payload.error?.code === 'insufficient_credits'
            ? 'Not enough credits.'
            : 'Submit failed — try again.'
        );
      }
    } catch {
      setError('Submit failed — try again.');
    }
  };

  const busy = jobId != null && poll.status !== 'idle';

  /*
   * 禁用理由。写法照本仓既有的禁用态(`disabled` + `title`,与 DirectorPanelFooter
   * 上 example 只读态的 `generateTitle={lockedTitle}` 同一套):solid 变体自带
   * 灰底灰字的 disabled 皮肤,理由挂 title 上,不新造样式。
   *
   * 只有一种情况会禁:板还没到 = 还不知道这一单该挂在哪个 story 上。那是几百
   * 毫秒的过渡态,不是永久禁用的假钮。
   */
  const blockedReason = storyId
    ? undefined
    : 'Still loading this story — try again in a second.';

  if (!open) {
    return (
      <DirectorButton
        variant="solid"
        icon={IconEnhance1}
        disabled={busy || blockedReason != null}
        title={blockedReason}
        onClick={() => setOpen(true)}
        className="w-full flex-1 justify-center opacity-90 hover:opacity-100 active:opacity-80"
      >
        {busy ? 'Generating…' : 'Generate'}
      </DirectorButton>
    );
  }

  return (
    <div className="flex-1 space-y-2 rounded-[10px] border border-white/10 bg-[#0c0d0e] p-2">
      <textarea
        rows={2}
        value={prompt}
        onChange={(e) => setPrompt(e.target.value)}
        placeholder="Describe the music — mood, genre, instruments…"
        className="w-full resize-none rounded-[8px] bg-white/[0.05] px-2 py-1.5 text-[12px] text-white outline-none placeholder:text-[#6f7479]"
      />
      <div className="flex items-center gap-2">
        <span className="text-[11px] text-[#8a9095]">~0:30 track</span>
        <span className="ml-auto text-[10px] text-[#8a9095]">
          ✦{model.credits} · {model.name}
        </span>
      </div>
      {error ? <p className="text-[11px] text-[#ff7a8a]">{error}</p> : null}
      <div className="flex gap-2">
        <DirectorButton
          variant="soft"
          onClick={() => setOpen(false)}
          className="flex-1 justify-center"
        >
          Cancel
        </DirectorButton>
        <DirectorButton
          variant="solid"
          icon={IconEnhance1}
          /* 折叠钮已经按住,开着的表单理论上到不了这一态;这道禁用是第二层
             保险(与 submit() 里那道同理),别当冗余删掉。 */
          disabled={!prompt.trim() || busy || blockedReason != null}
          title={blockedReason}
          onClick={() => void submit()}
          className="flex-1 justify-center"
        >
          {busy ? 'Generating…' : 'Generate'}
        </DirectorButton>
      </div>
    </div>
  );
}

export function DirectorAssetDrawer({
  board,
  clips,
  musicModel,
  locked,
  createClip,
  onUploadAudio,
  onAddCaption,
  onGenerateMedia,
  onUploadMedia,
  timeline,
  boardApi,
}: {
  board: DirectorBoard | null;
  clips: DirectorClip[];
  musicModel?: DrawerMusicModel | null;
  locked?: boolean;
  createClip: DirectorTimelineApi['createClip'];
  /**
   * 「加到时间轴」走拖拽(要动 director-timeline,见 needsFromOthers)。
   * 保留签名只为不打断现有调用点。
   */
  onAddShot?: (shot: DirectorShot) => void;
  onUploadAudio: (track: AudioTrackKind) => void;
  onAddCaption: () => void;
  /**
   * 我们的创作面板挂在编辑器壳上,面板内够不着 —— 没接就不画这个钮。
   */
  onGenerateMedia?: () => void;
  /**
   * Media tab 的上传。壳已有上传流(`onUploadShotMedia` 那条)就把它接进来;
   * 不接但给了 `boardApi`,面板走内置的「文件 → 末尾场景新建镜头 → 落版本」。
   */
  onUploadMedia?: () => void;
  /** 传了才开字幕的就地编辑 / 插入 / 删除(见 needsFromOthers)。 */
  timeline?: DirectorTimelineApi;
  /** 传了才长出 Media tab 的上传与资源卡菜单里的 `Add to scene ▸`。 */
  boardApi?: DirectorBoardApi;
}) {
  const t = useDirectorStudioT();
  const [prefs, setPrefs] = useDirectorPanelPrefs();
  const tab = prefs.activeAssetTab;
  /**
   * Music / Voiceover 底栏那颗 Upload 开的浮层(2026-09-07 音频导入批)。
   */
  const [audioImportOpen, setAudioImportOpen] = useState(false);
  /** 浮层的锚:抽屉根节点(浮层右边缘落在它左边 4px,见浮层头注「锚定」)。 */
  const drawerRef = useRef<HTMLDivElement>(null);
  /**
   * 刚入池的那一批:落进池子的 URL、导入那一刻用户站在哪条轨,以及那一刻
   * 资源数组的引用。**落点核对不写在 `importAudioAssets` 里**,写在下面那只
   * effect 里 —— `reload()` 只回 `void`,新一页资源是 `setResources` 落进来的,
   * `await reload()` 之后那一行代码读到的可能还是旧数组(重渲染与这条微任务
   * 谁先谁后没有保证;同一类接力竞态在 #419 上栽过一次,不再赌)。所以把旧
   * 引用存下来,等它**换了**再判。
   */
  const [importedBatch, setImportedBatch] = useState<{
    urls: string[];
    track: AudioTrackKind;
    before: DirectorStoryResource[];
  } | null>(null);

  const captionRows = useMemo(
    () =>
      clips
        .filter((c) => c.kind === 'text')
        .sort((a, b) => a.timelineStartMs - b.timelineStartMs),
    [clips]
  );

  const lockedTitle = locked
    ? 'Editing is locked in example projects'
    : undefined;

  const audioTrack: AudioTrackKind = tab === 'music' ? 'bgm' : 'vo';

  /*
   * 故事级资源库(第三批)。两条查询按 tab 分开开:面板一次只显示一个 tab,
   * 拉另一类是白烧一次请求。示例壳(locked)的 story 是静态种子,后端查不到
   * —— 那里不发请求。
   */
  const storyId = board?.story.id ?? null;
  const mediaResources = useDirectorStoryResources(
    storyId,
    MEDIA_KINDS,
    !locked && tab === 'shots'
  );
  const audioResources = useDirectorStoryResources(
    storyId,
    AUDIO_KINDS,
    !locked && (tab === 'music' || tab === 'vo')
  );

  /**
   * `Add to timeline`:把一条还没落轨的音频接到该轨**末尾**。
   *
   * 时长读不出来就当场探一次(`probeAudioUrlMs`);再探不到就不建 clip ——
   * 编一个时长会让时间轴盖住/漏掉真实音频,导出时长也跟着错(与
   * models/director-media-tools 的 `landTrackClipFromJob` 同一条纪律)。
   */
  const addAudioToTimeline = useCallback(
    async (item: PanelAudioItem) => {
      if (!item.url || locked) return;
      const trackClips = clips.filter(
        (c) => c.kind === 'resource' && c.trackId.endsWith(`:${audioTrack}`)
      );
      const startMs = trackClips.reduce(
        (end, c) => Math.max(end, c.timelineStartMs + (c.durationMs ?? 0)),
        0
      );
      const durationMs =
        item.durationMs > 0
          ? item.durationMs
          : ((await probeAudioUrlMs(item.url)) ?? 0);
      if (durationMs <= 0) {
        toast.error("Couldn't read that audio's length — try re-uploading it.");
        return;
      }
      const clipId = await createClip({
        track: audioTrack,
        kind: 'resource',
        resourceUrl: item.url,
        resourceType: 'audio',
        timelineStartMs: startMs,
        durationMs,
        speed: 1,
        volume: audioTrack === 'bgm' ? 0.4 : 1,
      });
      if (!clipId) toast.error('Could not add that to the timeline.');
      else await audioResources.reload();
    },
    [clips, audioTrack, createClip, locked, audioResources]
  );

  /**
   * Import Audio 浮层的交货 —— 把库里选中的那几条**拷贝**进这个故事的素材池
   * (`{action:'import', assetIds}` → `director_story_resource`),与 Media tab
   * 那颗 Upload 走的是同一条 action、同一个端点。
   *
   * 下一步的事(每行自己那颗 `Add to timeline`)。
   *
   * 失败**抛出去**:浮层约定「onConfirm 抛错就不关」,用户能直接重选重试;
   * 静默 resolve 会把浮层关掉,看起来像加成功了。
   *
   * ⚠️ 已知窟窿(本批**只做到「不静默」,没堵住** —— 真堵要动服务端):
   * 池子里那一行的 `audioCategory` 是**服务端按原件的 tool slug 猜**的
   * (`director-resources.ts` 第 4 段 → `audioCategoryOfTool`:含 music → Music,
   * 含 voice/speech → Voiceover,都不含 → null),**与用户导入时站在哪个 tab
   * 无关**。于是有两种落空,常见的是第 1 种:
   *
   *   1. **猜成了另一类**(常态)。站在 Voiceover 里导一条 `create-voice-over`
   *      以外的、slug 含 music 的产物,行落进 Music;反过来同理。
   *      `shot-media.ts` 的 `panelAudioItems` 对**非 null 且不等**的 category
   *      是严格过滤,于是这条在当前 tab 里一条都不出现 —— 浮层关掉、列表没变化,
   *      看起来就是「点了 Confirm,什么都没发生」。库里 create-music /
   *      create-voice-over 的产物都很多,这不是边角。
   *   2. **猜不出**(null,如 `create-sound-effects`)。这一支
   *      `panelAudioItems` 已经开了口(两个 tab 都收),不会凭空消失。
   *
   * 本批对第 1 种的收口只有「说出来」:成功有计数 toast,落到另一个 tab 的
   * 再补一句说落在哪(见下方 `importedBatch` 那只 effect)。**不做自动切 tab**
   * —— 一批里可能两类都有,替用户跳走会把另一半藏起来。
   *
   * 真正的修法仍是那条:导入时按用户当时所在的 tab 往 `director_story_resource`
   * 落一个 `audio_category` 列,读面优先读它、读不到再按 tool 猜(要改
   * `{action:'import'}` 端点与表)。那天到了之后 `shot-media.ts` 里给 null
   * 开的那个口子也可以收回成严格相等 —— **但别在那之前收**。
   *
   * 复核提过「让浮层收一个 category prop、按当前轨过滤库里的音频」。本批没做:
   * 浮层交出来的 `ImportAudioItem` 只有 assetId/url/durationMs/name,**没有
   * tool slug**(见 import-audio-popover.tsx 的 `ImportAudioItem`),前端算不出
   * 落点;要按轨过滤得先动那个文件的契约,不在本轮的「只改一个文件」范围里。
   */
  const importAudioAssets = useCallback(
    async (items: ImportAudioItem[]) => {
      if (!storyId || items.length === 0) return;
      /* 网络层也走 catch→null:抛出去的话浮层只会静静留着,一句话都没有。 */
      const res = await fetch(`/api/director/stories/${storyId}/resources`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          action: 'import',
          assetIds: items.map((item) => item.assetId),
          /*
           * **用户站在哪个 tab,导进来的就归哪个 tab**(2026-09-08)。
           *
           * 不带这一项的话服务端只能拿原件的 tool slug 猜:从 Voiceover 导一条
           * `create-music` 的素材会被猜成 music、落进 Music tab,用户在 Voiceover
           * 里看着「什么都没发生」;`create-sound-effect` 之类猜不出来的更惨 ——
           * 两个 tab 都不显示。而用户的意图本来就写在他站的那个 tab 上。
           */
          audioCategory: audioTrack === 'bgm' ? 'music' : 'voiceover',
        }),
      }).catch(() => null);
      const payload = res
        ? ((await res.json().catch(() => null)) as {
            success?: boolean;
            data?: { imported?: string[]; skipped?: string[] };
          } | null)
        : null;
      if (!payload?.success) {
        /* 一条都没落时服务端才报错(部分成功仍是 200,见路由头注)。 */
        toast.error('Could not add those to the story.');
        throw new Error('director audio import failed');
      }
      const skipped = new Set(payload.data?.skipped ?? []);
      if (skipped.size > 0) {
        /* 部分成功照样入池,只是把没进来的那几条说清楚 —— 不回滚。 */
        toast.warning(
          `${skipped.size} ${skipped.size === 1 ? 'item is' : 'items are'} no longer available.`
        );
      }
      /*
       * 成功也要出声。此前这条路上**只有 error / warning 两支**,成功一句话都
       * 没有,浮层还自己关掉 —— 再叠上上面那条落点问题(导进来的可能压根不在
       * 当前 tab),用户看到的就是「点了 Confirm,什么都没发生」,于是重复点。
       *
       * 数只数**真落进池子的**:服务端把「本来就在池子里」也算进 `imported`
       * (幂等重放对用户是同一件事),所以用 skipped 的补集,别拿
       * `payload.data.imported.length`。
       */
      const landed = items.filter((item) => !skipped.has(item.assetId));
      if (landed.length > 0) {
        toast.success(
          `Added ${landed.length} ${landed.length === 1 ? 'item' : 'items'}.`
        );
        setImportedBatch({
          urls: landed.map((item) => item.url),
          track: audioTrack,
          before: audioResources.resources,
        });
      }
      /* 池子的权威读面是 GET /resources,两个音频 tab 都读它。 */
      await audioResources.reload();
    },
    [storyId, audioTrack, audioResources]
  );

  /**
   * 导入落点核对(音频导入批复核补)。
   *
   * 为什么要有:入池那一行的 `audioCategory` 是服务端按**原件的 tool slug**
   * 猜的,不看用户站在哪个 tab(理由与真修法写在上面 `importAudioAssets` 的
   * 头注里)。猜成另一类时,那条在当前 tab 里被 `panelAudioItems` 严格滤掉,
   * 列表一点变化都没有。这只 effect 不改归属,只把落点说出来 —— 至少用户知道
   * 该去哪个 tab 找。
   *
   * 时机:等 `audioResources.resources` 的**引用换了**(= 重拉真落地了)再判。
   * 拉失败时引用不变,这条就一直不出结论 —— 可以接受:计数那句 toast 已经
   * 说过「加进去了」,这里少一句提示,不会反过来误报。
   */
  useEffect(() => {
    if (!importedBatch) return;
    if (audioResources.resources === importedBatch.before) return;
    setImportedBatch(null);
    const wanted = new Set(importedBatch.urls);
    /* 轨 → category,与 director-panel-audio-row 的 `TRACK_CATEGORY` 同一张表
       (那张表没导出;值域只有两个,这里就地写,别再造第二个常量)。 */
    const here = importedBatch.track === 'bgm' ? 'music' : 'voiceover';
    const elsewhere = audioResources.resources.filter(
      (resource) =>
        resource.kind === 'audio' &&
        resource.url !== null &&
        wanted.has(resource.url) &&
        /* null 两个 tab 都收(shot-media 的口子),不算落到别处。 */
        resource.audioCategory !== null &&
        resource.audioCategory !== here
    ).length;
    if (elsewhere === 0) return;
    const other = here === 'music' ? 'Voiceover' : 'Music';
    toast.info(
      `${elsewhere} ${elsewhere === 1 ? 'item is' : 'items are'} filed under ${other} — open that tab to find ${elsewhere === 1 ? 'it' : 'them'}.`
    );
  }, [importedBatch, audioResources.resources]);

  return (
    <div
      ref={drawerRef}
      className={cn(

        'relative flex h-full flex-col overflow-hidden',
        PANEL_SURFACE
      )}
    >
      <div className="flex shrink-0 items-center gap-3 px-2 py-2.5">
        {TABS.map(({ key, label, icon: Icon }) => {
          const active = tab === key;
          return (
            <button
              key={key}
              type="button"
              title={t(`editor.tabs.${label}`)}
              aria-pressed={active}
              onClick={() => setPrefs({ activeAssetTab: key })}
              className={cn(
                'relative flex h-[46px] min-w-0 flex-1 cursor-pointer flex-col items-center justify-center gap-0.5 px-1 py-2',
                'transition-colors duration-150 ease-out',
                active ? 'text-[#edeef0]' : 'text-[#696e77] hover:text-white'
              )}
            >
              <Icon className="size-4 shrink-0" />
              <span className="overflow-hidden text-[10px] leading-3 font-bold tracking-[0.15px] text-ellipsis whitespace-nowrap">
                {t(`editor.tabs.${label}`)}
              </span>
              {active ? (
                <span
                  aria-hidden
                  className="absolute bottom-0 left-1/2 h-1 w-1.5 -translate-x-1/2 bg-[#edeef0]"
                  style={{ clipPath: 'polygon(50% 0%, 100% 100%, 0% 100%)' }}
                />
              ) : null}
            </button>
          );
        })}
      </div>

      <div className="min-h-0 flex-1">
        {tab === 'shots' ? (
          <DirectorPanelMediaLibrary
            board={board}
            boardApi={boardApi}
            /* 只读示例页没有真 story:不传资源库,组件退回板上投影。 */
            resources={locked ? undefined : mediaResources}
            locked={locked}
            isLoading={board === null}
            onGenerate={onGenerateMedia}
            onUpload={onUploadMedia}
            generateTitle={lockedTitle}
            uploadTitle={lockedTitle}
          />
        ) : null}

        {tab === 'music' || tab === 'vo' ? (
          <DirectorPanelAudioLibrary
            track={audioTrack}
            /* 同上:只读示例页退回时间线 clip 的投影。 */
            resources={locked ? undefined : audioResources}
            clips={clips}
            locked={locked}
            lockedTitle={lockedTitle}
            /*
             * 文件框。本地直传没有丢:它在浮层**网格的第一格**(col-span-2 的
             * `/api/assets/upload`(与图像那面同一条链,传完进库、就地可勾选),
             * **不再**是这条 `pickAudio` 直接落轨的老路。
             *
             * 板还没到(`storyId` 为 null,几百毫秒的过渡态)就退回老路 ——
             * 那一刻入池没有可挂的 story,开一只 Confirm 必然失败的浮层比
             * 直接开文件框更糟。
             */
            onUpload={
              storyId
                ? () => setAudioImportOpen(true)
                : () => onUploadAudio(audioTrack)
            }
            onAddToTimeline={(item) => void addAudioToTimeline(item)}
            /*
             * TODO(两池隔离 · 已知漏网,2026-09-07):这一跳把用户送进**全局**
             * create-voice-over 工作台下单,那一单没有 `toolParams.directorStoryId`
             * —— 于是产物既进不了故事资源库(Voiceover tab 永远不显示它),
             * 又因为无标而照常出现在 /suite/media。花了钱、Director 里看不见,
             * 这是本批唯一还没堵上的**生成侧**漏网口(另一个口子是 Director 内的
             * 上传件,那条 jobId 恒 NULL,要新归属表,本批也没做)。
             *
             * 本批没有改成面板内打标提交,差的不是一句 fetch:
             *   1. **模型**:面板内提交要 formId `create-voice-over:{slug}`,而
             *      TTS 模型是从编辑器壳一路 prop 透下来的(Music 那条走
             *      `drawerMusicModel` → director-timeline.tsx → 本组件的
             *      `musicModel`),抽屉自己拿不到;也没有任何客户端可读的目录
             *      端点可以现拉(`loadAudioToolModelVariants` 是服务端的,
             *      `/api/voices` 只回用户自己的音色)。凭空写死一个 slug =
             *      价表一改就静默错档。
             *   2. **音色**:这一面的音色要从两库(ElevenLabs 40+ / MiniMax 332)
             *      里挑,选择器在 audio-suite/voice-library-panel;面板内硬造一个
             *      默认音色就是半假功能(见本文件头「诚实边界」那条)。
             * 要堵它,二选一,**两条都得动别的文件**:给抽屉补一条 `voModel`
             * prop(照 `musicModel` 的透传路径)并把音色选择器搬进来;或者退一步
             * 让工作台认 URL 上的 `directorStoryId` / `directorTrack` 并原样打进
             * toolParams。在其中一条落地之前,这里保持跳转 —— 别顺手在 URL 上
             * 挂参数装作已经打标了,工作台今天根本不读它。
             */
            onGenerate={
              tab === 'vo'
                ? () => window.open('/suite/create-voice-over', '_blank')
                : undefined
            }
            footerChildren={
              tab === 'music' &&
              isToolAvailable('create-music') &&
              musicModel &&
              !locked ? (
                <MusicGenerate
                  model={musicModel}
                  storyId={storyId}
                  createClip={createClip}
                  onLanded={() => void audioResources.reload()}
                />
              ) : undefined
            }
          />
        ) : null}

        {tab === 'subtitle' ? (
          <div className="flex h-full flex-col gap-2 overflow-x-hidden">
            {captionRows.length === 0 ? (
              <DirectorPanelEmptyState
                title={t('editor.noCaptions')}
                /* 自动转写依赖已退役；保留免费的手动字幕路径。 */
                description={t('editor.manualCaptions')}
              />
            ) : (
              <div className="min-h-0 flex-1 overflow-x-clip overflow-y-auto px-3">
                {captionRows.map((clip, index) => {
                  const next = captionRows[index + 1];
                  const end = clip.timelineStartMs + (clip.durationMs ?? 0);
                  const gap = next
                    ? next.timelineStartMs - end
                    : Number.POSITIVE_INFINITY;
                  return (
                    <div key={clip.id} className="w-full pb-0.5">
                      <DirectorPanelCaptionRow
                        clip={clip}
                        gapToNextMs={gap}
                        readOnly={locked}
                        onCommit={
                          timeline
                            ? (text) =>
                                void timeline.patchClip(clip.id, { text })
                            : undefined
                        }
                        onDelete={
                          timeline
                            ? () => void timeline.deleteClip(clip.id)
                            : undefined
                        }
                        onInsertAfter={
                          timeline
                            ? () =>
                                void timeline.createClip({
                                  track: 'captions',
                                  kind: 'text',
                                  afterClipId: clip.id,
                                  text: '',
                                  timelineStartMs: end,
                                  durationMs: Math.max(
                                    200,
                                    Math.min(
                                      2000,
                                      Number.isFinite(gap) ? gap : 2000
                                    )
                                  ),
                                  speed: 1,
                                  volume: 1,
                                })
                            : undefined
                        }
                      />
                    </div>
                  );
                })}
              </div>
            )}
            {/* 自动转写随 fal 下架，手动字幕继续可用。 */}
            <div className="shrink-0 px-3 pt-1 pb-3">
              <div className="flex items-center gap-1">
                {!locked && storyId ? (
                  <p className="flex-1 text-[11px] text-[#8a9095]">
                    {t('editor.autoCaptionsUnavailable')}
                  </p>
                ) : null}
                <DirectorButton
                  variant="solid"
                  icon={IconAdd}
                  aria-label={t('editor.addCaption')}
                  disabled={locked}
                  title={lockedTitle}
                  onClick={onAddCaption}
                />
              </div>
            </div>
          </div>
        ) : null}
      </div>

      {/*
       * Import Audio 浮层。挂在抽屉里(锚要用抽屉的 rect),但它自己是
       * `fixed` + 一层透明遮罩,所以**不受**抽屉 `overflow-hidden` 的裁切 ——
       * 前提是这条祖先链上没有 transform/filter/backdrop-filter(有的话 fixed
       * 会被降级成相对那个祖先定位,再被裁掉,而且**不报任何错**:本仓已栽三次
       * 的那一类)。
       *
       * 这条链**本批是读代码逐层查的,还没在生产上真开过一次**:
       *   - 抽屉自己的皮 `PANEL_SURFACE`(director-panel-ui.tsx:57)只有
       *     `rounded-[16px]` + 背景渐变 + 一条 inset 高光,三样都不建包含块;
       *   - 往上是 director-timeline.tsx:1630 的
       *     `relative flex min-h-0 flex-1 flex-col gap-3 p-4 pr-[344px]`
       *     与 1619 的 `flex h-full min-h-0 flex-col`,都干净;该文件里唯一的
       *     transform 在 1915 行,是分隔把手**下面**那截时间轴坞里的,不在链上;
       *   - 再往上 director-editor-shell.tsx 全文 grep 不到
       *     transform / backdrop-blur / will-change / perspective。
       *
       * 旁证(**不是**生产实证):同一个抽屉的 Media tab 渲染
       * `DirectorPanelMediaLibrary`(本文件上方 tab === 'shots' 那支),它里面
       * (director-panel-media-library.tsx:656)挂的 `ImportMediaDialog` 就是
       * `fixed inset-0 z-[70]`(import-media-dialog.tsx:623)。它的祖先链是本
       * 浮层这条链的**超集**(多出中间那层 `min-h-0 flex-1` 与 media-library
       * 自己的根),所以那一面若能逃出去,这一面必然也能。但 #454 的提交说明
       * 自己写着「像素批的最终验收必须在渲染态上做,合并部署后再复量」——
       * **那次复量至今没有记录在案**,拿它当「生产验收过」是假话,已订正。
       *
       * 因此本批留一条待办:**上线后必须在生产站真开一次这只浮层**,确认它
       * 是 400×700 而不是被裁成抽屉那 320 宽。
       * **别顺手给抽屉或它的祖先加 transform 动画。**
       *
       * 不矛盾:两者是不同组件。
       */}
      <ImportAudioPopover
        open={audioImportOpen}
        onClose={() => setAudioImportOpen(false)}
        onConfirm={importAudioAssets}
        anchorRef={drawerRef}
        max={DIRECTOR_RESOURCE_IMPORT_MAX}
      />
    </div>
  );
}
