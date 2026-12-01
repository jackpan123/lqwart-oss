/**
 * 交接目录(批⑦)= TOOL_CATALOG 减 ORI_TOOL_CATALOG,运行期算。
 *
 * 守的是:聊天里做得了的面不会被推出去、编造的 slug 查不到、image-upscale
 * 那种带模型段的 href 取的是工具段而不是末段。
 */
import { describe, expect, it } from 'vitest';

import {
  buildOriHandoffBlock,
  ORI_TOOL_CATALOG,
  oriHandoffToolInfo,
  oriHandoffTools,
} from '@/config/agent/ori-tools';
import { TOOL_CATALOG } from '@/config/tools/catalog';

describe('oriHandoffTools', () => {
  it('白名单里的面一律不在交接目录里', () => {
    const slugs = new Set(oriHandoffTools().map((info) => info.tool));
    for (const info of ORI_TOOL_CATALOG) {
      expect(slugs.has(info.tool)).toBe(false);
    }
  });

  it('slug 取 /suite/{slug} 段,不是 href 末段;同 slug 只留一张', () => {
    const upscale = oriHandoffToolInfo('image-upscale');
    expect(upscale?.href).toBe('/suite/image-upscale/topaz-lab');
    expect(oriHandoffToolInfo('topaz-lab')).toBeNull();
    const tools = oriHandoffTools().map((info) => info.tool);
    expect(new Set(tools).size).toBe(tools.length);
    /* character 区的 Talking Video 指 lip-sync,video 区先占了它。 */
    expect(oriHandoffToolInfo('lip-sync')?.section).toBe('video');
  });

  it('媒体类型按分区推;character 归 image', () => {
    expect(oriHandoffToolInfo('lip-sync')?.mediaType).toBe('video');
    expect(oriHandoffToolInfo('create-world')?.mediaType).toBe('world');
    expect(oriHandoffToolInfo('voice-clone')?.mediaType).toBe('audio');
    expect(oriHandoffToolInfo('character')?.mediaType).toBe('image');
  });

  it('查表:编的 slug 回 null', () => {
    expect(oriHandoffToolInfo('make-me-famous')).toBeNull();
  });

  it('HANDOFF TOOLS 段每个可交接 slug 一行,带目录那句描述', () => {
    const block = buildOriHandoffBlock();
    expect(block.startsWith('HANDOFF TOOLS')).toBe(true);
    for (const info of oriHandoffTools()) {
      expect(block).toContain(
        `- ${info.tool} (${info.mediaType}) — ${info.title}: ${info.description}`
      );
    }
    const cardCount = TOOL_CATALOG.reduce((n, s) => n + s.cards.length, 0);
    expect(oriHandoffTools().length).toBeLessThan(cardCount);
  });
});
