/**
 * - 技能 = 一套带方法论的创作流程。选中后 composer 的「技能」钮变成技能名
 *   (绿色)、输入框占位换成该技能的提示(如「故事板做视频」→「描述你想要
 *   的故事主角和场景」);发出去的消息按该技能的方法论执行。短剧·漫剧分类
 *   下是 Seedance 视频创作导演 / 批量视频助手 / 武打动作与特效导演 / 故事板
 *   做视频,首页技能行另有 角色设计 / 场景设计 / 道具设计。
 * - 模板 = 提示词预设(弹层标题「提示词预设」:全部模板 / 我的模板 / 最近
 *   使用、行业筛选、搜索)。点一张卡把整段提示词灌进输入框,不自动发送。
 *
 * 我们的技能指令**只在服务端**拼进模型输入:客户端只上送 `skillId`,路由按
 * 里塞字)。气泡里仍只显示用户自己打的那句话。
 */
import { z } from 'zod';

export const DIRECTOR_SKILL_IDS = [
  'character_design',
  'scene_design',
  'prop_design',
  'storyboard_video',
  'batch_video',
  'action_director',
  'video_prompt_director',
] as const;

export const DirectorSkillId = z.union([
  z.enum(DIRECTOR_SKILL_IDS),
  z.string().regex(/^dps_[0-9a-f-]{36}$/),
]);
export type DirectorSkillId = z.infer<typeof DirectorSkillId>;

export interface DirectorSkill {
  id: DirectorSkillId;
  /** 给规划层的方法论(英文,模型读);用户看不到。 */
  instruction: string;
}

const SPEND_RULE =
  'Keep the normal spend confirmation rules: every generation still goes through the usual confirmation gate.';

export const DIRECTOR_SKILLS: readonly DirectorSkill[] = [
  {
    id: 'character_design',
    instruction: `Character design. Treat the request as a character brief: extract or invent each character's look (age, build, face, hair, wardrobe, signature props) and personality, then design them as reusable project characters with a main image and a face reference, so every later shot can reuse the same identity. Ask one short question only if a key trait is missing. ${SPEND_RULE}`,
  },
  {
    id: 'scene_design',
    instruction: `Scene design. Treat the request as a location brief: define each location's era, layout, lighting, time of day and mood, then design them as reusable project scenes with a main image (and extra angles when useful), so later shots stay spatially consistent. ${SPEND_RULE}`,
  },
  {
    id: 'prop_design',
    instruction: `Prop design. Treat the request as a prop brief: define each key prop's material, scale, wear and how characters handle it, then design them as reusable project props with a clean reference image. ${SPEND_RULE}`,
  },
  {
    id: 'storyboard_video',
    instruction: `Storyboard to video. First turn the request into a short beat sheet with the lead characters and the setting, then plan the storyboard and generate storyboard frames (grid storyboard approach) before any video; use the approved frames as references for the shot videos. Stop for the user's approval after the storyboard frames. ${SPEND_RULE}`,
  },
  {
    id: 'batch_video',
    instruction: `Batch video. The user wants many shot videos produced in one go: map each shot to its references and prompt, show the shot list once for approval, then generate all shot videos together instead of one by one. Keep style, characters and aspect ratio identical across the batch. ${SPEND_RULE}`,
  },
  {
    id: 'action_director',
    instruction: `Action and VFX director. Turn the idea into a fight or action sequence: write a short action script (who attacks, defends, the turn, the finishing move), design the fighters, then storyboard each beat with clear screen direction, impact frames and effects (sparks, energy trails, debris), and keep the moves physically readable in the shot prompts. ${SPEND_RULE}`,
  },
  {
    id: 'video_prompt_director',
    instruction: `Video prompt director. Write every shot's video prompt with a fixed structure: subject and action, camera framing and movement, timing within the clip, lighting and mood, and what must stay unchanged from the reference. Keep one main motion per shot; if a generated shot fails (warped faces, extra limbs, frozen motion), rewrite the prompt to fix the cause before regenerating. ${SPEND_RULE}`,
  },
];

export function directorSkillById(id: string | null | undefined) {
  return DIRECTOR_SKILLS.find((skill) => skill.id === id) ?? null;
}

/** 技能消息喂给模型的原文:方法论在前,用户原话原样附后。 */
export function directorSkillPrompt(skill: DirectorSkill, text: string) {
  return `[Skill selected by the user — ${skill.instruction}]\n\n${text}`;
}

/* ------------------------------------------------------------------ */
/* 模板(提示词预设)                                                   */
/* ------------------------------------------------------------------ */

export const DIRECTOR_TEMPLATE_CATEGORIES = [
  'performance',
  'guofeng',
  'urban',
  'action',
  'suspense',
  'fantasy',
] as const;
export type DirectorTemplateCategory =
  (typeof DIRECTOR_TEMPLATE_CATEGORIES)[number];

export interface DirectorPromptTemplate {
  id: string;
  category: DirectorTemplateCategory;
  /** 卡面配图:取风格库里同题材的示例图(已在我们的 R2 上)。 */
  styleId: string;
  title: { zh: string; en: string };
  prompt: { zh: string; en: string };
}

export const DIRECTOR_PROMPT_TEMPLATES: readonly DirectorPromptTemplate[] = [
  {
    id: 'tpl_rain_window_swordswoman',
    category: 'guofeng',
    styleId: 'st_ink_guofeng',
    title: { zh: '雨窗前擦剑的女侠', en: 'Swordswoman by the rainy window' },
    prompt: {
      zh: '竖屏 9:16，近景。女侠坐在雕花木窗前，低头用白布慢慢擦拭长剑，窗外细雨成线，屋内只点一盏油灯。暖光落在侧脸与剑身上，剑面映出她的眼睛。镜头缓慢推近，最后停在她抬眼的一瞬。古装真人剧照质感，轻微颗粒；不要盔甲、不要文字水印。',
      en: 'Vertical 9:16, close shot. A swordswoman sits by a carved wooden window, slowly wiping her long sword with a white cloth; thin rain falls outside and a single oil lamp lights the room. Warm light on her profile and the blade, her eyes reflected in the steel. Slow push-in that ends the moment she looks up. Period live-action still look, light grain; no armor, no text or watermark.',
    },
  },
  {
    id: 'tpl_riding_heroine',
    category: 'guofeng',
    styleId: 'st_ink_guofeng',
    title: { zh: '红袍女侠策马迎风', en: 'Red-robed heroine on horseback' },
    prompt: {
      zh: '横屏 16:9，侧向跟拍中景。红袍女侠策马疾驰，身体前倾，长发与红色发带一起向后飘起，腰间佩剑。背景是蓝灰色河滩与远山，马蹄溅起水花。暖光落在脸上，衣摆运动方向一致。真人古装剧照质感；不要盔甲、能量拖尾或文字水印。',
      en: 'Horizontal 16:9, side tracking medium shot. A heroine in a red robe gallops forward, leaning in, her hair and red ribbon streaming back, a sword at her waist. Blue-grey riverbank and distant hills behind, hooves splashing water. Warm light on her face, all fabric moving the same way. Live-action period drama look; no armor, energy trails or watermark.',
    },
  },
  {
    id: 'tpl_xianxia_cloud_palace',
    category: 'fantasy',
    styleId: 'st_ink_guofeng',
    title: { zh: '云海仙宫一镜到底', en: 'One-take through the cloud palace' },
    prompt: {
      zh: '竖屏 9:16，一镜到底。汉服少女踏着石阶向上奔跑，镜头从她背后升起，越过云海，露出悬浮在空中的仙宫与飞檐，仙鹤从画面掠过。清晨金色逆光，衣袖随风展开。国风仙侠 3D 质感，画面干净；不要文字。',
      en: 'Vertical 9:16, single continuous take. A girl in hanfu runs up stone steps; the camera rises behind her over a sea of clouds to reveal a floating immortal palace with upturned eaves, cranes crossing the frame. Golden morning backlight, sleeves opening in the wind. Chinese xianxia 3D look, clean frame; no text.',
    },
  },
  {
    id: 'tpl_ceo_elevator',
    category: 'urban',
    styleId: 'st_painted_manju',
    title: { zh: '总裁电梯初遇', en: 'First meeting in the elevator' },
    prompt: {
      zh: '竖屏 9:16，都市短剧。电梯门即将合上，抱着文件的女主冲进来撞上西装男主，文件散落一地。两人同时蹲下去捡，手指碰在一起，男主抬眼看她。冷白色写字楼灯光，浅景深。真人都市剧质感；对白：女主「对、对不起！」。',
      en: 'Vertical 9:16, urban short drama. The elevator doors are closing; the heroine, arms full of files, rushes in and bumps into the man in a suit, papers scattering. Both crouch to pick them up, their fingers touch, he looks up at her. Cool white office light, shallow depth of field. Live-action urban drama look; dialogue — her: "S-sorry!"',
    },
  },
  {
    id: 'tpl_rooftop_confession',
    category: 'urban',
    styleId: 'st_painted_manju',
    title: { zh: '天台夜景告白', en: 'Rooftop confession at night' },
    prompt: {
      zh: '竖屏 9:16，近景对切。城市天台，夜风吹动女生的头发，远处是霓虹与车流。男生把一个旧的易拉罐拉环递给她，轻声说出告白。先拍她的反应特写，再拍两人背影与城市夜景。电影感暖冷对比光；对白自然，不要字幕水印。',
      en: 'Vertical 9:16, close shot / reverse shot. A city rooftop, night wind in her hair, neon and traffic far below. He hands her an old soda-can ring and quietly confesses. First her reaction in close-up, then both of them from behind against the skyline. Cinematic warm/cool contrast; natural dialogue, no subtitles or watermark.',
    },
  },
  {
    id: 'tpl_villain_reveal',
    category: 'performance',
    styleId: 'st_painted_manju',
    title: { zh: '反派身份揭晓', en: 'The villain reveals himself' },
    prompt: {
      zh: '竖屏 9:16，角色表演。宴会厅灯光骤暗，一直温和微笑的管家缓缓摘下白手套，笑容一点点收起，眼神变冷。镜头从中景慢推到眼部特写，背景人群虚化。低调光，冷色边缘光；台词：「这一天，我等了二十年。」',
      en: 'Vertical 9:16, character performance. The banquet hall lights dim; the always-smiling butler slowly takes off his white gloves, the smile fading as his eyes turn cold. Slow push from medium shot to an extreme close-up of his eyes, the crowd blurred behind. Low-key light with a cold rim; line: "I have waited twenty years for this day."',
    },
  },
  {
    id: 'tpl_tearful_goodbye',
    category: 'performance',
    styleId: 'st_cinematic_real',
    title: { zh: '车站含泪告别', en: 'Tearful goodbye at the station' },
    prompt: {
      zh: '竖屏 9:16，角色表演。老式火车站台，母亲隔着车窗握住儿子的手，火车开始缓缓移动，她一路小跑跟着，最后松开手停在原地。从车内向外拍，母亲的身影逐渐变小。阴天柔光，怀旧胶片色调；不要文字。',
      en: "Vertical 9:16, character performance. An old railway platform: a mother holds her son's hand through the train window; the train starts moving, she jogs alongside, finally lets go and stops. Shot from inside the carriage as she grows smaller. Overcast soft light, nostalgic film tones; no text.",
    },
  },
  {
    id: 'tpl_alley_fight',
    category: 'action',
    styleId: 'st_cinematic_real',
    title: { zh: '雨夜巷战', en: 'Rainy alley fight' },
    prompt: {
      zh: '竖屏 9:16，动作戏。雨夜窄巷，男主被三名黑衣人围住。第一拍：侧身躲过铁棍；第二拍：肘击反打，水花四溅；第三拍：转身一记扫腿，对手倒地。每拍一个主要动作，镜头贴身跟拍，慢动作只用在击中瞬间。霓虹反光的湿地面；动作清晰可读，不要肢体变形。',
      en: 'Vertical 9:16, action scene. A narrow alley on a rainy night, the hero surrounded by three men in black. Beat 1: he sidesteps an iron bar; beat 2: an elbow counter, water spraying; beat 3: a spinning sweep that drops the last attacker. One main move per beat, close handheld follow, slow motion only on impact. Neon reflections on the wet ground; readable moves, no warped limbs.',
    },
  },
  {
    id: 'tpl_sword_clash',
    category: 'action',
    styleId: 'st_cinematic_real',
    title: { zh: '古战场双剑对决', en: 'Sword duel on the old battlefield' },
    prompt: {
      zh: '横屏 16:9，武打特效。荒废古战场，白衣剑客与黑甲狂战士相向冲锋，两剑相撞迸出火花与气浪，地面碎石飞起。先全景交代站位，再中景交锋三合，最后特写剑刃相抵。黄昏逆光，尘土飞扬；特效克制，不要文字。',
      en: 'Horizontal 16:9, martial arts VFX. An abandoned ancient battlefield: a swordsman in white and a berserker in black armor charge each other; blades clash with sparks and a shockwave, gravel flying. Wide shot for positions, medium shot for three exchanges, then a close-up of locked blades. Dusk backlight, swirling dust; restrained effects, no text.',
    },
  },
  {
    id: 'tpl_locked_room',
    category: 'suspense',
    styleId: 'st_cinematic_real',
    title: { zh: '密室里的第二个人', en: 'Someone else in the locked room' },
    prompt: {
      zh: '竖屏 9:16，悬疑。女主独自在反锁的旧公寓里整理遗物，镜子里一闪而过另一个人影。她猛地回头，身后空无一人，只有衣柜门缓缓打开一条缝。手持镜头，冷绿色调，大面积暗部；音效只保留钟表滴答声。',
      en: "Vertical 9:16, suspense. Alone in a locked old apartment, the heroine sorts through a dead relative's things; a second figure flickers past in the mirror. She spins around — nobody, only the wardrobe door creaking open a crack. Handheld camera, cold green grade, deep shadows; the only sound is a ticking clock.",
    },
  },
  {
    id: 'tpl_republic_rain',
    category: 'suspense',
    styleId: 'st_bw_film',
    title: { zh: '民国雨巷回眸', en: 'Glance back in a Republic-era lane' },
    prompt: {
      zh: '竖屏 9:16，民国悬疑。烟雨江南小巷，穿旗袍撑油纸伞的女子走过青石板路，在巷口停下回眸，伞下的眼神意味深长。镜头从背后跟随到她回头的近景。灰青色调，雨丝清晰；不要文字水印。',
      en: 'Vertical 9:16, Republic-era mystery. A misty Jiangnan lane: a woman in a qipao with an oil-paper umbrella walks the flagstones, stops at the corner and glances back, a meaningful look from under the umbrella. The camera follows from behind into a close-up of her turn. Grey-green palette, visible rain; no text or watermark.',
    },
  },
  {
    id: 'tpl_system_awakening',
    category: 'fantasy',
    styleId: 'st_american_comic',
    title: { zh: '废柴觉醒系统', en: 'The underdog awakens a system' },
    prompt: {
      zh: '竖屏 9:16，玄幻爽剧。被众人嘲笑的少年跪在宗门广场，掌心突然亮起金色纹路，半透明的系统面板在他眼前展开。周围弟子的嘲笑僵在脸上。镜头从俯拍拉到仰拍，光从少年身上向外扩散。3D 玄幻质感；系统面板文字简短。',
      en: "Vertical 9:16, fantasy power-up drama. A mocked boy kneels in the sect courtyard when golden lines light up his palm and a translucent system panel opens before his eyes. The other disciples' laughter freezes. The camera moves from a high angle to a low angle as light spreads out from him. 3D fantasy look; keep panel text short.",
    },
  },
];

/**
 * 卡面配图:同一风格下的模板依次取该风格的第 1、2、3… 张示例图,避免一排卡
 * 片同一张脸(2026-10-23 线上实测:都市题材四张卡撞图)。
 */
export function directorTemplateStyleImage(
  template: DirectorPromptTemplate,
  styles: readonly { id: string; images: string[] }[]
): string | null {
  const images = styles.find((style) => style.id === template.styleId)?.images;
  if (!images?.length) return null;
  const nth = DIRECTOR_PROMPT_TEMPLATES.filter(
    (tpl) => tpl.styleId === template.styleId
  ).findIndex((tpl) => tpl.id === template.id);
  return images[Math.max(0, nth) % images.length];
}
