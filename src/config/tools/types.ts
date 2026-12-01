/**
 * 生成表单注册表的类型:
 *
 *   registry 装配期正则强制,撞键/非法当场 throw——构建/测试即红）;
 *   一档「schema + resolve + estimateCredits」,能共用的靠工厂函数收敛;
 *   前端价签与提交面同源。**真实扣费仍以 kernel model_price 为权威**,
 *   这里只是展示预估——两边不一致会在生产价签上直接暴露。
 */
import type { z } from 'zod';

/** resolve 的产物:内核提交路由键（对齐 contracts/jobs.ts JobSubmitRequest）。 */
export type CreationRoute = {
  /** 点形运行能力（image.t2i / image.i2i…）,由 resolve 按 input 定 */
  capability: string;
  /** registry pin（canonical_model.id） */
  canonicalModelId: string;
  /** 归一化 input,原样透传内核（永不含媒体字节） */
  input: unknown;
};

/**
 * resolve / estimateCredits 的请求侧上下文(与表单值分开:这些不是用户填的,
 * 也绝不能由客户端随体带进来)。
 */
export type CreationResolveContext = {
  /**
   * 记账主体当前可用积分。只有 create-image:auto 消费 —— 所选模型买不起时
   * 回落到买得起的模型(2026-09-15:见面礼 40 分 vs Auto 默认 89 分,新用户
   */
  availableCredits?: number;
};

/**
 * 一张可提交表单 = 一个 (tool, model) 绑定。
 */
export type CreationFormDef = {
  /** `{tool}:{model}` —— 提交端点路径段,全局唯一 */
  formId: string;
  /** 工具 slug（= /suite 路由段 = 溯源 tool 值,单一规范名,不搞双名） */
  tool: string;
  /** 模型段（= canonicalModelId,省别名表——拆解 §8 勘误后的定策） */
  model: string;
  /** Optional reference input advertised to agents from the same form that validates it. */
  referenceImages?: { field: string; max: number; aliases?: readonly string[] };
  /** Actual provider-consumed source slots, derived by each form builder. */
  mediaInputs?: Partial<
    Record<
      'image' | 'video' | 'audio',
      { field: string; array?: boolean; max?: number }
    >
  >;
  /**
   * 提交体 input 的校验 schema。**loose**:未知键保留而非剥除——registry
   * 滞后于前端加字段时,宁可透传让 executor 白名单闸,不静默丢字段。
   */
  inputSchema: z.ZodType;
  resolve: (
    input: Record<string, unknown>,
    ctx?: CreationResolveContext
  ) => CreationRoute;
  /** 前端价签预估（积分）;权威扣费在 kernel resolveModel */
  estimateCredits: (
    input: Record<string, unknown>,
    ctx?: CreationResolveContext
  ) => number;
  /**
   * job deadline 覆盖(毫秒),缺省走内核的 10 分钟。分钟级长任务的面
   * (world 的 create-3d-world)用它放宽 —— 不然一单还在跑就被 reconciler
   * 判 EXPIRED,钱已扣、产物随后到而无人收。
   */
  deadlineMs?: number;
};
