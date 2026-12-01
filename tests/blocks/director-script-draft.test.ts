// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest';

import {
  readQuickStartDraft,
  saveQuickStartDraft,
} from '@/shared/blocks/director/quick-start-draft';

afterEach(() => sessionStorage.clear());

const parsed = {
  title: '回声来电',
  logline: '验证未来来电',
  characters: [],
  locations: [],
  episodes: [
    {
      index: 1,
      title: '来电',
      synopsis: '她主动查证',
      sceneBeats: ['保留证据', '追问陈默'],
    },
  ],
};

describe('reviewed micro-drama draft recovery', () => {
  it('recovers the source, duration, edited scene order and cast identity together', () => {
    const draft = {
      configId: 'micro-drama',
      values: { script: '完整剧本', episodes: '1', episodeLength: '300' },
      parsedScript: parsed,
      characters: {
        mainCharacters: [
          {
            id: 'pick1',
            entityId: 'entity1',
            label: '林夏',
            kind: 'description' as const,
          },
        ],
      },
    };
    saveQuickStartDraft(draft);
    expect(readQuickStartDraft()).toMatchObject(draft);
  });
  it('keeps the source when a stale or malformed parsed plan cannot be restored', () => {
    sessionStorage.setItem(
      'lqwart:director:quick-start-draft',
      JSON.stringify({
        configId: 'micro-drama',
        values: { script: '完整剧本' },
        parsedScript: { title: 'broken' },
      })
    );
    expect(readQuickStartDraft()).toMatchObject({
      values: { script: '完整剧本' },
      parsedScript: null,
    });
  });
});
