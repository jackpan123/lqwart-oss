/**
 * fal 音频端点方言表(2026-08-17 逐个拉 fal OpenAPI 实证)。
 *
 * 与视频那批方言(fal/videos.ts)同一形状、同一纪律,拆成独立文件只因为它们
 * 属于不同的域:那边的主输入是一段视频,这边是一句台词或一段人声。两边都由
 * `falVideos` 这一个异步适配器执行 —— ASYNC_ADAPTERS 按 provider slug 索引,
 * 一个 `fal` 只能挂一个适配器,所以 audio **不能**注册成第二家 provider。
 *
 * ## 为什么必须逐端点写方言
 *
 * 五个端点的入参没有任何公共形状:
 *
 *   tts/multilingual-v2  台词键叫 `text`,音色叫 `voice`,四个调音键平铺在顶层
 *   lyria2               只有 `prompt` + `negative_prompt`,**没有时长键**(固定 30s)
 *   sound-effects        台词键也叫 `text`,但多一个 `duration_seconds`(0.5–22)
 *   minimax/voice-clone  主输入是 `audio_url`,`text` 在这里是**预览台词**
 *   voice-changer        主输入也是 `audio_url`,但配的是 `voice` 而不是 text
 *
 * fal 对未知字段是 422 终态失败,而那一单用户已经付过钱了(0032 头注里那条
 * 教训的音频版)。所以「哪个端点吃什么键」这个判断只活在这张表里,表单层一律
 * 用中性语义名(`stability` / `promptInfluence` / `removeBackgroundNoise` …)。
 *
 * ## seed 必须由方言自己管
 *
 * 五个端点里只有 lyria2 与 voice-changer 有 `seed`;tts / sound-effects /
 * voice-clone **没有这个字段**。videos.ts 的方言分支原本无条件补一次
 * `seed` —— 那对视频那批是安全的(都有),搬到音频就是三个端点的 422。
 * 所以这批条目一律 `ownsSeed: true`,由 build 自己决定落不落。
 */
import type { AsyncDispatchRequest } from '@/platform/kernel/provider';

export type FalPayload = Record<string, unknown>;

export type FalDialect = {
  match: RegExp;
  build: (req: AsyncDispatchRequest, toolParams: FalPayload) => FalPayload;
  /**
   * true = 这条方言自己负责 `seed`,调用方不要再补。
   * 缺省(视频那批)保持原行为:调用方统一补一次。
   */
  ownsSeed?: boolean;
};

/** 只在值确实存在时落键 —— 未知/空字段一律不下发(与 videos.ts 同款)。 */
const put = (
  payload: FalPayload,
  key: string,
  value: unknown,
  allow: (v: unknown) => boolean = (v) => v !== undefined && v !== null
): void => {
  if (allow(value)) payload[key] = value;
};

const str = (v: unknown): v is string => typeof v === 'string' && v.length > 0;
const num = (v: unknown): v is number =>
  typeof v === 'number' && Number.isFinite(v);
const bool = (v: unknown): v is boolean => typeof v === 'boolean';

/** 端点值域钳位。UI 已经限死滑杆,但直接打 API 的请求也要兜住(越界=422)。 */
const clamp = (value: number, min: number, max: number): number =>
  Math.min(max, Math.max(min, value));

/** 落一个带值域的数值键:类型不对就当没给,别把 NaN 送出去。 */
const putRange = (
  payload: FalPayload,
  key: string,
  value: unknown,
  min: number,
  max: number
): void => {
  if (num(value)) payload[key] = clamp(value, min, max);
};

export const AUDIO_DIALECTS: FalDialect[] = [
  {
    /*
     * Create voice-over 的 **Eleven v3 档**(0042)—— required: text(≤5000)。
     *
     * ⚠️ 必须排在下面那条通用 `tts\/` 之前:方言表按**首条命中**取用,而 v3
     * 的入参是 v2 的**子集**——只有 voice / stability / language_code,
     * **没有 speed / similarity_boost / style**。让它落进通用条就是三个未知
     * 字段的 422 终态失败,而那一单用户已经付过钱了。
     *
     * 行为。voice 值与 v2 同一体系(ElevenLabs 音色名或 voice_id)。
     */
    match: /^fal-ai\/elevenlabs\/tts\/eleven-v3$/,
    ownsSeed: true,
    build: (req, tp) => {
      const out: FalPayload = { text: req.prompt };
      put(out, 'voice', tp.voice, str);
      put(out, 'language_code', tp.languageCode, str);
      return out;
    },
  },
  {
    /*
     * Create voice-over —— required: text。
     *
     * 四个调音键与工作台的四根滑杆逐一对位(voice-over-workbench.tsx 的
     * VOICE_CONTROLS):speed / stability / similarity_boost / style。滑杆的
     * 默认值本来就是抄的 ElevenLabs 原生 voice_settings 默认,所以这一层
     * 不需要任何换算 —— 面上读到多少,端点收到多少。
     *
     * `speed` 的值域是 0.7–1.2(**不是** 0–1),越界 422。
     */
    match: /^fal-ai\/elevenlabs\/tts\//,
    ownsSeed: true,
    build: (req, tp) => {
      const out: FalPayload = { text: req.prompt };
      put(out, 'voice', tp.voice, str);
      putRange(out, 'speed', tp.speed, 0.7, 1.2);
      putRange(out, 'stability', tp.stability, 0, 1);
      putRange(out, 'similarity_boost', tp.similarity, 0, 1);
      putRange(out, 'style', tp.style, 0, 1);
      put(out, 'language_code', tp.languageCode, str);
      return out;
    },
  },
  {
    /*
     * Create Music —— required: prompt。
     *
     * ⚠️ 这个端点**没有时长键**:固定 30 秒 / 48kHz WAV(OpenAPI 的 about
     * 原文)。面上不要摆时长控件,摆了也送不出去 —— 送 `duration` 是未知
     * 字段 422。
     */
    match: /^fal-ai\/lyria2$/,
    ownsSeed: true,
    build: (req, tp) => {
      const out: FalPayload = { prompt: req.prompt };
      put(out, 'negative_prompt', tp.negativePrompt, str);
      put(out, 'seed', req.seed, num);
      return out;
    },
  },
  {
    /*
     * Create Music(Lyria 3)—— required: prompt。迁移 0035 起这一面走这条。
     *
     * ⚠️ **另起一条,而不是把上面那条的正则放宽成 `lyria[23]`**:
     * 两代的入参**不是超集关系**。`Lyria3Input` 精确只有 prompt / image_url /
     * negative_prompt,**没有 `seed`** —— 而 lyria2 那条会 `put(out,'seed',…)`。
     * 共用一条正则就会把 seed 送给 lyria3,那是未知字段 422 终态失败,而那一单
     * 用户已经付过钱了(本文件头注那条纪律的第三次应验)。
     *
     * `negative_prompt` 在 lyria3 上标了 `deprecated: true`,描述原文
     * 「Negative prompting is not supported by Lyria 3.」—— 送过去**不会 422,
     * 只是被忽略**。这里不落它,是为了不留一个骗人的键(面上也没有这个控件)。
     *
     * `image_url` 是 lyria3 独有(按图的情绪与主题作曲),正对着面上那条
     * 「Add visual references」参考条 —— 那条今天还没接上传,所以 req.imageUrl
     * 恒为空,这里先把落点留好,接线时不用再动方言表。
     *
     * 产物容器也变了:lyria2 是 48kHz WAV(约 6MB / 30s),lyria3 是 44.1kHz
     * 192kbps MP3。`shared/lib/audio-duration.ts` 的 MP3 分支早已实现,时长解析
     * 不用改 —— 但那个文件头注里「WAV(lyria2 的 48kHz 产物)」会变成过期描述。
     */
    match: /^fal-ai\/lyria3$/,
    ownsSeed: true,
    build: (req) => {
      const out: FalPayload = { prompt: req.prompt };
      put(out, 'image_url', req.imageUrl, str);
      return out;
    },
  },
  {
    /*
     * Create Music 的 **Full Song 档** —— required: prompt + duration。
     *
     * ## 为什么这一档非得换一条模型
     *
     * lyria3 / lyria3-pro 的入参里连一个时长键都没有,固定 30 秒(端点 about
     * —— 切到 Full Song 拿到的还是 30 秒,而面上明写着「~3 min」。
     *
     * ## 为什么是 cassetteai 而不是 elevenlabs/music
     *
     * 逐个拉过定价页,3 分钟一首的**成本差两个数量级**:
     *
     *   elevenlabs/music   $0.80/分钟 → 3 分钟 $2.40  (按 1 积分≈$0.025 要收 96 分)
     *   cassetteai         $0.02/分钟 → 3 分钟 $0.06  (收 3–5 分)
     *   ace-step           $0.0002/秒 → 3 分钟 $0.036
     *
     * cassetteai 这个量级上,而不是 elevenlabs 那个。选 elevenlabs 等于每首
     * Full Song 亏掉两块四。
     *
     * ace-step 更便宜且支持歌词,但它的 required 是 `tags` 不是 `prompt`
     * (要把「描述你的歌」拆成 tags + lyrics 两个框才对得上),留作后续选项。
     * cassetteai 的契约是 `prompt` + `duration` 两个键,与面上现有的形态一一对应。
     *
     * ## 两个坑
     *
     *    那句 `~3 min`。
     * 2. 产物键叫 **`audio_file`** 而不是 `audio` —— fal 的音频端点在这一位上
     *    没有统一约定。少认这个键不会报错,而是「供应商成功、我们判无产物而
     *    失败」(用户的钱扣了、曲子好好地生成了,我们这边一张失败卡)。
     *    已在 videos.ts 的 videoResultSchema 补上。
     */
    match: /^cassetteai\/music-generator$/,
    ownsSeed: true,
    build: (req) => {
      const out: FalPayload = { prompt: req.prompt };
      /*
       * 端点 required,必须有值。UI 走 Full Song 档时恒会带上(默认 180),
       * 这里的兜底是给绕过 UI 的直接调用:少了这一位是 422 而钱已经扣了。
       */
      const seconds = num(req.durationSeconds) ? req.durationSeconds : 180;
      out.duration = Math.round(clamp(seconds as number, 10, 180));
      return out;
    },
  },
  {
    /*
     * Create Sound Effects —— required: text。**v1 与 v2 共用这一条**。
     *
     * `duration_seconds` 是 0.5–22 的**浮点**秒且可空(空=让端点自己定长度),
     * 与视频那批的整数秒不是一回事,所以走 req.durationSeconds 但自己钳位。
     *
     * ## loop 只对 v2 下发
     *
     * `fal-ai/elevenlabs/sound-effects`(无后缀)是 **v1**。两者入参几乎一样,
     *
     * 我们此前没有这个键,只能把 Loop 翻译成提示词尾巴(`(seamless loop)`),
     * 那是「作用在 text 上」的近似,不是端点的循环拼接。迁移 0034 把路由改指
     * v2 之后,这里就落**真参数**。
     *
     * 判 v2 而不是无脑下发:v1 没有这个字段,多送未知键是 422 终态失败,而那一
     * 条只会让「改一处漏一处」多一次机会。
     */
    match: /^fal-ai\/elevenlabs\/sound-effects(\/v2)?$/,
    ownsSeed: true,
    build: (req, tp) => {
      const out: FalPayload = { text: req.prompt };
      putRange(out, 'duration_seconds', req.durationSeconds, 0.5, 22);
      putRange(out, 'prompt_influence', tp.promptInfluence, 0, 1);
      put(out, 'output_format', tp.outputFormat, str);
      if (/\/v2$/.test(req.providerModelId)) put(out, 'loop', tp.loop, bool);
      return out;
    },
  },
  {
    /*
     * Create voice-over 的 **MiniMax Speech 2.8 两档**(hd / turbo,0042)
     * 比过),共用一条;正则钉死两个真实 id,不写成前缀防未来兄弟端点
     * (fal 的 minimax 家还有 speech-02 / 2.5 等旧代)静默套错方言。
     *
     *   Speed / Volume / Pitch → voice_setting.{speed(0.5–2), vol(0.01–10),
     *                            pitch(-12..12)};voice_setting.voice_id =
     *                            预置音色 id **或 My Voice 的 custom_voice_id**
     *                            (这一位就是音色库递延链的消费端)。
     *   Tone / Intensity / Timbre → voice_modify.{pitch, intensity, timbre}
     *                            Tone,与 setting.pitch 是两个不同的键)。
     *
     * voice_modify 只在至少一个值非零时才落 —— 端点收 null,但少送一个
     * 空对象总比多送一个空对象稳。
     */
    match: /^fal-ai\/minimax\/speech-2\.8-(hd|turbo)$/,
    ownsSeed: true,
    build: (req, tp) => {
      const out: FalPayload = { prompt: req.prompt };
      const setting: FalPayload = {};
      put(setting, 'voice_id', tp.voice, str);
      putRange(setting, 'speed', tp.speed, 0.5, 2);
      putRange(setting, 'vol', tp.volume, 0.01, 10);
      putRange(setting, 'pitch', tp.pitch, -12, 12);
      put(setting, 'emotion', tp.emotion, str);
      if (Object.keys(setting).length > 0) out.voice_setting = setting;
      const modify: FalPayload = {};
      if (num(tp.tone) && tp.tone !== 0)
        modify.pitch = Math.round(clamp(tp.tone, -100, 100));
      if (num(tp.intensity) && tp.intensity !== 0)
        modify.intensity = Math.round(clamp(tp.intensity, -100, 100));
      if (num(tp.timbre) && tp.timbre !== 0)
        modify.timbre = Math.round(clamp(tp.timbre, -100, 100));
      if (Object.keys(modify).length > 0) out.voice_modify = modify;
      return out;
    },
  },
  {
    /*
     * Design a voice(Create Voice 弹窗,0042)—— required: prompt +
     * preview_text。
     *
     * prompt 在这一面是**音色描述**(maxLength 2000),preview_text 是试听
     * 台词(maxLength 500,**required**)—— 表单层把描述放 req.prompt、台词放
     * 端点 required,少了它是 422 而钱已经扣了。
     *
     * 产物:`audio`(预览 mp3,走常规资产链)+ `custom_voice_id`(真正的
     * 产物,由 videos.ts 带进 responseMeta、executor 落进 user_voice)。
     */
    match: /^fal-ai\/minimax\/voice-design$/,
    ownsSeed: true,
    build: (req, tp) => {
      const out: FalPayload = { prompt: req.prompt };
      out.preview_text = str(tp.previewText)
        ? (tp.previewText as string).slice(0, 500)
        : "Hello! This is a short preview of the voice you just designed.";
      return out;
    },
  },
  {
    /*
     * Voice Clone —— required: audio_url。
     *
     * 这一面的产物是**音色**(`custom_voice_id`),音频只是可选预览:`text`
     * 给了才回一段试听。所以表单层把用户那句试听词放在 prompt 上,没写就
     * 不下发 —— 不给 text 时端点只建音色,回的 audio 是 null,而 lane 会
     * 因为「没有产物」判失败。故表单层对这一面强制要一句试听词(见
     * audio-forms.ts),这里只做形状。
     */
    match: /^fal-ai\/minimax\/voice-clone$/,
    ownsSeed: true,
    build: (req, tp) => {
      const out: FalPayload = { audio_url: req.audioUrl };
      put(out, 'text', req.prompt, str);
      put(out, 'model', tp.model, str);
      put(out, 'noise_reduction', tp.noiseReduction, bool);
      put(out, 'need_volume_normalization', tp.volumeNormalization, bool);
      putRange(out, 'accuracy', tp.accuracy, 0, 1);
      return out;
    },
  },
  {
    /*
     * Voice Changer —— required: audio_url。
     *
     * 注意它**不吃** text:换的是音色不是内容,台词由源音频自带。面上那颗
     */
    match: /^fal-ai\/elevenlabs\/voice-changer$/,
    ownsSeed: true,
    build: (req, tp) => {
      const out: FalPayload = { audio_url: req.audioUrl };
      put(out, 'voice', tp.voice, str);
      put(out, 'remove_background_noise', tp.removeBackgroundNoise, bool);
      put(out, 'output_format', tp.outputFormat, str);
      put(out, 'seed', req.seed, num);
      return out;
    },
  },
  {
    /*
     * Transcribe Audio(Whisper 1,0109)—— required: audio_url。
     *
     * 端点包络(2026-10-12 拉 fal OpenAPI 实证):audio_url 收 mp3/mp4/mpeg/
     * mpga/m4a/wav/webm —— **视频源直送**,不用先抽音轨;所以这里
     * `audio_url: req.audioUrl ?? req.videoUrl`(Auto captions 的视频源走
     * videoUrl 进来)。
     *
     * 三个固定键:
     *   chunk_level = 'word'(Auto captions 要词级时间戳才能按 clip 窗口裁;
     *     'segment' 的段落粒度对不上剪过的 clip);
     *   batch_size = 64(端点默认即 64,显式写出是为了吞吐 ≥5× 实时的成本
     *     推算成立 —— 见迁移 0109 的定价注)。
     *
     * 两个可选键:
     *   language —— 端点枚举是 ISO-639-1('zh'/'ms'/'tl'…),缺省/null =
     *     翻成 'no'(Norwegian)再下发,直接送 'nb' 是 422 而钱已扣。
     *     弹层的 'auto' 不下发(与缺省同义,少一个键少一次方言漂移)。
     *   prompt —— 识别提示(角色名/术语拼写),表单层走 toolParams.promptHint,
     *     端点缺省空串,没给不落键。
     */
    match: /^fal-ai\/whisper$/,
    ownsSeed: true,
    build: (req, tp) => {
      const out: FalPayload = {
        audio_url: req.audioUrl ?? req.videoUrl,
        task: 'transcribe',
        chunk_level: 'word',
        batch_size: 64,
      };
      if (str(tp.language) && tp.language !== 'auto') {
        out.language = tp.language === 'nb' ? 'no' : tp.language;
      }
      put(out, 'prompt', tp.promptHint, str);
      return out;
    },
  },
];
