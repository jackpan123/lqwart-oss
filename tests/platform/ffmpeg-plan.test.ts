/**
 * Director 导出合成计划(P6)的纯函数半边:滤镜图形状、变速链、
 * 文本转义、无音轨/空轨降级 —— 合成正确性钉在这里,不靠上机试错。
 */
import {
  atempoChain,
  buildFfmpegPlan,
  escapeDrawtext,
  safeColor,
  safeFontfile,
  videoClipDurationMs,
  type ExportSnapshot,
  type ExportTextClip,
} from '@/platform/render/ffmpeg-plan';
import { describe, expect, it } from 'vitest';

const FORMAT = { width: 1280, height: 720, fps: 30, sampleRate: 48000 };

const baseSnapshot = (over: Partial<ExportSnapshot> = {}): ExportSnapshot => ({
  format: FORMAT,
  video: [],
  bgm: [],
  vo: [],
  captions: [],
  ...over,
});

describe('escapeDrawtext / atempoChain / duration', () => {
  it('drawtext 元字符全转义(先反斜杠)', () => {
    expect(escapeDrawtext(String.raw`a:b'c%d\e`)).toBe(
      String.raw`a\:b\'c\%d\\e`
    );
  });

  it('atempo 超界链乘', () => {
    expect(atempoChain(1)).toBe('atempo=1');
    expect(atempoChain(3)).toBe('atempo=2,atempo=1.5');
    // 0.25 = 0.5×0.5,两段即够(rest 收敛到边界值不再追加)。
    expect(atempoChain(0.25)).toBe('atempo=0.5,atempo=0.5');
  });

  it('safeColor 白名单化:注入串回落白色', () => {
    expect(safeColor('#FF0000')).toBe('#FF0000');
    expect(safeColor('#ff0000aa')).toBe('#ff0000aa');
    expect(safeColor('white')).toBe('white');
    // 注入面:带逗号/等号/中括号的 movie= 注入串 → 白色。
    expect(safeColor('white,drawtext=text=x[a];movie=/etc/passwd')).toBe(
      'white'
    );
    expect(safeColor('red; rm -rf')).toBe('white');
    expect(safeColor(undefined)).toBe('white');
    expect(safeColor(123)).toBe('white');
  });

  it('字幕颜色注入串在 plan 里被白名单化', () => {
    const plan = buildFfmpegPlan({
      format: FORMAT,
      video: [
        {
          url: 'https://m/a.mp4',
          timelineStartMs: 0,
          sourceInMs: 0,
          sourceOutMs: 3000,
          speed: 1,
          volume: 1,
          hasAudio: false,
        },
      ],
      bgm: [],
      vo: [],
      captions: [
        {
          timelineStartMs: 0,
          durationMs: 2000,
          text: 'hi',
          fontSize: 24,
          color: 'red,drawtext=x[a];movie=/etc/passwd',
          fontWeight: 'regular',
          x: 0.5,
          y: 0.9,
        },
      ],
    });
    expect(plan.filterComplex).toContain('fontcolor=white');
    expect(plan.filterComplex).not.toContain('movie=');
  });

  it('变速影响 clip 时长', () => {
    expect(
      videoClipDurationMs({
        url: 'u',
        timelineStartMs: 0,
        sourceInMs: 1000,
        sourceOutMs: 5000,
        speed: 2,
        volume: 1,
        hasAudio: true,
      })
    ).toBe(2000);
  });
});

describe('buildFfmpegPlan', () => {
  it('双视频 clip:trim/变速/平移/叠底 + 自带音轨进 amix', () => {
    const plan = buildFfmpegPlan(
      baseSnapshot({
        video: [
          {
            url: 'https://m/a.mp4',
            timelineStartMs: 0,
            sourceInMs: 0,
            sourceOutMs: 5000,
            speed: 1,
            volume: 1,
            hasAudio: true,
          },
          {
            url: 'https://m/b.mp4',
            timelineStartMs: 5000,
            sourceInMs: 500,
            sourceOutMs: 4500,
            speed: 2,
            volume: 0.5,
            hasAudio: true,
          },
        ],
      })
    );
    expect(plan.inputs).toEqual(['https://m/a.mp4', 'https://m/b.mp4']);
    // 5000 + (4500-500)/2 = 7000ms 总时长。
    expect(plan.durationMs).toBe(7000);
    expect(plan.filterComplex).toContain('color=c=black:s=1280x720:r=30');
    expect(plan.filterComplex).toContain(
      '[0:v]trim=start=0.000:end=5.000,setpts=(PTS-STARTPTS)/1+0.000/TB'
    );
    expect(plan.filterComplex).toContain(
      '[1:v]trim=start=0.500:end=4.500,setpts=(PTS-STARTPTS)/2+5.000/TB'
    );
    expect(plan.filterComplex).toContain('overlay=eof_action=pass');
    expect(plan.filterComplex).toContain('volume=0.5,adelay=5000|5000');
    expect(plan.filterComplex).toContain(
      'amix=inputs=2:duration=longest:normalize=0'
    );
    expect(plan.videoLabel).toBe('base2');
    expect(plan.audioLabel).toBe('aout');
    expect(plan.outputArgs).toContain('-c:a');
  });

  it('无音轨视频 + 空音频轨:-an 且不引用不存在的音频流', () => {
    const plan = buildFfmpegPlan(
      baseSnapshot({
        video: [
          {
            url: 'https://m/mute.mp4',
            timelineStartMs: 0,
            sourceInMs: 0,
            sourceOutMs: 3000,
            speed: 1,
            volume: 1,
            hasAudio: false,
          },
        ],
      })
    );
    expect(plan.audioLabel).toBeNull();
    expect(plan.filterComplex).not.toContain('[0:a]');
    expect(plan.outputArgs).toContain('-an');
  });

  it('bgm 0.4 + 字幕 drawtext(时窗/字号缩放/转义)', () => {
    const plan = buildFfmpegPlan(
      baseSnapshot({
        video: [
          {
            url: 'https://m/a.mp4',
            timelineStartMs: 0,
            sourceInMs: 0,
            sourceOutMs: 6000,
            speed: 1,
            volume: 1,
            hasAudio: false,
          },
        ],
        bgm: [
          {
            url: 'https://m/bgm.mp3',
            timelineStartMs: 0,
            durationMs: 6000,
            volume: 0.4,
          },
        ],
        captions: [
          {
            timelineStartMs: 1000,
            durationMs: 3000,
            text: "sail: 100% 'on'",
            fontSize: 24,
            color: '#FFFFFF',
            fontWeight: 'regular',
            x: 0.5,
            y: 0.9,
          },
        ],
      })
    );
    expect(plan.filterComplex).toContain('volume=0.4,adelay=0|0');
    // 720 高画布,基准 720 → 字号不缩放。
    expect(plan.filterComplex).toContain('fontsize=24');
    expect(plan.filterComplex).toContain('between(t,1.000,4.000)');
    expect(plan.filterComplex).toContain(String.raw`sail\: 100\% \'on\'`);
    expect(plan.videoLabel).toBe('vout');
    expect(plan.audioLabel).toBe('bgm0');
  });

  it('音量 0 的 clip 不进音频图但仍占时间线;全空快照给 1s 黑场', () => {
    const muted = buildFfmpegPlan(
      baseSnapshot({
        bgm: [
          {
            url: 'https://m/x.mp3',
            timelineStartMs: 0,
            durationMs: 5000,
            volume: 0,
          },
        ],
      })
    );
    expect(muted.inputs).toHaveLength(0);
    expect(muted.durationMs).toBe(5000);
    expect(muted.audioLabel).toBeNull();

    const empty = buildFfmpegPlan(baseSnapshot());
    expect(empty.durationMs).toBe(1000);
    expect(empty.audioLabel).toBeNull();
  });
});

describe('caption fontfile(中文字幕烧录)', () => {
  const captionSnapshot = (
    over: Partial<ExportTextClip> = {}
  ): ExportSnapshot =>
    baseSnapshot({
      captions: [
        {
          timelineStartMs: 0,
          durationMs: 2000,
          text: '竖屏短剧 第一集',
          fontSize: 24,
          color: '#FFFFFF',
          fontWeight: 'regular',
          x: 0.5,
          y: 0.9,
          ...over,
        },
      ],
    });
  const NOTO_REGULAR = '/app/fonts/NotoSansCJKsc-Regular.otf';
  const NOTO_BOLD = '/app/fonts/NotoSansCJKsc-Bold.otf';

  it('fontfile 进滤镜串;缺省不带(后向兼容)', () => {
    const plan = buildFfmpegPlan(captionSnapshot(), {
      captionFontfile: NOTO_REGULAR,
    });
    expect(plan.filterComplex).toContain(`fontfile=${NOTO_REGULAR}:`);

    const legacy = buildFfmpegPlan(captionSnapshot());
    expect(legacy.filterComplex).not.toContain('fontfile=');
  });

  it('fontWeight bold 切 Bold 文件,medium/regular 用 Regular', () => {
    const bold = buildFfmpegPlan(captionSnapshot({ fontWeight: 'bold' }), {
      captionFontfile: NOTO_REGULAR,
    });
    expect(bold.filterComplex).toContain(`fontfile=${NOTO_BOLD}:`);
    expect(bold.filterComplex).not.toContain(`fontfile=${NOTO_REGULAR}`);

    const medium = buildFfmpegPlan(captionSnapshot({ fontWeight: 'medium' }), {
      captionFontfile: NOTO_REGULAR,
    });
    expect(medium.filterComplex).toContain(`fontfile=${NOTO_REGULAR}:`);
  });

  it('中文文本经 escapeDrawtext 无损进滤镜串', () => {
    expect(escapeDrawtext('中文台词,无损')).toBe('中文台词,无损');
    expect(escapeDrawtext('第 1 集:他来了')).toBe(String.raw`第 1 集\:他来了`);

    const plan = buildFfmpegPlan(captionSnapshot({ text: '中文台词,无损' }), {
      captionFontfile: NOTO_REGULAR,
    });
    expect(plan.filterComplex).toContain("text='中文台词,无损'");
  });

  it('非法 fontfile 被白名单拒绝并回落(不注入滤镜图)', () => {
    expect(safeFontfile(NOTO_REGULAR)).toBe(NOTO_REGULAR);
    expect(safeFontfile('/app/fonts/x.otf,movie=/etc/passwd')).toBeUndefined();
    expect(safeFontfile("/app/fonts/x.otf'[a]")).toBeUndefined();
    expect(safeFontfile('relative\\path.otf')).toBeUndefined();
    expect(safeFontfile('')).toBeUndefined();
    expect(safeFontfile(undefined)).toBeUndefined();

    const plan = buildFfmpegPlan(captionSnapshot(), {
      captionFontfile: "/app/fonts/x.otf',movie=/etc/passwd[a]",
    });
    expect(plan.filterComplex).not.toContain('fontfile=');
    expect(plan.filterComplex).not.toContain('movie=');
  });
});

describe('vertical episode delivery regressions', () => {
  it('wraps the actual long Chinese line into separately centred, bounded rows', () => {
    const plan = buildFfmpegPlan(
      baseSnapshot({
        format: { ...FORMAT, width: 480, height: 854 },
        captions: [
          {
            timelineStartMs: 0,
            durationMs: 3996,
            text: '喂，你是谁？为什么用我的号码打给我？',
            fontSize: 24,
            color: '#FFFFFF',
            fontWeight: 'regular',
            x: 0.5,
            y: 0.9,
          },
        ],
      })
    );
    expect(plan.filterComplex.match(/drawtext=/g)).toHaveLength(2);
    expect(plan.filterComplex).toContain('x=(w-text_w)*0.500');
    expect(plan.filterComplex).toContain('fontsize=28');
    expect(plan.filterComplex.match(/between\(t,0.000,3.996\)/g)).toHaveLength(
      2
    );
  });
  it('fills only a sub-100ms supplier frame gap and preserves the requested end', () => {
    const plan = buildFfmpegPlan(
      baseSnapshot({
        video: [
          {
            url: 'https://m/rounded.mp4',
            timelineStartMs: 20000,
            sourceInMs: 0,
            sourceOutMs: 10000,
            speed: 1,
            volume: 0,
            hasAudio: false,
          },
        ],
      })
    );
    expect(plan.filterComplex).toContain(
      'fps=30,tpad=stop_mode=clone:stop_duration=0.1'
    );
    expect(plan.filterComplex).toContain("enable='gte(t,20.000)*lt(t,30.000)'");
    expect(plan.durationMs).toBe(30000);
  });
});

describe('reuse edit rendering', () => {
  it('holds an explicit still without looking for an audio stream', () => {
    const plan = buildFfmpegPlan(
      baseSnapshot({
        video: [
          {
            url: 'https://m/hold.png',
            mediaType: 'image',
            timelineStartMs: 1500,
            sourceInMs: 0,
            sourceOutMs: 4200,
            speed: 1,
            volume: 1,
            hasAudio: true,
          },
        ],
      })
    );
    expect(plan.durationMs).toBe(5700);
    expect(plan.filterComplex).toContain(
      'tpad=stop_mode=clone:stop_duration=4.200,trim=duration=4.200,setpts=PTS-STARTPTS+1.500/TB'
    );
    expect(plan.filterComplex).not.toContain('[0:a]');
  });
  it('VO uses its selected source window and rate, with timeline duration matching playback', () => {
    const plan = buildFfmpegPlan(
      baseSnapshot({
        vo: [
          {
            url: 'https://m/line.mp3',
            timelineStartMs: 2000,
            durationMs: 9000,
            sourceInMs: 1000,
            sourceOutMs: 5000,
            speed: 2,
            volume: 1,
          },
        ],
      })
    );
    expect(plan.durationMs).toBe(4000);
    expect(plan.filterComplex).toContain(
      'atrim=start=1.000:end=5.000,asetpts=PTS-STARTPTS,atempo=2,volume=1,adelay=2000|2000'
    );
  });
  it('VO without an explicit out point derives the source end from timeline duration and speed', () => {
    const plan = buildFfmpegPlan(
      baseSnapshot({
        vo: [
          {
            url: 'https://m/line.mp3',
            timelineStartMs: 2000,
            durationMs: 2000,
            sourceInMs: 1000,
            speed: 0.5,
            volume: 1,
          },
        ],
      })
    );
    expect(plan.durationMs).toBe(4000);
    expect(plan.filterComplex).toContain(
      'atrim=start=1.000:end=2.000,asetpts=PTS-STARTPTS,atempo=0.5'
    );
  });
});

it('stacks equal-start pictures in saved order after earlier bases, matching preview', () => {
  const base = {
    url: 'base.mp4',
    timelineStartMs: 0,
    sourceInMs: 0,
    sourceOutMs: 4000,
    speed: 1,
    volume: 0,
    hasAudio: false,
  };
  const plan = buildFfmpegPlan(
    baseSnapshot({
      video: [
        { ...base, url: 'top.mp4', timelineStartMs: 1000, sourceOutMs: 1000 },
        base,
        { ...base, url: 'tie.mp4', timelineStartMs: 1000, sourceOutMs: 500 },
      ],
    })
  );
  expect(plan.inputs).toEqual(['base.mp4', 'top.mp4', 'tie.mp4']);
  expect(plan.filterComplex).toContain(
    "[base2][v2]overlay=eof_action=pass:enable='gte(t,1.000)*lt(t,1.500)'[base3]"
  );
  expect(plan.durationMs).toBe(4000);
});

it('renders original bounded ambience into the reviewed soundtrack without external inputs', () => {
  const snapshot = baseSnapshot({
    soundBeds: [
      { ambience: 'car', volume: 0.015, timelineStartMs: 100, durationMs: 800 },
    ],
  });
  const first = buildFfmpegPlan(snapshot);
  expect(first.inputs).toEqual([]);
  expect(first.audioLabel).toBe('soundbed0');
  expect(first.filterComplex).toContain('seed=2718');
  expect(first.filterComplex).toContain('lowpass=f=240');
  expect(first.filterComplex).toBe(buildFfmpegPlan(snapshot).filterComplex);
  expect(() =>
    buildFfmpegPlan(
      baseSnapshot({
        soundBeds: [
          { ambience: 'car', volume: 10, timelineStartMs: 0, durationMs: 800 },
        ],
      })
    )
  ).toThrow('Invalid episode sound bed');
});
