/**
 * 执行阶段终局失败码(内核 job_attempt.error_code)→ 用户可读文案。
 *
 * 原生在 edit-image-workbench.tsx,create-image 等 8 个通用工具面此前没接
 * (失败时把 `PROVIDER_REFUSED` 这类原始码直接甩给用户)——抽出共用。
 *
 * ## 为什么是英文
 *
 * 整站 UI 是英文("Generation failed" / "Credits refunded" / "Recreate" 都在
 * 同一张卡上),这里原来是中文 —— 一张卡上两种语言。2026-08-18 在生产站实测
 * Audio 面时看到的就是英文标题下面跟一句「生成失败了,请稍后再试」。
 *
 * ## 为什么文案不能再假设「输入是图」
 *
 * 这批文案是 image 域写的,`PROVIDER_INVALID` 原文是「换张更清晰的图或改写
 * 指令再试」。可它现在同时服务 video 与 audio:一个 Create voice-over 失败了
 * 却被告知「换张更清晰的图」,用户面前根本没有图。所以措辞一律退到**媒介中
 * 立**,把「哪一种输入」交给各面自己的上下文。
 *
 * PROVIDER_REFUSED 仍单独成句:实测供应商的内容检查器会**误伤**正常指令
 * (2026-08-09,"add a small red wooden cabin among the trees" 被判违规),
 * 若只显示「生成失败」,用户会反复重试同一句而不知道该换说法。
 */
export const EXECUTION_ERROR_COPY: Record<string, string> = {
  PROVIDER_REFUSED:
    "The model's safety filter blocked this request — rewording it usually gets through.",
  // 实测触发条件:输入太小/过于空白,模型无从下手(2026-08-09,32×32 近空白
  // PNG → fal 回「Could not generate images with the given prompts and
  // images」)。真实用户传张糊图就会撞上,必须说清是输入的问题而非系统故障。
  PROVIDER_INVALID:
    "The model couldn't work with this input — try adjusting it and running again.",
  /*
   * PROVIDER_FAILED = 请求递到了供应商、对面自己跑挂了。与 INVALID 分开成句:
   * INVALID 是「你的输入有问题」(改了就能过),FAILED 是「不是你的问题」——
   * 把后者写成前者会让用户反复修改一个本来就没错的输入。
   * 2026-08-18 生产实测 Create Sound Effects 拿到的就是这一档。
   */
  PROVIDER_FAILED:
    'The model failed while running this job — this one is on the provider, try again in a moment.',
  PROVIDER_KEY_MISSING: 'This model is not enabled yet — try another one.',
  PROVIDER_NOT_IMPLEMENTED:
    'This model is unavailable right now — try another one.',
  INVALID_INPUT:
    "The model couldn't read this input — adjust it and try again.",
};

export const GENERIC_EXECUTION_FAILURE =
  'Generation failed — please try again shortly.';

/** 供应商以真人肖像为由拒单:与 errorCode 无关,说真话而不是叫用户改说法。 */
export const LIKENESS_REFUSAL_COPY =
  'This model rejects images that look like real people. Try a more illustrated image or another model.';

const LIKENESS_PATTERN = /likeness|real (people|person)/i;

export function executionErrorCopy(
  errorCode: string | null | undefined,
  providerMessage?: string | null
) {
  if (providerMessage && LIKENESS_PATTERN.test(providerMessage)) {
    return LIKENESS_REFUSAL_COPY;
  }
  return EXECUTION_ERROR_COPY[errorCode ?? ''] ?? GENERIC_EXECUTION_FAILURE;
}
