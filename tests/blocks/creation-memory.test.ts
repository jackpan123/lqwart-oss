/**
 * 工作台参数持久化模块(creation-memory)的契约断言:
 * roundtrip、版本作废、坏数据不炸 —— 记忆是增强不是依赖,
 * 任何脏数据都必须回落成「没有记忆」而不是抛错。
 * node 环境 + 内存 localStorage stub(不依赖 jsdom 的 storage 实现)。
 */
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  CREATE_IMAGE_MODEL_COOKIE,
  loadToolForm,
  loadToolModel,
  loadVideoDraft,
  saveToolForm,
  saveToolModel,
  saveVideoDraft,
} from '@/shared/blocks/image-suite/creation-memory';

const STORAGE_KEY = 'lqwart:creation-memory';

const store = new Map<string, string>();
vi.stubGlobal('window', {
  localStorage: {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => void store.set(key, value),
    removeItem: (key: string) => void store.delete(key),
    clear: () => store.clear(),
  },
});
afterAll(() => vi.unstubAllGlobals());

describe('creation-memory', () => {
  beforeEach(() => {
    store.clear();
  });

  it('表单快照 roundtrip:存进去的语义字段原样读回', () => {
    saveToolForm('create-image', {
      prompt: 'a red panda',
      aspect: '16:9',
      resolution: '2K',
      autoPolish: true,
      count: 3,
      refs: ['https://r2/a.png'],
      uploads: [null, 'https://r2/b.png'],
      segments: ['ultra'],
      checks: [true],
    });
    const snapshot = loadToolForm('create-image');
    expect(snapshot).toMatchObject({
      prompt: 'a red panda',
      aspect: '16:9',
      resolution: '2K',
      autoPolish: true,
      count: 3,
      refs: ['https://r2/a.png'],
      uploads: [null, 'https://r2/b.png'],
      segments: ['ultra'],
      checks: [true],
    });
    // 工具之间互不串:没存过的键读 null
    expect(loadToolForm('image-variations')).toBeNull();
  });

  it('modelByTool roundtrip 且逐工具独立', () => {
    saveToolModel('create-image', 'gpt-image-2');
    saveToolModel('image-variations', 'grok-imagine');
    expect(loadToolModel('create-image')).toBe('gpt-image-2');
    expect(loadToolModel('image-variations')).toBe('grok-imagine');
    expect(loadToolModel('face-swap')).toBeNull();
  });

  it('版本不符整体作废:结构升级绝不半解释旧快照', () => {
    store.set(
      STORAGE_KEY,
      JSON.stringify({
        v: 0,
        modelByTool: { 'create-image': 'old-model' },
        formByTool: { 'create-image': { _v: 0, prompt: 'stale' } },
      })
    );
    expect(loadToolModel('create-image')).toBeNull();
    expect(loadToolForm('create-image')).toBeNull();
  });

  it('坏 JSON 回落空并可被后续写入自愈', () => {
    store.set(STORAGE_KEY, '{corrupted');
    expect(loadToolForm('create-image')).toBeNull();
    saveToolModel('create-image', 'seedream-4.5');
    expect(loadToolModel('create-image')).toBe('seedream-4.5');
  });

  describe('视频草稿 byModel(LQW-163,可选追加、不提版本)', () => {
    const VIDEO_KEY = 'lqwart:video-draft';

    it('roundtrip:byModel 随草稿存取', () => {
      saveVideoDraft('create-video', {
        modelSlug: 'seedance-2.5',
        byModel: {
          'seedance-2.5': { resolution: '720p', generateAudio: false },
        },
        input: { prompt: 'p' },
      });
      expect(loadVideoDraft('create-video')?.byModel).toEqual({
        'seedance-2.5': { resolution: '720p', generateAudio: false },
      });
    });

    it('老草稿(没有 byModel)照常能读', () => {
      store.set(
        VIDEO_KEY,
        JSON.stringify({
          v: 1,
          byTool: {
            'create-video': {
              _v: 1,
              savedAt: 1,
              modelSlug: 'seedance-2.5',
              input: { prompt: 'old', resolution: '480p' },
            },
          },
        })
      );
      const draft = loadVideoDraft('create-video');
      expect(draft?.input).toEqual({ prompt: 'old', resolution: '480p' });
      expect(draft?.byModel).toBeUndefined();
    });

    it('byModel 坏形状只丢这一位,草稿其余照常', () => {
      store.set(
        VIDEO_KEY,
        JSON.stringify({
          v: 1,
          byTool: {
            'create-video': {
              _v: 1,
              savedAt: 1,
              input: { prompt: 'keep' },
              byModel: ['broken'],
            },
          },
        })
      );
      const draft = loadVideoDraft('create-video');
      expect(draft?.input).toEqual({ prompt: 'keep' });
      expect(draft?.byModel).toBeUndefined();
    });
  });
});

/**
 * Create Image 的记忆模型同步写落地 cookie(LQW-257):服务端壳页据此一跳
 * redirect。值是 routeSlug;记忆没变也照写(只有 localStorage 的老用户补上)。
 */
describe('creation-memory · 落地 cookie(LQW-257)', () => {
  const writes: string[] = [];
  beforeEach(() => {
    store.clear();
    writes.length = 0;
    Object.defineProperty(globalThis, 'document', {
      configurable: true,
      value: {
        set cookie(value: string) {
          writes.push(value);
        },
      },
    });
  });
  afterAll(() => {
    Reflect.deleteProperty(globalThis, 'document');
  });

  it('create-image 存模型时写 cookie:值 = routeSlug,Path=/、一年、SameSite=Lax', () => {
    saveToolModel('create-image', 'z-image-turbo', 'z-image');
    expect(loadToolModel('create-image')).toBe('z-image-turbo');
    expect(writes).toHaveLength(1);
    const [cookie] = writes;
    expect(cookie.startsWith(`${CREATE_IMAGE_MODEL_COOKIE}=z-image;`)).toBe(
      true
    );
    expect(cookie).toContain('Path=/');
    expect(cookie).toContain(`Max-Age=${60 * 60 * 24 * 365}`);
    expect(cookie).toContain('SameSite=Lax');
  });

  it('记忆没变也照写 cookie(老用户补上);别的工具 / 没给 routeSlug 不写', () => {
    saveToolModel('create-image', 'z-image-turbo', 'z-image');
    saveToolModel('create-image', 'z-image-turbo', 'z-image');
    expect(writes).toHaveLength(2);
    saveToolModel('image-variations', 'z-image-turbo', 'z-image');
    saveToolModel('create-image', 'gpt-image-2');
    expect(writes).toHaveLength(2);
  });

  it('没有 document(服务端 / 非浏览器)不炸,记忆照写', () => {
    Reflect.deleteProperty(globalThis, 'document');
    expect(() =>
      saveToolModel('create-image', 'gpt-image-2', 'gpt-image-2')
    ).not.toThrow();
    expect(loadToolModel('create-image')).toBe('gpt-image-2');
  });
});
