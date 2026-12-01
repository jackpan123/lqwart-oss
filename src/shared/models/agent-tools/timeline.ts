/**
 * 时间线域工具(M2 从 director-agent-turn.ts 原样抽取):timeline_commands。
 *
 * 时间线命令执行器。**一行 SQL 都不写** —— 全部落到既有的
 * createDirectorClip / patchDirectorClip / softDeleteDirectorClip:
 * 属主、软删、轨内排序、kind↔track 配对这些纪律自动继承,agent 铺轨与
 * 用户手动拖轨走同一条路。单条失败不掀桌(记 error 继续),模型据此自纠。
 */
import { z } from 'zod';

import {
  DirectorClipCreateInput,
  DirectorClipPatchInput,
  type DirectorTrackName,
} from '@/shared/contracts/director';
import {
  directorClipDurationMs,
  directorClipSpeedPatch,
} from '@/shared/lib/director-timeline-timing';

import {
  createDirectorClip,
  listDirectorClips,
  patchDirectorClip,
  softDeleteDirectorClip,
} from '../director-clip';
import {
  fail,
  isOwnMediaUrl,
  progressSchema,
  type DirectorToolContext,
  type DirectorToolDefinition,
} from './common';

/**
 * 轨名词表。契约里第四轨叫 `captions`(复数),但模型很自然会写
 * `caption` —— 两个都收,落库前归一,免得一个 s 让整批命令失败。
 */
const TimelineTrack = z
  .enum(['video', 'bgm', 'vo', 'captions', 'caption'])
  .transform(
    (value): DirectorTrackName => (value === 'caption' ? 'captions' : value)
  );

const TimelineCommand = z.discriminatedUnion('op', [
  z.object({ op: z.literal('list_clips') }),
  z.object({
    op: z.literal('add_clip'),
    track: TimelineTrack,
    startMs: z.number().int().min(0),
    endMs: z.number().int().min(1).optional(),
    shotId: z.string().optional(),
    resourceUrl: z.string().optional(),
    resourceType: z.enum(['image', 'video', 'audio']).optional(),
    sourceInMs: z.number().int().min(0).optional(),
    sourceOutMs: z.number().int().min(1).optional(),
    speed: z.number().positive().max(4).optional(),
    text: z.string().max(500).optional(),
    volume: z.number().min(0).max(1).optional(),
    afterClipId: z.string().optional(),
  }),
  z.object({
    op: z.literal('update_clip'),
    clipId: z.string(),
    startMs: z.number().int().min(0).optional(),
    endMs: z.number().int().min(1).optional(),
    sourceInMs: z.number().int().min(0).optional(),
    sourceOutMs: z.number().int().min(1).optional(),
    text: z.string().max(500).optional(),
    volume: z.number().min(0).max(1).optional(),
    speed: z.number().positive().max(4).optional(),
  }),
  z.object({ op: z.literal('delete_clip'), clipId: z.string() }),
]);
type TimelineCommand = z.infer<typeof TimelineCommand>;

const TimelineCommandList = z.array(TimelineCommand).min(1).max(40);

interface TimelineCommandResult {
  op: string;
  ok: boolean;
  clipId?: string;
  error?: string;
}

async function runTimelineCommands(
  userId: string,
  storyId: string,
  commands: readonly TimelineCommand[]
): Promise<
  | { ok: false; error: string; message: string }
  | { ok: true; results: TimelineCommandResult[]; clips: unknown[] }
> {
  let clips = await listDirectorClips(userId, storyId);
  if (!clips)
    return { ok: false, error: 'not_found', message: 'story not found' };

  /*
   * 批内起点账本。`clips` 是**批开始时**的快照,而一批命令会边跑边改库:
   * 只读快照的话,`[{update start=2000},{update end=7000}]` 这种两步调整会
   * 拿第一步之前的起点去算第二步的时长(0→7000 而不是 2000→7000),写出
   * 一条比模型要求长 2 秒的 clip,两步都报 ok;同批先 add 再 update 的那条
   * clip 则永远「clip not found」。起点是 update 唯一要从快照里读的东西,
   * 所以维护这一个小账本就够,不必每步重读全表。
   */
  const clipById = new Map(clips.map((clip) => [clip.id, clip]));
  const startById = new Map<string, number>();
  for (const clip of clips) startById.set(clip.id, clip.timelineStartMs);

  const results: TimelineCommandResult[] = [];
  let dirty = false;

  for (const command of commands) {
    try {
      switch (command.op) {
        case 'list_clips': {
          results.push({ op: command.op, ok: true });
          break;
        }
        case 'add_clip': {
          const kind =
            command.track === 'video' && command.shotId
              ? 'shot'
              : command.track === 'captions'
                ? 'text'
                : 'resource';
          if (command.resourceUrl && !isOwnMediaUrl(command.resourceUrl)) {
            /* 模型给的外站 URL 不许进时间线:导出侧只信我们自己的媒体域
               (非白名单 clip 被静默丢弃),播放器侧则是热链外站。 */
            results.push({
              op: command.op,
              ok: false,
              error: 'resourceUrl must be a URL a generate_* tool returned',
            });
            break;
          }
          const durationMs =
            typeof command.endMs === 'number'
              ? command.endMs - command.startMs
              : undefined;
          if (durationMs !== undefined && durationMs <= 0) {
            results.push({
              op: command.op,
              ok: false,
              error: 'endMs must be greater than startMs',
            });
            break;
          }
          const timedMedia =
            kind !== 'text' && command.resourceType !== 'image';
          const sourceOutMs =
            command.sourceOutMs ??
            (timedMedia && durationMs !== undefined
              ? (command.sourceInMs ?? 0) +
                Math.round(durationMs * (command.speed ?? 1))
              : undefined);
          if (
            timedMedia &&
            durationMs !== undefined &&
            sourceOutMs !== undefined &&
            Math.abs(
              (sourceOutMs - (command.sourceInMs ?? 0)) / (command.speed ?? 1) -
                durationMs
            ) > 1
          ) {
            results.push({
              op: command.op,
              ok: false,
              error: 'endMs conflicts with the source window and speed',
            });
            break;
          }
          const input = DirectorClipCreateInput.safeParse({
            track: command.track,
            kind,
            timelineStartMs: command.startMs,
            ...(durationMs !== undefined ? { durationMs } : {}),
            ...(command.shotId ? { shotId: command.shotId } : {}),
            ...(command.resourceUrl
              ? {
                  resourceUrl: command.resourceUrl,
                  resourceType:
                    command.track === 'bgm' || command.track === 'vo'
                      ? 'audio'
                      : (command.resourceType ?? 'video'),
                }
              : {}),
            ...(command.text !== undefined ? { text: command.text } : {}),
            ...(typeof command.volume === 'number'
              ? { volume: command.volume }
              : {}),
            ...(command.sourceInMs !== undefined
              ? { sourceInMs: command.sourceInMs }
              : {}),
            ...(sourceOutMs !== undefined ? { sourceOutMs } : {}),
            ...(command.speed !== undefined ? { speed: command.speed } : {}),
            ...(command.afterClipId
              ? { afterClipId: command.afterClipId }
              : {}),
          });
          if (!input.success) {
            results.push({
              op: command.op,
              ok: false,
              error: input.error.issues[0]?.message ?? 'invalid clip',
            });
            break;
          }
          const clipId = await createDirectorClip(userId, storyId, input.data);
          if (!clipId) {
            results.push({
              op: command.op,
              ok: false,
              error: 'clip not created (limit reached or unknown anchor)',
            });
            break;
          }
          dirty = true;
          startById.set(clipId, command.startMs);
          const createdClip = (await listDirectorClips(userId, storyId))?.find(
            (clip) => clip.id === clipId
          );
          if (createdClip) clipById.set(clipId, createdClip);
          results.push({ op: command.op, ok: true, clipId });
          break;
        }
        case 'update_clip': {
          const currentStartMs = startById.get(command.clipId);
          if (currentStartMs === undefined) {
            results.push({
              op: command.op,
              ok: false,
              error: 'clip not found',
            });
            break;
          }
          const startMs = command.startMs ?? currentStartMs;
          const durationMs =
            typeof command.endMs === 'number'
              ? command.endMs - startMs
              : undefined;
          if (durationMs !== undefined && durationMs <= 0) {
            results.push({
              op: command.op,
              ok: false,
              error: 'endMs must be greater than startMs',
            });
            break;
          }
          const currentClip = clipById.get(command.clipId)!;
          if (
            command.speed !== undefined &&
            command.speed !== 1 &&
            currentClip.kind === 'text'
          ) {
            results.push({
              op: command.op,
              ok: false,
              error: 'Captions use startMs/endMs, not playback speed',
            });
            break;
          }
          const speedPatch =
            command.speed !== undefined &&
            currentClip.kind !== 'text' &&
            currentClip.resourceType !== 'image'
              ? directorClipSpeedPatch(currentClip, command.speed)
              : null;
          if (
            command.speed !== undefined &&
            currentClip.kind !== 'text' &&
            currentClip.resourceType !== 'image' &&
            !speedPatch &&
            durationMs === undefined &&
            command.sourceOutMs === undefined
          ) {
            results.push({
              op: command.op,
              ok: false,
              error:
                'Set an explicit endMs or sourceOutMs before changing speed on an unmeasured clip',
            });
            break;
          }
          const endPatch =
            durationMs !== undefined &&
            currentClip.kind !== 'text' &&
            currentClip.resourceType !== 'image'
              ? {
                  sourceOutMs:
                    (command.sourceInMs ?? currentClip.sourceInMs ?? 0) +
                    Math.round(
                      durationMs * (command.speed ?? currentClip.speed ?? 1)
                    ),
                }
              : {};
          if (
            durationMs !== undefined &&
            command.sourceOutMs !== undefined &&
            'sourceOutMs' in endPatch &&
            Math.abs(command.sourceOutMs - endPatch.sourceOutMs!) > 1
          ) {
            results.push({
              op: command.op,
              ok: false,
              error: 'endMs conflicts with the source window and speed',
            });
            break;
          }
          const patch = DirectorClipPatchInput.safeParse({
            ...speedPatch,
            ...endPatch,
            ...(command.sourceInMs !== undefined
              ? { sourceInMs: command.sourceInMs }
              : {}),
            ...(command.sourceOutMs !== undefined
              ? { sourceOutMs: command.sourceOutMs }
              : {}),
            ...(command.startMs !== undefined
              ? { timelineStartMs: command.startMs }
              : {}),
            ...(durationMs !== undefined ? { durationMs } : {}),
            ...(command.text !== undefined ? { text: command.text } : {}),
            ...(typeof command.volume === 'number'
              ? { volume: command.volume }
              : {}),
            ...(typeof command.speed === 'number'
              ? { speed: command.speed }
              : {}),
          });
          if (!patch.success) {
            results.push({
              op: command.op,
              ok: false,
              error: patch.error.issues[0]?.message ?? 'empty patch',
            });
            break;
          }
          const ok = await patchDirectorClip(
            userId,
            command.clipId,
            patch.data
          );
          if (ok) {
            dirty = true;
            clipById.set(command.clipId, { ...currentClip, ...patch.data });
            if (command.startMs !== undefined) {
              startById.set(command.clipId, command.startMs);
            }
          }
          results.push({
            op: command.op,
            ok,
            clipId: command.clipId,
            ...(ok ? {} : { error: 'clip not updated' }),
          });
          break;
        }
        case 'delete_clip': {
          const ok = await softDeleteDirectorClip(userId, command.clipId);
          if (ok) {
            dirty = true;
            startById.delete(command.clipId);
          }
          results.push({
            op: command.op,
            ok,
            clipId: command.clipId,
            ...(ok ? {} : { error: 'clip not found' }),
          });
          break;
        }
      }
    } catch (err) {
      results.push({
        op: command.op,
        ok: false,
        error: err instanceof Error ? err.message : 'command failed',
      });
    }
  }

  if (dirty) {
    clips = (await listDirectorClips(userId, storyId)) ?? clips;
  }
  return {
    ok: true,
    results,
    /* 执行后的真实轨面 —— agent 每批都拿到最新事实,不必再多调一次读盘。 */
    clips: clips.map((clip) => ({
      id: clip.id,
      track: clip.trackId.split(':').pop(),
      kind: clip.kind,
      startMs: clip.timelineStartMs,
      durationMs:
        clip.sourceOutMs != null || clip.durationMs != null
          ? directorClipDurationMs(clip)
          : null,
      resourceType: clip.resourceType,
      sourceInMs: clip.sourceInMs,
      sourceOutMs: clip.sourceOutMs,
      speed: clip.speed,
      shotId: clip.shotId,
      text: clip.text,
      url: clip.resourceUrl,
      volume: clip.volume,
    })),
  };
}

export function createTimelineCommandsTool(
  ctx: DirectorToolContext
): DirectorToolDefinition<typeof parameters> {
  const parameters = z.object({
    commands: z
      .string()
      .describe(
        'JSON array of ops, e.g. [{"op":"add_clip","track":"captions","startMs":2000,"endMs":5000,"text":"Morning finds her slowly."}]'
      ),
    progress: progressSchema,
  });
  return {
    name: 'timeline_commands',
    description:
      'Edit the four-track timeline. commands = JSON array of ops: ' +
      'list_clips {} | ' +
      'add_clip {track:"video"|"bgm"|"vo"|"captions", startMs, endMs?, shotId?, resourceUrl?, resourceType?, sourceInMs?, sourceOutMs?, speed?, text?, volume?} | ' +
      'update_clip {clipId, startMs?, endMs?, sourceInMs?, sourceOutMs?, text?, volume?, speed?} | ' +
      'delete_clip {clipId}. ' +
      'Track rules: video carries a shotId, or an explicit owned resourceUrl with resourceType=image/video. Images require endMs as a storyboard hold and cannot have source trimming or speed. Timed-media endMs must match its source window and speed. bgm and vo carry audio (resourceUrl required, must be a URL a generate_* tool returned), captions carry text (text and endMs required). ' +
      'For spoken lines prefer generate_dialogue — it lays captions on the exact per-line windows it measured; even splitting across a block is acceptable only for narration recorded with generate_voiceover.',
    parameters,
    execute: async ({ commands }) => {
      let raw: unknown;
      try {
        raw = JSON.parse(commands);
      } catch {
        return fail('invalid_input', 'commands is not valid JSON');
      }
      const parsed = TimelineCommandList.safeParse(raw);
      if (!parsed.success) {
        return fail(
          'invalid_input',
          `invalid commands: ${parsed.error.issues[0]?.message ?? 'unknown op'}`
        );
      }
      return runTimelineCommands(ctx.userId, ctx.storyId, parsed.data);
    },
  };
}
