'use client';

/**
 * 流水线进度条(ADR 0010 §7 / 设计稿 §8,M6):工作台聊天面板顶部,
 * 按 `AGENT_PIPELINE_STAGES` 的顺序渲染(阶段表在契约层,可配置,这里
 * 不硬编码顺序),消费 `agent_progress {stage}` 事件的最新值高亮当前段。
 * 会话里一条 `agent_progress` 都没有(legacy 单 Agent 引擎)时整条不渲染,
 * 布局骨架零变化。
 *
 * 分镜,evidence.md 截图 24/50/57);合成成片后无剪辑段(剪辑是画布节点+
 * 全屏编辑器,不占进度条),音效无独立段(音效总监在分镜段内出场)。
 */
import { Check } from 'lucide-react';

import {
  AGENT_PIPELINE_STAGES,
  type AgentPipelineStage,
} from '@/shared/contracts/agent-chat';

import { useDirectorStudioT } from './director-studio-i18n';


export function DirectorAgentPipeline({
  stage,
}: {
  stage: AgentPipelineStage;
}) {
  const t = useDirectorStudioT();
  const currentIndex = AGENT_PIPELINE_STAGES.indexOf(stage);
  return (
    <ol
      aria-label={t('pipeline.label')}
      className="m-0 flex w-full list-none items-center gap-1 overflow-x-auto p-0"
    >
      {AGENT_PIPELINE_STAGES.map((id, index) => {
        const done = currentIndex >= 0 && index < currentIndex;
        const current = index === currentIndex;
        return (
          <li
            key={id}
            aria-current={current ? 'step' : undefined}
            className="flex shrink-0 items-center gap-1"
          >
            {index > 0 ? (
              <span
                aria-hidden
                className={`mx-0.5 h-px w-2 ${done || current ? 'bg-[#6f7479]' : 'bg-[#2D2D2D]'}`}
              />
            ) : null}
            <span
              aria-hidden
              className={`flex size-3.5 items-center justify-center rounded-full ${
                current
                  ? 'bg-[#fb23c2]'
                  : done
                    ? 'bg-[#3a3d41] text-[#b0b4ba]'
                    : 'border border-[#2D2D2D]'
              }`}
            >
              {done ? <Check size={9} /> : null}
            </span>
            <span
              className={`text-[11px] ${
                current
                  ? 'font-semibold text-[#edeef0]'
                  : done
                    ? 'text-[#8a9095]'
                    : 'text-[#6f7479]'
              }`}
            >
              {t(`pipeline.stages.${id}`)}
            </span>
          </li>
        );
      })}
    </ol>
  );
}
