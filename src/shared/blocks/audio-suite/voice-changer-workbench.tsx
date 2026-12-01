'use client';

/**
 * Voice Changer 工作台(`/suite/voice-changer[/{model}]`)。
 *
 * 逐层对位:h56 头 → Audio Model 行 → `1. Upload…` 卡 → `2. Select Voice` 卡 →
 * Voice Control 三滑杆 → 粘底 Generate。区块间 8px、字段列自带 6px 内距,加上滚动
 * 区的 px-2 一共 14px —— 量出来的数,别按「看着像 16」去凑整。
 *
 * ⚠️ 两处任务口述与规格不符,**一律以规格为准**(并在这里留证据,免得下一个人
 * 以为是写漏了):
 *    Style Exaggeration 0.00,规格 line 144–209),不是一根。
 *    规格 line 110–124),不是一句 "Browse available voices" 的空态。
 *
 * 扣 5 分 CAPTURED。价签来自 **model_price 投影**,不是 data.ts 那个 1。
 *
 * ⚠️ 头注**曾经**写着「本面不接真实生成」,而代码 2026-08-17 就接上了 ——
 * 注释比代码晚了一整轮,改这一面时请连注释一起改。
 * (2026-09-01 批⑥又抓到同款陈年段:「不落库、不打后端、没有任何可提交的
 * 东西」—— 全部过时,已删。现实是:选中文件即走 useAudioUpload 真传 R2,
 * Generate 真提交、真扣分。)
 *
 * `max(1, ceil(duration)) × 1 分·秒` —— 价签 = 源音频秒数。我们:
 * unit='second'(18 分/秒),秒数由前端从媒体元数据探出并 `min(ceil, 30)`
 * 收口(30 = kernel MAX_BILLABLE_SECONDS,见下方常量注),价签与实扣同一
 * 公式。表单其余状态仍在本地 useState,刷新即弃。
 */
import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';

import { AssetLibrary } from '@/shared/blocks/image-suite/asset-library';
import { ImageHistoryDialog } from '@/shared/blocks/image-suite/image-history-dialog';
import { SuiteDock } from '@/shared/blocks/image-suite/suite-dock';
import { SuiteShell } from '@/shared/blocks/image-suite/suite-shell';
import {
  MEDIA_UPLOAD_MAX_BYTES,
  MEDIA_UPLOAD_MAX_MB,
} from '@/shared/lib/upload-limits';

import { AUDIO_SUITE_ROUTE, type AudioToolConfig } from './data';
import {
  GenerateBar,
  ModelRow,
  SectionCard,
  SliderRow,
  VoicePickerRow,
  WorkbenchHeader,
} from './fields';
import { ElevenLabsMarkIcon } from './icons';
import type { AudioToolModel } from './tool-model';
import {
  AudioPlayerTile,
  AudioUploadDropIcon,
  VideoPreviewTile,
} from './upload-tile';
import { useAudioGeneration } from './use-audio-generation';
import { useAudioUpload } from './use-audio-upload';
import { DEFAULT_ELEVEN_VOICE } from './voice-data';
import { VoiceLibraryOverlay, type PickedVoice } from './voice-library-overlay';

/* ------------------------------------------------------------------ *
 * 常量
 * ------------------------------------------------------------------ */

/**
 * 源文件体积上限。
 **/
const MAX_SOURCE_BYTES = MEDIA_UPLOAD_MAX_BYTES;

const DROPZONE_HEIGHT = 144;

/**
 * 单 job 计费秒数上限 —— 与 kernel accept.ts 的 `MAX_BILLABLE_SECONDS`、
 * audio-forms voice-changer 的 `durationRange.max` 同一个 30。本面自 0072 起
 * 源音频按 30s 封顶收;元数据探不出时**不送 duration**,内核按 fail-closed
 * 的 30s 收,价签显示同一个数 —— 三处一个数,账实一致(0071 motion 池同款
 * 先例,video-suite/workbench.tsx 的 billedSeconds 注)。
 */
const MAX_BILLABLE_SECONDS = 30;

type VoiceControlKey = 'stability' | 'similarity' | 'style';

/**
 * Voice Control 的三根滑杆。
 *
 * `value` 是 **ElevenLabs 原生 `voice_settings` 默认值**(stability 0.5 /
 *
 * aria-valuemin/max,端点那两个 `<p>` 在规格里只剩宽度(78/68、23/27、30/73)。
 * 这里按 ElevenLabs 官方取值域(0–1)与官方端点用词填,12px font-medium 下的
 * 文字宽度也对得上(`More variable`≈78 / `More stable`≈68 / `Low`≈23 /
 *
 * 套 ElevenLabs 参数 —— 不是复制粘贴时忘了改。
 */
const VOICE_CONTROLS: {
  key: VoiceControlKey;
  title: string;
  min: number;
  max: number;
  value: number;
  minLabel: string;
  maxLabel: string;
}[] = [
  {
    key: 'stability',
    title: 'Stability',
    min: 0,
    max: 1,
    value: 0.5,
    minLabel: 'More variable',
    maxLabel: 'More stable',
  },
  {
    key: 'similarity',
    title: 'Similarity Boost',
    min: 0,
    max: 1,
    value: 0.75,
    minLabel: 'Low',
    maxLabel: 'High',
  },
  {
    key: 'style',
    title: 'Style Exaggeration',
    min: 0,
    max: 1,
    value: 0,
    minLabel: 'None',
    maxLabel: 'Exaggerated',
  },
];

/** 默认值只登记在 `VOICE_CONTROLS` 一处,初始 state 由它派生(免得两份数字打架)。 */
const VOICE_CONTROL_DEFAULTS = Object.fromEntries(
  VOICE_CONTROLS.map((control) => [control.key, control.value])
) as Record<VoiceControlKey, number>;

/* ------------------------------------------------------------------ *
 * 源文件投放区
 * ------------------------------------------------------------------ */

type PickedSource = {
  name: string;
  /** 字节。素材库选来的那一路拿不到,null = 不显示体积那一段。 */
  size: number | null;
  /** 决定预览用 `<audio>` 还是 `<video>`;拿不准时按音频渲染(只有波形条,不会糊)。 */
  kind: 'audio' | 'video';
  /**
   * 本地选中时是 `URL.createObjectURL` 的临时地址(只活在这一个标签页里);
   * 从素材库选来时就是 R2 的公网地址(**不能 revoke**)。
   */
  url: string;
};

/** 从 URL 尾段反推一个能看的文件名(素材库选来的那一路)。 */
function fileNameFromUrl(url: string): string {
  try {
    const path = new URL(url, 'http://localhost').pathname;
    return decodeURIComponent(path.split('/').pop() || 'Audio from library');
  } catch {
    return 'Audio from library';
  }
}

function formatSize(bytes: number): string {
  const mb = bytes / (1024 * 1024);
  return mb >= 1
    ? `${mb.toFixed(1)} MB`
    : `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

/**
 * `1. Upload a voice audio or video file` 卡里的 144 高投放区。
 *
 * `w-full h-full relative cursor-pointer` 这层空壳,line 89),再往下的图标与两行
 * 沿用本仓库视频域投放区(video-suite/fields.tsx 的 `VideoUploadField`)的既有
 *
 * ⚠️ 末句「不做直传:audio lane 还不存在」也过时了:这一面 2026-08-17 起选中文件
 * 即走 `useAudioUpload` 真传 R2(提交送的是那条公网地址)。2026-08-31 就地改对。
 */
function SourceDropzone({
  value,
  onPick,
  onPickHistory,
  onClear,
}: {
  value: PickedSource | null;
  onPick: (file: File) => void;
  /** 副行那颗 `History`:开共用的素材库浮层(kinds=['audio','video'])。 */
  onPickHistory: () => void;
  onClear: () => void;
}) {
  const [dragOver, setDragOver] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const input = (
    <input
      ref={fileRef}
      type="file"
      accept="audio/*,video/*"
      className="hidden"
      onChange={(event) => {
        const file = event.target.files?.[0];
        if (file) onPick(file);
        // 清空 value:同一个文件连选两次也要触发 change(不清就只响一次)。
        event.target.value = '';
      }}
    />
  );

  if (value) {
    /*
     * ~~原生 <audio>/<video controls> + 文件名行 + 两枚常驻钮~~ —— 2026-09-01
     * 挖全了(见 upload-tile.tsx):音频是封面波形播放瓦片、视频是模糊底
     * 居中播放器,动作组是 hover 右上 Upload / History / Remove 三键
     * TileActions 只做 hover 档,移动端整块仍可换文件:hover 键之外,
     * 隐藏 input 还挂在这层,点 Upload 键才触发,不与播放器抢点击)。
     */
    return (
      <div style={{ height: DROPZONE_HEIGHT }} className="relative w-full">
        {input}
        {value.kind === 'video' ? (
          <VideoPreviewTile
            src={value.url}
            onUpload={() => fileRef.current?.click()}
            onHistory={onPickHistory}
            onRemove={onClear}
          />
        ) : (
          <AudioPlayerTile
            src={value.url}
            onUpload={() => fileRef.current?.click()}
            onHistory={onPickHistory}
            onRemove={onClear}
          />
        )}
      </div>
    );
  }

  return (
    // 用 div + role=button 而不是 <button>:里面要塞一个隐藏的 <input type=file>,
    // 交互控件套交互控件在 Safari 上会让点击落不到 input.click()。
    <div
      role="button"
      tabIndex={0}
      aria-label="Upload a voice audio or video file"
      onClick={() => fileRef.current?.click()}
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          fileRef.current?.click();
        }
      }}
      onDragOver={(event) => {
        event.preventDefault();
        setDragOver(true);
      }}
      onDragLeave={() => setDragOver(false)}
      onDrop={(event) => {
        event.preventDefault();
        setDragOver(false);
        const file = event.dataTransfer.files?.[0];
        if (file) onPick(file);
      }}
      style={{ height: DROPZONE_HEIGHT }}
      className={`flex w-full cursor-pointer flex-col items-center justify-center gap-3 overflow-clip rounded-[12px] border border-dashed px-2 text-center transition-colors duration-300 ${
        dragOver
          ? 'border-white/50 bg-white/5'
          : 'border-[rgba(211,237,248,0.11)] bg-[#101112] hover:border-white/30'
      }`}
    >
      {input}
      <AudioUploadDropIcon />
      <div className="flex w-full flex-col items-center gap-0.5">
        <p className="text-[13px] leading-[20px] font-medium text-[#edeef0]">
          Upload or choose an audio file
        </p>
        <p className="text-[12px] leading-4 text-[#43484e]">
          Audio or video files up to {MEDIA_UPLOAD_MAX_MB}MB
        </p>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ *
 * 工作台
 * ------------------------------------------------------------------ */

export function VoiceChangerWorkbench({
  tool,
  model,
}: {
  tool: AudioToolConfig;
  /** registry 投影;null = 这一面未上架(Generate 置灰)。 */
  model: AudioToolModel | null;
}) {
  const [source, setSource] = useState<PickedSource | null>(null);
  const [controls, setControls] = useState(VOICE_CONTROL_DEFAULTS);
  /*
   * 音色库换成 voice-data.ts 的 Eleven 40 条(0042 那一轮):id 是真
   * voice_id,fal 的 voice-changer `voice` 字段收裸 id(生产实证,见
   * voice-data.ts 头注)。选择器与 voice-over 同一块右面板浮层。
   */
  const [voice, setVoice] = useState<PickedVoice>(() => ({
    id: DEFAULT_ELEVEN_VOICE.id,
    name: DEFAULT_ELEVEN_VOICE.name,
    meta: DEFAULT_ELEVEN_VOICE.meta,
    gradient: DEFAULT_ELEVEN_VOICE.gradient,
  }));
  const [voicePickerOpen, setVoicePickerOpen] = useState(false);
  /** 「从素材库选一条源音频」的浮层(与视频域同一个共用组件)。 */
  const [historyOpen, setHistoryOpen] = useState(false);
  /** 直传后的公网地址 —— 提交送的是它,不是本地 objectURL(见 useAudioUpload)。 */
  const [sourceUrl, setSourceUrl] = useState<string | null>(null);
  /**
   * 源媒体的整秒时长(`Math.ceil`),按秒计价的计费基数。null = 还没探出来
   * 或探不出来(编码不认/元数据损坏)—— 那时提交不带 duration,内核按
   * fail-closed 的 30s 收,价签也显示 30s 的数(见 MAX_BILLABLE_SECONDS 注)。
   */
  const [probedSeconds, setProbedSeconds] = useState<number | null>(null);

  const uploader = useAudioUpload();
  const generation = useAudioGeneration({
    tool: tool.slug,
    modelSlug: model?.slug ?? null,
    modelName: model?.name ?? tool.modelLabel ?? tool.defaultModel,
  });

  /**
   * objectURL 必须显式回收:换一个文件 / 离开这一面时不 revoke,浏览器会一直
   * 攥着那份 blob(一个 100MB 的视频就是 100MB 常驻内存)。依赖数组给 `source`
   * 而不是空数组 —— 清理函数因此在**换文件那一刻**就跑,而不是等到卸载。
   */
  useEffect(() => {
    // 只收 blob:。素材库选来的是 https 公网地址,revoke 它没有意义。
    if (!source || !source.url.startsWith('blob:')) return;
    const { url } = source;
    return () => URL.revokeObjectURL(url);
  }, [source]);

  /**
   * 换源即探时长(纯前端:媒体元素的 loadedmetadata,不落网络请求之外的
   * 东西;blob: 与 R2 公网地址都走这条 —— 媒体元素读**自己 src** 的元数据
   * 不需要 CORS,那道坑只属于 fetch/WebAudio)。探不出就保持 null,由
   * fail-closed 的 30s 兜底,**不猜一个数字填上去**(voice-clone 面的
   * probeDuration 同一条纪律)。
   */
  useEffect(() => {
    setProbedSeconds(null);
    if (!source) return;
    let cancelled = false;
    // 视频源用 <video> 探:<audio> 对部分 mp4/mov 容器读不出 duration。
    const probe = document.createElement(
      source.kind === 'video' ? 'video' : 'audio'
    );
    probe.preload = 'metadata';
    probe.onloadedmetadata = () => {
      if (cancelled) return;
      const seconds = probe.duration;
      setProbedSeconds(
        Number.isFinite(seconds) && seconds > 0 ? Math.ceil(seconds) : null
      );
    };
    probe.src = source.url;
    return () => {
      cancelled = true;
      // 置空 src 让浏览器放掉半拉的媒体请求,别攥着一个已经换掉的文件。
      probe.removeAttribute('src');
      probe.load();
    };
  }, [source]);

  /**
   * 从素材库选一条音/视频。**不再传一次** —— 它已经是 R2 上的公网地址,
   * fal 直接拉得到,再走一遍 upload-media 只会在桶里多一份同样的字节。
   */
  const pickSourceFromLibrary = (url: string) => {
    setSource({
      name: fileNameFromUrl(url),
      size: null,
      // 素材库那条 URL 的尾缀就是容器名,认不出来按音频渲染(同 pickSource)。
      kind: /\.(mp4|mov|webm|m4v)(\?|$)/i.test(url) ? 'video' : 'audio',
      url,
    });
    setSourceUrl(url);
  };

  /**
   * 选文件 = 本地预览 + **真直传**。
   *
   * 两件事分开存:`source.url` 是 blob:(给 <audio> 播),`sourceUrl` 是 R2 的
   * 公网地址(给 fal 去拉)。提交送错那一个,供应商侧就是一个拉不到的串。
   *
   * 直传在选中那一刻就发起,而不是等点 Generate —— 一段 100MB 的录音传完要
   * 好几秒,压在 Generate 里会让那颗按钮看起来卡死。
   */
  const pickSource = (file: File) => {
    if (file.size > MAX_SOURCE_BYTES) {
      toast.error(
        `${file.name} is ${formatSize(file.size)} — the limit is ${MEDIA_UPLOAD_MAX_MB}MB.`
      );
      return;
    }
    setSource({
      name: file.name,
      size: file.size,
      // 浏览器给不出 type 的边角情形(某些 .m4a 从磁盘拖进来 type 是空串)按音频
      // 走:audio 元素渲染出来只是一条控制条,猜错也不会撑破 144 的框。
      kind: file.type.startsWith('video/') ? 'video' : 'audio',
      url: URL.createObjectURL(file),
    });
    setSourceUrl(null);
    void uploader.upload(file).then(setSourceUrl);
  };

  /**
   * 计费秒数(价签与提交同一个数):有源文件时 = 探出的整秒钳到 30,
   * 探不出按 30 报(内核 fail-closed 同数);还没选文件按 1 报 —— 此时
   */
  const billedSeconds = source
    ? probedSeconds !== null
      ? Math.min(probedSeconds, MAX_BILLABLE_SECONDS)
      : MAX_BILLABLE_SECONDS
    : 1;
  /*
   * 价签跟实际提交的那条走:unit='second'(0072)= 每秒积分 × 计费秒数,
   * 与 audio-forms 的 estimateCredits / 内核 billableSeconds 同一公式;
   * 老价还在缓存窗口里时(unit='job')按次全价,不会出现「按秒的价 ×
   * 一口价的数」这种杂交。
   */
  const priceCredits = model
    ? model.unit === 'second'
      ? model.credits * billedSeconds
      : model.credits
    : tool.credits;

  return (
    <SuiteShell
      domain="audio"
      left={
        <>
          <WorkbenchHeader
            title={tool.title}
            backHref={AUDIO_SUITE_ROUTE}
            onInfo={() =>
              /* 2026-08-31 更正:末句「Audio generation is not live yet.」是
                 0033 之前的实情,这一面早就真出声、真扣分了。 */
              toast(
                'Voice Changer re-speaks an existing recording in another voice, keeping the original delivery.'
              )
            }
          />

          {/* min-h-0:flex 列里 flex-1 的 min-height 默认是 auto,漏掉这条滚动区
              就收缩不到内容以下,overflow-y-auto 形同虚设,左列被三根滑杆撑破。 */}
          <div className="min-h-0 flex-1 overflow-y-auto">
            {/*
             * min-h-full 是给粘底 Generate 条撑参照系的:sticky 只在自己父盒的
             * 范围里粘,表单短于一屏时父盒也得铺满滚动视口,否则按钮会浮在半空。
             * onSubmit 拦一道是保险 —— 表单里没有 submit 钮,但任何一次隐式提交
             * 都会把页面 GET 走,本地 state 全丢。
             */}
            <form
              onSubmit={(event) => event.preventDefault()}
              className="flex min-h-full flex-col px-2 pb-0"
            >
              <div className="flex flex-1 flex-col gap-[8px] px-[6px]">
                {/*
                 * 三面没有,所以 data.ts 里只有两条带 modelLabel)。我们只登记了这
                 * 一个模型,点开也无从选起,如实说一句而不是弹一个空列表。
                 */}
                <ModelRow
                  caption="Audio Model"
                  value={model?.name ?? tool.modelLabel ?? tool.defaultModel}
                  icon={<ElevenLabsMarkIcon className="h-full w-full" />}
                  variant="nav"
                  onClick={() =>
                    toast(
                      'This tool runs on a single audio model for now — nothing else to pick.'
                    )
                  }
                />

                <SectionCard title="1. Upload a voice audio or video file">
                  <SourceDropzone
                    value={source}
                    onPick={pickSource}
                    onPickHistory={() => setHistoryOpen(true)}
                    onClear={() => {
                      setSource(null);
                      setSourceUrl(null);
                    }}
                  />
                  {uploader.uploading ? (
                    <p className="px-[12px] pb-[10px] text-[12px] leading-[18px] text-[#696e77]">
                      Uploading…
                    </p>
                  ) : null}
                  {uploader.uploadError ? (
                    <p className="px-[12px] pb-[10px] text-[12px] leading-[18px] text-[#ff6b6b]">
                      {uploader.uploadError}
                    </p>
                  ) : null}
                </SectionCard>

                <SectionCard title="2. Select Voice">
                  <VoicePickerRow
                    name={voice.name}
                    meta={voice.meta}
                    initial={voice.name.slice(0, 1)}
                    avatarGradient={voice.gradient}
                    onClick={() => setVoicePickerOpen(true)}
                  />
                </SectionCard>

                {/* 三根滑杆的 gap 是 16(规格 line 142 的 `flex flex-col gap-4`),
                    比区块之间的 8 宽一档 —— 每根滑杆自己是「标题行 + 框」两层,
                    挤在 8 里读数会贴到上一根的框沿。 */}
                <SectionCard
                  title="Voice Control"
                  bodyClassName="px-[12px] pb-[12px] flex flex-col gap-4"
                >
                  {VOICE_CONTROLS.map((control) => (
                    <SliderRow
                      key={control.key}
                      title={control.title}
                      value={controls[control.key]}
                      min={control.min}
                      max={control.max}
                      minLabel={control.minLabel}
                      maxLabel={control.maxLabel}
                      /* 端点在框内、读数灰的那一档(sound-effect 才是 stacked)。 */
                      variant="inset"
                      onChange={(next) =>
                        setControls((prev) => ({
                          ...prev,
                          [control.key]: next,
                        }))
                      }
                    />
                  ))}
                </SectionCard>
              </div>

              {/*
               * 下来的 Generate 计算样式就是 `opacity: 0.5`(它的 `disabled:opacity-50`
               * 生效了),因为快照里还没上传文件。
               */}
              {generation.submitError ? (
                <p className="px-[12px] pb-1 text-[12px] leading-[18px] text-[#ff6b6b]">
                  {generation.submitError}
                </p>
              ) : null}
              {!generation.ready ? (
                <p className="px-[12px] pb-1 text-[12px] leading-[18px] text-[#696e77]">
                  This tool is not available right now — no model is live for
                  it.
                </p>
              ) : null}
              <GenerateBar
                credits={priceCredits}
                /*
                 * 有源文件还不够,必须**传完**:提交送的是 R2 的公网地址,
                 * 直传没回来之前那一位是 null,送出去就是供应商拉不到的 422。
                 */
                disabled={
                  !sourceUrl ||
                  uploader.uploading ||
                  !generation.ready ||
                  generation.submitting
                }
                label={generation.submitting ? 'Generating…' : 'Generate'}
                onClick={() => {
                  if (!sourceUrl) return;
                  void generation.submit({
                    audioUrl: sourceUrl,
                    /*
                     * 按秒计价的计费基数(0072):探出整秒就送收口后的
                     * duration(内核按它乘);探不出**不送**,内核按
                     * fail-closed 的 30s 收 —— 价签此刻显示的正是 30s 的
                     * 数,账实一致。fal 方言层不下发 duration(它的
                     * voice-changer 端点没这个键),这一位只进计费。
                     */
                    ...(model?.unit === 'second' && probedSeconds !== null
                      ? {
                          duration: Math.min(
                            probedSeconds,
                            MAX_BILLABLE_SECONDS
                          ),
                        }
                      : {}),
                    /*
                     * ⚠️ 三根滑杆(Stability / Similarity / Style)**不下发**。
                     *
                     * `fal-ai/elevenlabs/voice-changer` 的入参只有 audio_url /
                     * voice / output_format / seed / remove_background_noise ——
                     * 逐条拉 OpenAPI 实证过,fal 这一层没有暴露 ElevenLabs 原生
                     * 的 voice_settings。2026-08-17 也把能找到的替代端点探了一遍
                     * (speech-to-speech / voice-changer/v2 / sts 全 404),这就
                     * 是目前唯一的 ElevenLabs STS 端点。
                     *
                     * 多送一个未知字段是 422 终态失败、而那一单已经扣过钱,所以
                     * 宁可这三根滑杆暂时只影响不到结果,也不拿用户的积分去试。
                     * voice_settings,这里补三行 toolParams 即可,面不用动。
                     *
                     * 2026-08-31 复拉 OpenAPI 复核:入参仍然只有那五个键,
                     * 这条偏离的依据**依旧成立**。
                     */
                    toolParams: { voice: voice.id },
                  });
                }}
              />
            </form>
          </div>

          <SuiteDock active="audio" />
        </>
      }
      right={
        voicePickerOpen ? (
          <VoiceLibraryOverlay
            family="eleven"
            selectedId={voice.id}
            onSelect={setVoice}
            onClose={() => setVoicePickerOpen(false)}
          />
        ) : (
          /*
           * `relative` 是给 ImageHistoryDialog 撑参照系的:那个浮层是
           * `absolute inset-2` 一档,没有定位祖先就会飞到 <body> 的左上角。
           */
          <div className="relative flex min-w-0 flex-1">
            <AssetLibrary
              refreshToken={generation.libraryRefreshToken}
              leadingCells={generation.leadingCells}
            />
            <ImageHistoryDialog
              open={historyOpen}
              // + convertVideoToAudio);我们不转码,直接把视频的音轨交给端点。
              kinds={['audio', 'video']}
              selectedUrls={[sourceUrl]}
              onClose={() => setHistoryOpen(false)}
              onPick={(src) => pickSourceFromLibrary(src)}
            />
          </div>
        )
      }
    />
  );
}
