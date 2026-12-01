'use client';

/**
 * Voice Clone 工作台(`/suite/voice-clone[/{model}]`)。
 *
 * 是 5 面里最瘦的一个:h56 头 → `1. Add Voice Reference`(144 高投放区)→
 * `2. Enter Voiceover Script`(下沉文本域,上限 5,000)→ 粘底 Generate ✦0。
 *
 * 找不到那一行(voice-over / voice-changer 才有,所以 data.ts 只给那两条登记了
 * `modelLabel`)。模型 `fish-s2-1-pro` 只活在路由段里 —— 别因为「别的面都有一行」
 *
 * 扣 12 分 CAPTURED。价签来自 **model_price 投影**,不是 data.ts 那个 0。
 *
 * 我们用 MiniMax —— 2026-08-18 探了 5 个候选端点(`fal-ai/fish-audio/s2-1-pro`、
 * `fal-ai/fish-speech/voice-clone` 等)**全部 404**,fal 上没有 Fish。这条差异
 * 是供应商能力边界,不是没做。
 *
 * ⚠️ 头注**曾经**写着「本面不接真实生成、上传不直传不落库」,而代码 2026-08-17
 * 就接上了真生成与 R2 直传 —— 注释比代码晚了一整轮,改这一面时请连注释一起改。
 *
 * 上传只做**前端选择态**:File 对象 + objectURL 全在本地 state,不直传、不落库。
 * 音色克隆的后端今天不存在,提前把音频推上去只会留下一堆没人认领的孤儿文件。
 */
import { useEffect, useRef, useState } from 'react';

import { AssetLibrary } from '@/shared/blocks/image-suite/asset-library';
import { ImageHistoryDialog } from '@/shared/blocks/image-suite/image-history-dialog';
import { SuiteDock } from '@/shared/blocks/image-suite/suite-dock';
import { SuiteShell } from '@/shared/blocks/image-suite/suite-shell';

import { AUDIO_SUITE_ROUTE, type AudioToolConfig } from './data';
import {
  GenerateBar,
  PromptTextarea,
  SectionCard,
  WorkbenchHeader,
} from './fields';
import type { AudioToolModel } from './tool-model';
import { AudioPlayerTile, AudioUploadDropIcon } from './upload-tile';
import { useAudioGeneration } from './use-audio-generation';
import { useAudioUpload } from './use-audio-upload';

/**
 * 试听台词上限。
 *
 * **Fish S2.1 Pro**,我们跑的是 **MiniMax** —— 而 `fal-ai/minimax/voice-clone`
 * 的 OpenAPI 里 `text` 是 `anyOf: [{maxLength: 1000}, {null}]`。
 *
 * 抄下来的 5000 于是变成一句做不到的承诺:用户写到 1200 字,面上计数器一路
 * 正常涨到 `1200/5,000`,点 Generate —— **先扣 12 积分,再拿一张 422 失败卡**。
 * 钱会退,但那一趟是白费的,而且第二次他还会再撞一遍(没有任何提示说 1000)。
 *
 * 等哪天 fal 上线 Fish(2026-08-18 探了 5 个候选端点全 404),这里连同
 * 迁移里的 provider_model_id 一起改回去。
 */
const SCRIPT_MAX_LENGTH = 1_000;

/**
 * 参考音频的时长上限(秒)。
 *
 * `w-full h-full relative cursor-pointer` 这个空壳(,
 * voice-changer 的同款投放区断在同一层),图标 / 文案 / 限制提示一概没抓到。
 *
 * 明写 `Up to 90s`—— 同一个站、同一件事(拿一段
 * 录音克隆音色),所以这里沿用。下一轮补抓到本面自己的提示串,以那一处为准。
 */
const MAX_REFERENCE_SECONDS = 90;

/**
 * 参考音频的时长**下限**(秒)。
 *
 * 这个数不是猜的,是端点亲口说的 —— 2026-08-18 生产实测拿一段 4.7 秒的旁白去
 * 克隆,fal 回:
 *
 *   {"loc":["body","audio_url"],"type":"audio_duration_too_short",
 *    "msg":"Audio duration is too short. Minimum is 10 seconds.
 *           Found 4.728125 seconds.","ctx":{"min_duration":10}}
 *
 * 上限一直挡着、下限一直没挡:用户传一段 5 秒的录音,面上一切正常,点下去等
 * 十几秒才拿到一张失败卡。钱会退,但那一趟等待是白费的 —— 而时长在**选文件
 * 那一刻**就已经读出来了(reference.duration),完全够在提交前就说清楚。
 */
const MIN_REFERENCE_SECONDS = 10;

/**
 * 表单传 `audioMaxBytes:0x1400000`(= 20MB),超限前端直接拒。我们端点没有
 * 90s 的高规格 WAV 可以超 20MB,不拦两边行为会岔开。
 */
const REFERENCE_ACCEPT = '.mp3,.wav,.m4a,.flac,.aac,.webm';
const MAX_REFERENCE_BYTES = 20 * 1024 * 1024;

/** 投放区的三态皮肤(与 video-suite 的上传区同一套语汇,免得两个域各长一副样子)。 */
const DROPZONE_BASE =
  'flex h-[144px] w-full flex-col items-center justify-center gap-3 overflow-clip ' +
  'rounded-[12px] border border-dashed bg-[#101112] px-2 text-center transition-colors duration-300';
const DROPZONE_IDLE = 'border-[#d3edf8]/[0.11] hover:border-white/30';
const DROPZONE_OVER = 'border-white/50 bg-white/5';

/**
 * 报错字色。取 `text-icon-danger-default` = rgb(255,149,146),
 * 另一档 `-default-2`是实心填充用的深红,压在
 * #101112 的投放区上读不清。
 *
 * 这个常量是**两处**报错的唯一落点(已选文件的超长提示 + 空态的选错文件类型)。
 * 两处永远不同屏,所以各自硬写色值时改一处漏一处根本没人看得出来 —— 留一个
 * 落点就是为了让它们永远同色。
 */
const DANGER_TEXT = 'text-[#ff9592]';

type VoiceReference = {
  /**
   * 本地选中的文件。**从素材库选来的没有 File** —— 那一路拿到的直接就是一条
   * R2 公网地址,既不用再传一次,也没有 File 对象可拿。
   */
  file: File | null;
  /**
   * 本地文件时是 objectURL(卸载/换文件必须 revoke,否则整段音频留在内存里);
   * 素材库选来时就是那条公网地址(**不能 revoke**,revoke 一个 https 串是空操作,
   * 但把它当 blob 记账会让下一个人误以为这里有内存要收)。
   */
  url: string;
  /** 显示用文件名。素材库那一路从 URL 尾段反推。 */
  name: string;
  /** 字节。素材库那一路拿不到,null = 不显示体积那一段。 */
  size: number | null;
  /** 秒;元数据是异步解出来的,解出来之前是 null(显示 `--:--` 而不是假装 0)。 */
  duration: number | null;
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

/** 秒 → `m:ss`。时长只用来给人看一眼,不做时间轴,所以不处理小时档。 */
function formatDuration(seconds: number): string {
  const total = Math.round(seconds);
  const minutes = Math.floor(total / 60);
  return `${minutes}:${String(total % 60).padStart(2, '0')}`;
}

/** 字节 → `1.2 MB`。同上,给人看的量级,不追求精确单位换算。 */
function formatSize(bytes: number): string {
  const mb = bytes / (1024 * 1024);
  return mb >= 1
    ? `${mb.toFixed(1)} MB`
    : `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

export function VoiceCloneWorkbench({
  tool,
  model,
}: {
  tool: AudioToolConfig;
  /** registry 投影;null = 这一面未上架(Generate 置灰)。 */
  model: AudioToolModel | null;
}) {
  const [reference, setReference] = useState<VoiceReference | null>(null);
  const [script, setScript] = useState('');
  const [dragOver, setDragOver] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** 「从素材库选一条音频」的浮层(与视频域同一个共用组件)。 */
  const [historyOpen, setHistoryOpen] = useState(false);
  /** 直传后的公网地址 —— 提交送它,不是本地 objectURL(见 useAudioUpload)。 */
  const [referenceUrl, setReferenceUrl] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const uploader = useAudioUpload();
  const generation = useAudioGeneration({
    tool: tool.slug,
    modelSlug: model?.slug ?? null,
    modelName: model?.name ?? tool.defaultModel,
  });

  /**
   * objectURL 的回收。
   *
   * 依赖写 `reference?.url` 而不是整个对象:时长解出来时会 setReference 一次
   * (同一个 url),若依赖整个对象,那一次更新就会把还在用的 url 提前 revoke ——
   * `<audio>` 随即变成一个点不响的空播放器,而且控制台一声不吭。
   */
  useEffect(() => {
    const url = reference?.url;
    // 只收 blob:。素材库选来的是 https 公网地址,revoke 它没有意义。
    if (!url || !url.startsWith('blob:')) return;
    return () => URL.revokeObjectURL(url);
  }, [reference?.url]);

  /**
   * 时长探测。两条来路共用:本地 objectURL 与素材库公网地址都能被
   * `HTMLAudioElement` 读出 metadata(纯读时长,不碰 canvas,所以不需要 CORS)。
   */
  const probeDuration = (url: string) => {
    const probe = new Audio();
    probe.preload = 'metadata';
    probe.src = url;
    probe.addEventListener('loadedmetadata', () => {
      const seconds = Number.isFinite(probe.duration) ? probe.duration : null;
      setReference((prev) =>
        prev && prev.url === url ? { ...prev, duration: seconds } : prev
      );
    });
  };

  /**
   * 从素材库选一条音频。**不再传一次** —— 它已经是 R2 上的公网地址,
   * fal 直接拉得到,再走一遍 upload-media 只会在桶里多一份同样的字节。
   */
  const acceptLibraryAudio = (url: string) => {
    setError(null);
    setReference({
      file: null,
      url,
      name: fileNameFromUrl(url),
      size: null,
      duration: null,
    });
    setReferenceUrl(url);
    probeDuration(url);
  };

  const acceptFiles = (files: FileList | null) => {
    const file = files?.[0];
    if (!file) return;

    // 拖放进来的东西没有 accept 过滤,类型得自己认一次。有些浏览器给 .m4a 的
    // type 是空串,所以放过「没有 type」的文件,只挡明确不是音频的那些。
    if (file.type && !file.type.startsWith('audio/')) {
      setError(
        'That file is not audio — pick an audio recording of the voice.'
      );
      return;
    }
    if (file.size > MAX_REFERENCE_BYTES) {
      setError(
        `${file.name} is ${formatSize(file.size)} — the limit is 20MB.`
      );
      return;
    }

    const url = URL.createObjectURL(file);
    setError(null);
    setReference({
      file,
      url,
      name: file.name,
      size: file.size,
      duration: null,
    });
    /*
     * 本地预览与直传是两件事:`url` 是 blob:(给 <audio> 播),`referenceUrl`
     * 是 R2 的公网地址(给 fal 去拉)。直传在选中那一刻发起而不是压到
     * Generate 里 —— 那会让按钮看起来卡死。
     */
    setReferenceUrl(null);
    void uploader.upload(file).then(setReferenceUrl);

    // 时长走 HTMLAudioElement 的元数据事件解:纯前端、不落网络。解不出来
    // (编码浏览器不认)就留 null,不猜一个数字填上去。
    probeDuration(url);
  };

  const clearReference = () => {
    setReference(null);
    setReferenceUrl(null);
    setError(null);
  };

  const tooLong =
    reference?.duration != null && reference.duration > MAX_REFERENCE_SECONDS;
  /* 时长读不出来(认不出的容器)时**不挡** —— 拿不准就交给端点判,别替用户下结论。 */
  const tooShort =
    reference?.duration != null && reference.duration < MIN_REFERENCE_SECONDS;
  const badDuration = tooLong || tooShort;

  /**
   * 计算样式就是 `opacity: 0.5`(它的 `disabled:opacity-50` 生效了),因为快照里
   * 参考音频和台词都是空的。超长的参考音频一并挡在这里。
   */
  const canGenerate =
    referenceUrl != null &&
    !uploader.uploading &&
    !badDuration &&
    script.trim().length > 0 &&
    generation.ready &&
    !generation.submitting;

  return (
    <SuiteShell
      domain="audio"
      left={
        <>
          <WorkbenchHeader title={tool.title} backHref={AUDIO_SUITE_ROUTE} />

          {/* min-h-0:flex 列里 flex-1 的 min-height 默认是 auto,漏掉这条滚动区
              就收缩不到内容以下,overflow-y-auto 形同虚设。 */}
          <div className="min-h-0 flex-1 overflow-y-auto">
            {/*
             * ⚠️ 这里**不能**写 `min-h-full` —— 2026-08-17 量过,写了就比
             *
             * 里还垫着一个高度 auto 的包层(:26),百分比 min-height 撞上 auto 高度的
             * **没有一面被撑到 690 的视口高**。
             *
             * 于是短内容的面上,Generate 条停在**内容末尾**而不是面板底部:本面
             * @259,557 = 121 + 512 − 76,条下面就那么空着
             * 178px;sound-effect 同样停在 679。只有内容
             * 超过 690 的三面(voice-over / voice-changer / create-music)才真的靠
             * sticky 贴底,都落在 735。
             *
             * 我们这条链上没有那层 auto 高包层,滚动容器高度是确定的,`min-h-full`
             * 会**真的生效**:表单被撑到 690,下面那个 `flex-1` 吃掉多出来的 178px,
             * 样子 —— 别再把 min-h-full 加回来。
             *
             * onSubmit 拦一道是保险:表单里没有 submit 钮,但任何一次隐式提交都会
             * 把页面 GET 走。
             */}
            <form
              onSubmit={(event) => event.preventDefault()}
              className="flex flex-col px-2 pb-0"
            >
              <div className="flex flex-1 flex-col gap-[8px] px-[6px]">
                {/* 第一步的 body 用默认内距(px-12/pb-12),投放区自己是 144 高 ——
                    卡总高 206 就是这么凑出来的,别把 144 改成「差不多的 140」。 */}
                <SectionCard title="1. Add Voice Reference">
                  <div className="relative h-full w-full">
                    <input
                      ref={fileRef}
                      type="file"
                      accept={REFERENCE_ACCEPT}
                      className="hidden"
                      onChange={(event) => {
                        acceptFiles(event.target.files);
                        // 清空 value:同一个文件连选两次也要触发 change。
                        event.target.value = '';
                      }}
                    />

                    {reference ? (
                      <>
                        {/* ~~文件名行 + 原生 <audio controls>~~ —— 2026-09-01 批⑥
                            配方这次挖全了:封面波形播放瓦片 + hover 右上
                            Upload / History / Remove 三键(见 upload-tile.tsx)。*/}
                        <div className="h-[144px] w-full">
                          <AudioPlayerTile
                            src={reference.url}
                            onUpload={() => fileRef.current?.click()}
                            onHistory={() => setHistoryOpen(true)}
                            onRemove={clearReference}
                          />
                        </div>
                        {badDuration || error ? (
                          <p
                            className={`px-[2px] pt-[6px] text-[12px] leading-4 ${DANGER_TEXT}`}
                          >
                            {error ??
                              (tooLong
                                ? `Longer than ${MAX_REFERENCE_SECONDS}s — trim it before cloning.`
                                : `Shorter than ${MIN_REFERENCE_SECONDS}s — the model needs a longer sample.`)}
                          </p>
                        ) : null}
                      </>
                    ) : (
                      <div
                        role="button"
                        tabIndex={0}
                        aria-label="Upload a voice reference"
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
                          acceptFiles(event.dataTransfer.files);
                        }}
                        className={`${DROPZONE_BASE} cursor-pointer ${
                          dragOver ? DROPZONE_OVER : DROPZONE_IDLE
                        }`}
                      >
                        {/* 空态图标块:44px 圆底描边声纹章 + 右下 24px Add 徽章
                            upload-tile.tsx)。此前是 28px 方底实心款 + 16px
                            徽章 —— 批⑥换对。 */}
                        <AudioUploadDropIcon />
                        <div className="flex w-full flex-col items-center gap-0.5">
                          <p className="text-[13px] leading-[20px] font-medium text-[#edeef0]">
                            Upload or choose an audio file
                          </p>
                          {error ? (
                            <p
                              className={`text-[12px] leading-4 ${DANGER_TEXT}`}
                            >
                              {error}
                            </p>
                          ) : (
                            /*
                             * `Audio up to 90s`,无 History 链)。此前这里挂着
                             * 通道无处安放;已选态换成 hover 三键后,History 回到
                             *
                             * 长会在瓦片下方红字提示,该说的时候才说。
                             */
                            <p className="text-[12px] leading-4 text-[#43484e]">
                              {`Audio up to ${MAX_REFERENCE_SECONDS}s`}
                            </p>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                </SectionCard>

                {/* 第二步的内容是下沉输入框,自己就贴边 —— bodyClassName 必须显式
                    清空,否则会多出一圈 12px。 */}
                <SectionCard title="2. Enter Voiceover Script" bodyClassName="">
                  <PromptTextarea
                    value={script}
                    onChange={setScript}
                    placeholder="Enter the text you want the cloned voice to speak..."
                    maxLength={SCRIPT_MAX_LENGTH}
                    ariaLabel="Voiceover script"
                  />
                </SectionCard>
              </div>

              {uploader.uploading ? (
                <p className="px-[12px] pb-1 text-[12px] leading-[18px] text-[#696e77]">
                  Uploading the voice sample…
                </p>
              ) : null}
              {uploader.uploadError ? (
                <p className="px-[12px] pb-1 text-[12px] leading-[18px] text-[#ff6b6b]">
                  {uploader.uploadError}
                </p>
              ) : null}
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
                credits={model?.credits ?? tool.credits}
                disabled={!canGenerate}
                label={generation.submitting ? 'Cloning…' : 'Generate'}
                onClick={() => {
                  if (!referenceUrl) return;
                  void generation.submit({
                    audioUrl: referenceUrl,
                    /*
                     * 台词在这一面是**试听词**:端点的 required 只有
                     * `audio_url`,但不给 text 它就只建音色、`audio` 回 null,
                     * 我们这条链会在取结果时判无产物而失败(钱已扣)。所以
                     * 面上把它做成必填(canGenerate),这里照直送。
                     */
                    prompt: script,
                    toolParams: {
                      // 采样里的环境底噪会被一起学进音色,默认替用户清掉。
                      noiseReduction: true,
                      volumeNormalization: true,
                    },
                  });
                }}
              />
            </form>
          </div>

          <SuiteDock active="audio" />
        </>
      }
      right={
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
            kinds={['audio']}
            selectedUrls={[referenceUrl]}
            onClose={() => setHistoryOpen(false)}
            onPick={(src) => acceptLibraryAudio(src)}
          />
        </div>
      }
    />
  );
}
