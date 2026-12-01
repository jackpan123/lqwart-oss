import { describe, expect, it } from 'vitest';

import { conflictingCharacterAppearance } from '@/shared/lib/director-character-identity';
import { selectSegmentTargets } from '@/shared/lib/director-generation-scope';
import {
  directorSeriesPlan,
  plannedEpisodeBrief,
} from '@/shared/lib/director-series-plan';

const targets = [1, 2, 3].map((number) => ({
  number,
  shotId: `s${number}`,
  duration: 15,
  hasVideo: number === 1,
}));
describe('user generation scope', () => {
  it.each(['只生成第一段', '只生成第1个视频', 'Generate the first segment'])(
    'keeps an absolute first segment instead of moving to an unfinished one: %s',
    (request) => {
      const result = selectSegmentTargets(targets, ['s1', 's2', 's3'], request);
      expect(result.selected).toEqual([]);
      expect(result.skipped.map((x) => x.number)).toEqual([1]);
      expect(
        selectSegmentTargets(
          targets.map((x) => ({ ...x, hasVideo: false })),
          ['s1', 's2', 's3'],
          request
        ).selected.map((x) => x.number)
      ).toEqual([1]);
    }
  );
  it('supports ordinal reshoots and whole first-scene requests', () => {
    expect(
      selectSegmentTargets(
        targets,
        ['s1', 's2', 's3'],
        '重拍第一段'
      ).selected.map((x) => x.number)
    ).toEqual([1]);
    expect(
      selectSegmentTargets(
        targets,
        ['s1', 's2', 's3'],
        '只生成第二段'
      ).selected.map((x) => x.number)
    ).toEqual([2]);
    const scenes = targets.map((x) => ({
      ...x,
      hasVideo: false,
      sceneNumber: x.number < 3 ? 1 : 2,
    }));
    expect(
      selectSegmentTargets(
        scenes,
        ['s1', 's2', 's3'],
        'Generate the first scene'
      ).selected.map((x) => x.number)
    ).toEqual([1, 2]);
  });
  it.each(['音频', '音效', '声音', '对白', '背景音乐'])(
    'keeps video scope when only %s is disabled',
    (medium) => {
      expect(
        selectSegmentTargets(
          targets,
          ['s2', 's3'],
          `只生成分镜 2、3，不生成${medium}`
        ).selected.map((x) => x.number)
      ).toEqual([2, 3]);
    }
  );
  it('keeps English video selection without audio while still honoring a video stop', () => {
    expect(
      selectSegmentTargets(
        targets,
        [],
        'Generate segments 2,3; do not generate audio'
      ).selected.map((x) => x.number)
    ).toEqual([2, 3]);
    expect(
      selectSegmentTargets(
        targets,
        ['s2', 's3'],
        'Do not generate video or audio'
      ).selected
    ).toEqual([]);
  });
  it.each([
    '不生成音频和视频',
    '不要生成字幕、配音或视频',
    'do not generate audio or video',
    'do not generate music and storyboards',
  ])('does not ignore a combined prohibition: %s', (request) => {
    expect(
      selectSegmentTargets(targets, ['s2', 's3'], request).selected
    ).toEqual([]);
    expect(
      selectSegmentTargets(targets, ['s2', 's3'], `生成分镜 2；${request}`)
        .selected
    ).toEqual([]);
  });
  it('resolves scene-only scope from the actual board and honors scene exclusions', () => {
    const scenes = targets.map((target) => ({
      ...target,
      sceneNumber: target.number < 3 ? 1 : 2,
    }));
    expect(
      selectSegmentTargets(
        scenes,
        ['s1', 's2', 's3'],
        '先只生成第一场'
      ).selected.map((x) => x.number)
    ).toEqual([2]);
    expect(
      selectSegmentTargets(
        scenes,
        ['s1', 's2', 's3'],
        '生成全部，不要生成第二场'
      ).selected.map((x) => x.number)
    ).toEqual([2]);
    expect(
      selectSegmentTargets(
        scenes,
        ['s1', 's2', 's3'],
        '重拍第一场'
      ).selected.map((x) => x.number)
    ).toEqual([1, 2]);
    expect(
      selectSegmentTargets(scenes, [], 'generate the first scene').selected.map(
        (x) => x.number
      )
    ).toEqual([2]);
    expect(
      selectSegmentTargets(scenes, [], '生成分镜 2，不生成字幕').selected.map(
        (x) => x.number
      )
    ).toEqual([2]);
  });
  it('handles postponed segments and does not start another video for a stop request', () => {
    for (const text of [
      '分镜 2 不生成',
      '暂不生成',
      '停止生成视频',
      '不要重拍分镜 1',
    ]) {
      expect(
        selectSegmentTargets(targets, ['s1', 's2', 's3'], text).selected
      ).toEqual([]);
    }
    expect(
      selectSegmentTargets(
        targets,
        ['s1', 's2', 's3'],
        '只生成分镜 1 和分镜 2，其他分镜先不生成'
      ).selected.map((x) => x.number)
    ).toEqual([2]);
    expect(
      selectSegmentTargets(
        targets,
        ['s2', 's3'],
        '分镜 2 暂不生成，其余都生成'
      ).selected.map((x) => x.number)
    ).toEqual([3]);
  });
  it('first means one unfinished segment even when the model proposes all', () => {
    expect(
      selectSegmentTargets(
        targets,
        ['s1', 's2', 's3'],
        '满意，请先生成1个分镜视频'
      ).selected.map((x) => x.shotId)
    ).toEqual(['s2']);
  });
  it('named segments exclude completed videos unless explicitly reshot', () => {
    expect(
      selectSegmentTargets(targets, ['s1', 's3'], '生成分镜 1、3').selected.map(
        (x) => x.shotId
      )
    ).toEqual(['s3']);
    expect(
      selectSegmentTargets(targets, ['s1'], '重拍分镜 1').selected.map(
        (x) => x.shotId
      )
    ).toEqual(['s1']);
    expect(
      selectSegmentTargets(targets, ['s1'], '不要重拍分镜 1').selected
    ).toEqual([]);
  });
  it('does not widen a reshoot or generate a negated target', () => {
    const completed = targets.map((x) => ({ ...x, hasVideo: true }));
    expect(
      selectSegmentTargets(
        completed,
        ['s1', 's3'],
        '重拍分镜 1，再生成分镜 3'
      ).selected.map((x) => x.number)
    ).toEqual([1]);
    expect(
      selectSegmentTargets(
        targets,
        ['s2', 's3'],
        '生成分镜 2，不要生成分镜 3'
      ).selected.map((x) => x.number)
    ).toEqual([2]);
    expect(
      selectSegmentTargets(targets, ['s2'], '不要生成视频').selected
    ).toEqual([]);
    expect(
      selectSegmentTargets(targets, [], '生成分镜 2,3').selected.map(
        (x) => x.number
      )
    ).toEqual([2, 3]);
  });
  it('supports ranges, English and excludes unrelated model targets', () => {
    expect(
      selectSegmentTargets(
        targets,
        ['s1', 's2', 's3'],
        '只生成分镜 3'
      ).selected.map((x) => x.number)
    ).toEqual([3]);
    expect(
      selectSegmentTargets(targets, [], 'Generate segments 1–3').selected.map(
        (x) => x.number
      )
    ).toEqual([2, 3]);
    expect(
      selectSegmentTargets(
        targets,
        [],
        '满意，请继续生成全部分镜视频'
      ).selected.map((x) => x.number)
    ).toEqual([2, 3]);
  });
});
describe('source and identity preservation', () => {
  it('keeps an imported script authoritative without forcing a ratio or ending', () => {
    const brief = plannedEpisodeBrief(
      directorSeriesPlan({
        parsedJson: null,
        episodeCount: 1,
        episodeSeconds: 300,
        outline: '雨夜车站',
        fullText: '原剧本',
      }),
      1
    );
    expect(brief).toContain(
      'Preserve its dialogue, actions, scene order and ending'
    );
    expect(brief).not.toContain('Open with a hook');
    expect(brief).not.toContain('Vertical 9:16');
  });
  it('rejects the observed appearance conflict without blocking ordinary action', () => {
    expect(
      conflictingCharacterAppearance(
        '林晚固定造型:黑短发、深色针织外套、便利店围裙'
      )
    ).not.toBeNull();
    expect(
      conflictingCharacterAppearance(
        '林晚擦拭柜台，手指攥住围裙，抬头看向老陈。'
      )
    ).toBeNull();
    expect(
      conflictingCharacterAppearance('Her short black hair and brown sweater')
    ).not.toBeNull();
  });
});
