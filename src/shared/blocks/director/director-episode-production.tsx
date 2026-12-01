'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { Loader2, Play, Settings2, Square } from 'lucide-react';
import { toast } from 'sonner';

import type { AgentChatApi } from '@/shared/blocks/agent-chat/types';
import type { AnimateVideoModel } from '@/shared/blocks/image-suite/video-decor';
import { isAgentTurnTerminalKind } from '@/shared/contracts/agent-chat';
import {
  DirectorAgentSession,
  directorTrackId,
  type DirectorBoard,
  type DirectorClip,
  type DirectorEpisodeList,
} from '@/shared/contracts/director';
import { DIRECTOR_EPISODE_SECONDS_DEFAULT } from '@/shared/contracts/director-episode-duration';
import { directorDefaultModel } from '@/shared/contracts/director-model-policy';
import {
  DIRECTOR_PRODUCTION_RESOLUTIONS,
  DirectorProductionInput,
  directorProductionResolutionFor,
} from '@/shared/contracts/director-production';
import {
  composeVariant,
  creditsForVariant,
} from '@/shared/models/price-variant';

import type { DirectorGenerationCatalog } from './director-action-panel';

/** A complete episode is a product action; the creative brief remains story content. */
export function episodeProductionMessage(
  episodeNo: number,
  title: string,
  seconds: number
): string {
  return `请继续制作第${episodeNo}集《${title}》，交付完整${seconds}秒竖屏短剧成片。复用已经确认的角色、声音和可用素材，按当前制作设置完成本集，让我能直接播放和下载。`;
}

type PricedVideoModel = AnimateVideoModel & {
  creditsByVariant?: Record<string, number>;
};
const CLIP_SECONDS = 10;
const emptyOptions: DirectorProductionInput = {
  videoModelSlug: '',
  resolution: '720p',
  dialogue: true,
  subtitles: true,
  lipSync: true,
  music: false,
  creditLimit: null,
};

export function DirectorEpisodeProduction({
  board,
  clips,
  catalog,
  agent,
}: {
  board: DirectorBoard;
  clips: DirectorClip[];
  catalog: DirectorGenerationCatalog;
  agent: AgentChatApi;
}) {
  const story = board.story;
  const session = DirectorAgentSession.safeParse(agent.session);
  const saved = session.success ? session.data.productionSettings : null;
  const inputOptions = saved
    ? DirectorProductionInput.strip().parse(saved)
    : emptyOptions;
  const [options, setOptions] = useState<DirectorProductionInput>(inputOptions);
  const hydrated = useRef(session.success ? session.data.id : null);
  const [auto, setAuto] = useState(agent.session?.autoMode?.enabled ?? true);
  const [expanded, setExpanded] = useState(false);
  const [starting, setStarting] = useState(false);
  const [data, setData] = useState<DirectorEpisodeList | null>(null);
  const terminal =
    agent.events.filter((event) => isAgentTurnTerminalKind(event.kind)).at(-1)
      ?.seq ?? 0;
  const running = agent.sending || agent.turnRunning === true;

  useEffect(() => {
    if (!session.success || hydrated.current === session.data.id) return;
    hydrated.current = session.data.id;
    setOptions(
      session.data.productionSettings
        ? DirectorProductionInput.strip().parse(session.data.productionSettings)
        : emptyOptions
    );
    setAuto(session.data.autoMode?.enabled ?? true);
  }, [session.success ? session.data.id : null]);

  useEffect(() => {
    let alive = true;
    void fetch(`/api/director/projects/${story.projectId}/episodes`, {
      cache: 'no-store',
    })
      .then((response) => response.json())
      .then((payload) => {
        if (alive && payload.success) setData(payload.data);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [story.projectId, terminal]);

  const models = useMemo(
    () =>
      (catalog.i2v as PricedVideoModel[]).filter(
        (model) =>
          model.durations.includes(CLIP_SECONDS) &&
          model.resolutions.some((value) =>
            (DIRECTOR_PRODUCTION_RESOLUTIONS as readonly string[]).includes(
              value.toLowerCase()
            )
          )
      ),
    [catalog.i2v]
  );
  const model = options.videoModelSlug
    ? models.find((item) => item.slug === options.videoModelSlug)
    : directorDefaultModel(models, 'video');
  const resolutionOptions = (model?.resolutions ?? []).filter((value) =>
    (DIRECTOR_PRODUCTION_RESOLUTIONS as readonly string[]).includes(
      value.toLowerCase()
    )
  );
  const resolution = directorProductionResolutionFor(
    resolutionOptions,
    options.resolution
  );
  const seconds =
    data?.plan?.episodeSeconds ??
    Number(
      story.brief.match(/\[Episode length\]:\s*(\d+)\s*seconds/)?.[1] ??
        DIRECTOR_EPISODE_SECONDS_DEFAULT
    );
  const shots = board.scenes.flatMap((scene) => scene.shots);
  const videoCount = shots.filter((shot) =>
    shot.versions.some(
      (version) =>
        version.id === shot.activeVersionId && version.type === 'video'
    )
  ).length;
  const episode = data?.items.find((item) => item.story.id === story.id);
  const delivered =
    episode?.latestExportStatus === 'done' &&
    !episode.latestExportStale &&
    episode.renderedShotCount === episode.shotCount;
  const voiceCount = clips.filter(
    (clip) => clip.trackId === directorTrackId(story.id, 'vo')
  ).length;
  const captionCount = clips.filter(
    (clip) => clip.trackId === directorTrackId(story.id, 'captions')
  ).length;
  const quote = model
    ? creditsForVariant(model, composeVariant(resolution, false)) *
      (model.unit === 'second' ? CLIP_SECONDS : 1)
    : null;

  const start = async () => {
    if (!model || running || starting || !agent.session) return;
    setStarting(true);
    const settings = {
      ...options,
      videoModelSlug: model.slug,
      resolution: resolution as DirectorProductionInput['resolution'],
    };
    try {
      const savedOk = await agent.updateSession({
        productionSettings: settings,
        autoMode: { enabled: auto },
      });
      if (!savedOk) throw new Error('制作设置未保存，请稍后重试。');
      const sent = await agent.send(
        episodeProductionMessage(story.episodeNo ?? 1, story.title, seconds)
      );
      if (!sent)
        throw new Error('制作未开始，已有结果已保存，请查看导演提示。');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '无法开始制作。');
    } finally {
      setStarting(false);
    }
  };

  return (
    <section
      aria-label="本集制作"
      className="mb-5 rounded-2xl border border-white/15 bg-white/[0.03] p-4"
    >
      <div className="flex items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold text-white">
            第{story.episodeNo}集 · 本集制作
          </h2>
          <p className="mt-1 text-xs text-[#a4a7b1]">
            {seconds}秒 · 竖屏9:16 ·{' '}
            {delivered ? '成片已交付' : running ? '正在制作' : '等待制作或继续'}
          </p>
        </div>
        <button
          type="button"
          aria-label="制作设置"
          onClick={() => setExpanded(!expanded)}
          className="rounded-full p-2 text-[#a4a7b1] hover:bg-white/10"
        >
          <Settings2 size={18} />
        </button>
      </div>
      <ol className="my-4 grid grid-cols-3 gap-2 text-xs">
        <li className="rounded-lg bg-white/5 p-2">
          画面
          <p className="mt-1 text-white">
            {videoCount}/{shots.length} 镜头已生成
          </p>
        </li>
        <li className="rounded-lg bg-white/5 p-2">
          对白与字幕
          <p className="mt-1 text-white">
            {voiceCount}段对白 · {captionCount}段字幕
          </p>
        </li>
        <li className="rounded-lg bg-white/5 p-2">
          成片
          <p className="mt-1 text-white">
            {delivered ? '可播放、下载' : '待合成与验收'}
          </p>
        </li>
      </ol>
      <p className="text-xs leading-5 text-[#a4a7b1]">
        导演读取本集剧情，复用已有角色和素材，完成画面、声音、字幕和成片。默认使用旗舰模型；积分不足时保存进度，购买积分后继续制作。
      </p>
      {expanded ? (
        <div className="mt-4 space-y-3 border-t border-white/10 pt-4">
          <label className="block text-xs text-[#a4a7b1]">
            视频模型
            <select
              aria-label="视频模型"
              value={model?.slug ?? ''}
              onChange={(event) =>
                setOptions({ ...options, videoModelSlug: event.target.value })
              }
              disabled={running || starting}
              className="mt-1 w-full rounded-lg border border-white/15 bg-[#17181c] p-2 text-white"
            >
              {!model && <option value="">所选模型暂不可用，请选择模型</option>}
              {models.map((item) => (
                <option key={item.slug} value={item.slug}>
                  {item.name}
                </option>
              ))}
            </select>
          </label>
          <label className="block text-xs text-[#a4a7b1]">
            画面档位
            <select
              aria-label="画面档位"
              value={resolution}
              onChange={(event) =>
                setOptions({
                  ...options,
                  resolution: event.target
                    .value as DirectorProductionInput['resolution'],
                })
              }
              disabled={running || starting}
              className="mt-1 w-full rounded-lg border border-white/15 bg-[#17181c] p-2 text-white"
            >
              {resolutionOptions.map((value) => (
                <option key={value} value={value.toLowerCase()}>
                  {value.toLowerCase()}
                </option>
              ))}
            </select>
          </label>
          <div className="flex flex-wrap gap-4 text-xs text-white">
            {(
              [
                ['dialogue', '中文对白'],
                ['subtitles', '中文字幕'],
                ['lipSync', '对白口型'],
                ['music', '背景音乐'],
              ] as const
            ).map(([key, label]) => (
              <label key={key} className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={options[key]}
                  disabled={running || starting}
                  onChange={(event) =>
                    setOptions({ ...options, [key]: event.target.checked })
                  }
                />
                {label}
              </label>
            ))}
          </div>

          <p className="text-xs leading-5 text-[#a4a7b1]">
            上限包含导演聊天与素材费用，跨续作保留；达到上限会暂停并保存已有结果。故事输入无需填写积分。
          </p>
        </div>
      ) : null}
      <p className="mt-3 text-xs text-[#a4a7b1]">
        {model && quote !== null
          ? `${model.name} · ${resolution} · 每个${CLIP_SECONDS}秒镜头${quote}积分（独立对白）`
          : '暂时没有可执行的视频模型'}
        。导演、新画面、声音和口型另按实际用量结算，已有素材复用，合成免费。
      </p>
      {options.creditLimit !== null ? (
        <p className="mt-1 text-xs text-[#a4a7b1]">
          当前新增支出上限：{options.creditLimit}积分
        </p>
      ) : null}
      <div className="mt-4 flex flex-wrap items-center gap-3">
        <label className="flex items-center gap-2 text-xs text-white">
          <input
            aria-label="自动完成本集"
            type="checkbox"
            checked={auto}
            disabled={running || starting}
            onChange={(event) => setAuto(event.target.checked)}
          />
          {auto ? '自动完成本集' : '关键创作选择先问我'}
        </label>
        {running ? (
          <button
            type="button"
            onClick={() => agent.stopRelay()}
            className="ml-auto flex items-center gap-2 rounded-full border border-white/20 px-4 py-2 text-xs text-white"
          >
            <Square size={12} />
            停止制作
          </button>
        ) : (
          <button
            type="button"
            onClick={() => void start()}
            disabled={
              !model ||
              !agent.configured ||
              !agent.session ||
              starting ||
              delivered
            }
            className="ml-auto flex items-center gap-2 rounded-full bg-white px-4 py-2 text-xs font-semibold text-black disabled:opacity-40"
          >
            {starting ? (
              <Loader2 size={14} className="animate-spin" />
            ) : (
              <Play size={14} />
            )}{' '}
            {delivered
              ? '本集已交付'
              : agent.events.length > 0
                ? '继续完成本集'
                : '开始制作本集'}
          </button>
        )}
        {delivered && episode?.latestExportId ? (
          <a
            href={`/api/director/exports/${episode.latestExportId}/download`}
            className="text-xs text-white underline"
          >
            下载本集成片
          </a>
        ) : null}
      </div>
    </section>
  );
}
