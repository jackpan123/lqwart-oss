# Agent 头像资源位(ADR 0010 §7,M6)

名册 `src/shared/contracts/director.ts` 的 `AGENT_ROLES[].avatar` 约定路径为
`/imgs/agents/<id>.png`(supervisor / art_director / screenwriter /
character_designer / scene_designer / storyboard_artist / editor / sound_designer)。

真实 PNG 未就位时 UI 一律回落首字母头像(`director-agent-avatar.tsx`),
不构成布局差异;资源到齐放进本目录即可,代码零改动。

口径(2026-10-17 会员态实测):`storyboard_artist`(分镜师)取代原推断的
`animator`;`editor` 保留资源位但它不是对话 agent(对齐目标为编辑器 UI
增强,见 AGENT_ROLES 头注)。
