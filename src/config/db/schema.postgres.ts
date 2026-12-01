import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
  doublePrecision,
  foreignKey,
  index,
  integer,
  jsonb,
  pgSchema,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';

import { envConfigs } from '@/config';

const schemaName = (envConfigs.db_schema || 'public').trim();
// Drizzle forbids pgSchema('public'); for public schema use pgTable().
// For non-public schema (e.g. 'web'), use pgSchema(name).table() to generate "schema"."table".
const customSchema =
  schemaName && schemaName !== 'public' ? pgSchema(schemaName) : null;
const table: typeof pgTable = customSchema
  ? (customSchema.table.bind(customSchema) as unknown as typeof pgTable)
  : pgTable;

export const user = table(
  'user',
  {
    id: text('id').primaryKey(),
    name: text('name').notNull(),
    email: text('email').notNull().unique(),
    emailVerified: boolean('email_verified').default(false).notNull(),
    image: text('image'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at')
      .defaultNow()
      .$onUpdate(() => /* @__PURE__ */ new Date())
      .notNull(),
    // Track first-touch acquisition channel (e.g. google, twitter, newsletter)
    utmSource: text('utm_source').notNull().default(''),
    ip: text('ip').notNull().default(''),
    locale: text('locale').notNull().default(''),
  },
  (table) => [
    // Search users by name in admin dashboard
    index('idx_user_name').on(table.name),
    // Order users by registration time for latest users list
    index('idx_user_created_at').on(table.createdAt),
  ]
);

export const session = table(
  'session',
  {
    id: text('id').primaryKey(),
    expiresAt: timestamp('expires_at').notNull(),
    token: text('token').notNull().unique(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at')
      .$onUpdate(() => /* @__PURE__ */ new Date())
      .notNull(),
    ipAddress: text('ip_address'),
    userAgent: text('user_agent'),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    // better-auth organization 插件写入的「当前工作区」;NULL = Personal。
    // 2026-09-14 团队工作区第一期(docs/superpowers/specs/2026-09-14-team-workspaces-design.md)。
    activeOrganizationId: text('active_organization_id'),
  },
  (table) => [
    // Composite: Query user sessions and filter by expiration
    // Can also be used for: WHERE userId = ? (left-prefix)
    index('idx_session_user_expires').on(table.userId, table.expiresAt),
  ]
);

export const account = table(
  'account',
  {
    id: text('id').primaryKey(),
    accountId: text('account_id').notNull(),
    providerId: text('provider_id').notNull(),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    accessToken: text('access_token'),
    refreshToken: text('refresh_token'),
    idToken: text('id_token'),
    accessTokenExpiresAt: timestamp('access_token_expires_at'),
    refreshTokenExpiresAt: timestamp('refresh_token_expires_at'),
    scope: text('scope'),
    password: text('password'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at')
      .$onUpdate(() => /* @__PURE__ */ new Date())
      .notNull(),
  },
  (table) => [
    // Query all linked accounts for a user
    index('idx_account_user_id').on(table.userId),
    // Composite: OAuth login (most critical)
    // Can also be used for: WHERE providerId = ? (left-prefix)
    index('idx_account_provider_account').on(table.providerId, table.accountId),
  ]
);

/*
 * 团队工作区(2026-09-14,第一期):better-auth organization 插件的三张表。
 * 表名与字段名与插件的 modelName / 字段一一对应(单数,同 user/session/account),
 * drizzle 适配器靠这些名字找表。角色 owner / admin / member 由插件裁定。
 * 共享积分池与资产库归属(owner_type='organization')是第二期,这里不碰。
 */
export const organization = table(
  'organization',
  {
    id: text('id').primaryKey(),
    name: text('name').notNull(),
    slug: text('slug').notNull().unique(),
    logo: text('logo'),
    metadata: text('metadata'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at'),
  },
  (table) => [index('idx_organization_name').on(table.name)]
);

export const member = table(
  'member',
  {
    id: text('id').primaryKey(),
    organizationId: text('organization_id')
      .notNull()
      .references(() => organization.id, { onDelete: 'cascade' }),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    role: text('role').notNull().default('member'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    index('idx_member_organization').on(table.organizationId),
    index('idx_member_user').on(table.userId),
  ]
);

export const invitation = table(
  'invitation',
  {
    id: text('id').primaryKey(),
    organizationId: text('organization_id')
      .notNull()
      .references(() => organization.id, { onDelete: 'cascade' }),
    email: text('email').notNull(),
    role: text('role').notNull(),
    status: text('status').notNull().default('pending'),
    expiresAt: timestamp('expires_at'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    inviterId: text('inviter_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
  },
  (table) => [
    index('idx_invitation_organization').on(table.organizationId),
    index('idx_invitation_email').on(table.email),
  ]
);

export const verification = table(
  'verification',
  {
    id: text('id').primaryKey(),
    identifier: text('identifier').notNull(),
    value: text('value').notNull(),
    expiresAt: timestamp('expires_at').notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at')
      .defaultNow()
      .$onUpdate(() => /* @__PURE__ */ new Date())
      .notNull(),
  },
  (table) => [
    // Find verification code by identifier (e.g., find code by email)
    index('idx_verification_identifier').on(table.identifier),
  ]
);

export const config = table('config', {
  name: text('name').unique().notNull(),
  value: text('value'),
});

export const credit = table(
  'credit',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }), // 经手人(划拨人 / 购买人);记账主体看 owner_*
    // 记账主体(2026-09-14 团队工作区第二期,迁移 0096):Personal = ('user', user_id),
    // 工作区 = ('organization', organization.id)。漏传时 DB 触发器落到 user_id。
    ownerType: text('owner_type').notNull().default('user'),
    ownerId: text('owner_id').notNull(),
    userEmail: text('user_email'), // user email
    orderNo: text('order_no'), // payment order no
    subscriptionNo: text('subscription_no'), // subscription no
    transactionNo: text('transaction_no').unique().notNull(), // transaction no
    transactionType: text('transaction_type').notNull(), // transaction type, grant / consume
    transactionScene: text('transaction_scene'), // transaction scene, payment / subscription / gift / award
    credits: integer('credits').notNull(), // credits amount, n or -n
    remainingCredits: integer('remaining_credits').notNull().default(0), // remaining credits amount
    description: text('description'), // transaction description
    expiresAt: timestamp('expires_at'), // transaction expires at
    status: text('status').notNull(), // transaction status
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at')
      .$onUpdate(() => /* @__PURE__ */ new Date())
      .notNull(),
    deletedAt: timestamp('deleted_at'),
    consumedDetail: text('consumed_detail'), // consumed detail
    metadata: text('metadata'), // transaction metadata
  },
  (table) => [
    // Critical composite index for credit consumption (FIFO queue)
    // Query: WHERE ownerType = ? AND ownerId = ? AND transactionType = 'grant'
    //        AND status = 'active' AND remainingCredits > 0 ORDER BY expiresAt
    index('idx_credit_consume_fifo').on(
      table.ownerType,
      table.ownerId,
      table.status,
      table.transactionType,
      table.remainingCredits,
      table.expiresAt
    ),
    // Query credits by order number
    index('idx_credit_order_no').on(table.orderNo),
    // Query credits by subscription number
    index('idx_credit_subscription_no').on(table.subscriptionNo),
    check(
      'ck_credit_owner_type',
      sql`${table.ownerType} IN ('user', 'organization')`
    ),
  ]
);

// In-product feedback (topbar Help → Feedback modal). Read surface is the
// admin console only
export const feedback = table(
  'feedback',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    // very-angry / disappointed / neutral / relieved / star-struck; optional —
    // the modal submits with text alone
    rating: text('rating'),
    content: text('content').notNull(),
    // pathname the modal was opened from, for triage
    page: text('page'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [index('idx_feedback_user').on(table.userId, table.createdAt)]
);

// RBAC Tables
export const role = table(
  'role',
  {
    id: text('id').primaryKey(),
    name: text('name').notNull().unique(), // admin, editor, viewer
    title: text('title').notNull(),
    description: text('description'),
    status: text('status').notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at')
      .$onUpdate(() => /* @__PURE__ */ new Date())
      .notNull(),
    sort: integer('sort').default(0).notNull(),
  },
  (table) => [
    // Query active roles
    index('idx_role_status').on(table.status),
  ]
);

export const permission = table(
  'permission',
  {
    id: text('id').primaryKey(),
    code: text('code').notNull().unique(), // admin.users.read, admin.posts.write
    resource: text('resource').notNull(), // users, posts, categories
    action: text('action').notNull(), // read, write, delete
    title: text('title').notNull(),
    description: text('description'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at')
      .$onUpdate(() => /* @__PURE__ */ new Date())
      .notNull(),
  },
  (table) => [
    // Composite: Query permissions by resource and action
    // Can also be used for: WHERE resource = ? (left-prefix)
    index('idx_permission_resource_action').on(table.resource, table.action),
  ]
);

export const rolePermission = table(
  'role_permission',
  {
    id: text('id').primaryKey(),
    roleId: text('role_id')
      .notNull()
      .references(() => role.id, { onDelete: 'cascade' }),
    permissionId: text('permission_id')
      .notNull()
      .references(() => permission.id, { onDelete: 'cascade' }),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at')
      .$onUpdate(() => /* @__PURE__ */ new Date())
      .notNull(),
    deletedAt: timestamp('deleted_at'),
  },
  (table) => [
    // Composite: Query permissions for a role
    // Can also be used for: WHERE roleId = ? (left-prefix)
    index('idx_role_permission_role_permission').on(
      table.roleId,
      table.permissionId
    ),
  ]
);

export const userRole = table(
  'user_role',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    roleId: text('role_id')
      .notNull()
      .references(() => role.id, { onDelete: 'cascade' }),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at')
      .$onUpdate(() => /* @__PURE__ */ new Date())
      .notNull(),
    expiresAt: timestamp('expires_at'),
  },
  (table) => [
    // Composite: Query user's active roles (most critical for auth)
    // Can also be used for: WHERE userId = ? (left-prefix)
    index('idx_user_role_user_expires').on(table.userId, table.expiresAt),
  ]
);

// ---------------------------------------------------------------------------
// Generation kernel (ADR 0002 §2.2 semantics, ADR 0003 §2.2 substrate) —
// Postgres port of the frozen sqlite definitions (schema.sqlite.ts:643-1104).
// Export names and property names are IDENTICAL to the sqlite schema so the
// kernel modules reference either schema without source changes. Type
// mapping keeps the drizzle-inferred JS types unchanged:
//   integer({ mode: 'timestamp_ms' }) -> timestamp({ withTimezone: true })  (Date)
//   integer({ mode: 'boolean' })      -> boolean                            (boolean)
//   real                              -> doublePrecision                    (number)
//   raw epoch-ms integer              -> bigint({ mode: 'number' })         (number; int4 overflows epoch ms)
// JSON-string text columns stay text — the kernel stores strings, not jsonb.
// ---------------------------------------------------------------------------

// §9.2 state machine. CHECK-constrained so an illegal state can never persist.
export const JOB_STATES = [
  'ACCEPTED',
  'QUEUED',
  'DISPATCHING',
  'RUNNING',
  'RECONCILING',
  'QUARANTINED',
  'SUSPENDED',
  'SUCCEEDED',
  'FAILED',
  'CANCELED',
  'EXPIRED',
] as const;

export const ATTEMPT_STATES = [
  'DISPATCHING',
  'RUNNING',
  'SUCCEEDED',
  'FAILED',
  'EXPIRED',
  'UNKNOWN',
] as const;

// ADR 0005 §3.2: push-dispatch lifecycle of the attempt's Cloud Task.
// Orthogonal to ATTEMPT_STATES (provider execution): dispatch_state tracks
// whether the task that will run this attempt has reached Cloud Tasks.
export const ATTEMPT_DISPATCH_STATES = [
  'PENDING',
  'ENQUEUED',
  'DISPATCHING',
  'DISPATCHED',
  'FAILED',
] as const;

export const job = table(
  'job',
  {
    id: text('id').primaryKey(),
    // Polymorphic owner (§7.2): fixed to 'user' until Wave 5 — cheap now,
    // avoids a table rewrite when organizations arrive.
    ownerType: text('owner_type').notNull().default('user'),
    ownerId: text('owner_id').notNull(),
    createdByUserId: text('created_by_user_id')
      .notNull()
      .references(() => user.id),
    idempotencyKey: text('idempotency_key').notNull(), // client-supplied (§9.1)
    requestHash: text('request_hash').notNull(), // same key + different hash => 409
    capability: text('capability').notNull(), // e.g. image.t2i, video.i2v
    mediaType: text('media_type').notNull(), // image / video / audio
    canonicalModelId: text('canonical_model_id').notNull(), // registry pin
    providerRoute: text('provider_route'), // pinned route; attempts record actuals
    priceVersion: text('price_version').notNull(), // immutable price snapshot id
    creditsCharged: integer('credits_charged').notNull(), // credits reserved at accept
    reservationId: text('reservation_id'), // credit_reservation.id
    input: text('input').notNull(), // canonical params JSON (never media bytes)
    state: text('state').notNull().default('ACCEPTED'),
    cancelRequested: boolean('cancel_requested').notNull().default(false),
    attemptCount: integer('attempt_count').notNull().default(0),
    currentInstanceId: text('current_instance_id'), // workflow instance job-{id}-a{n}
    deadlineAt: timestamp('deadline_at', { withTimezone: true }).notNull(), // overall budget (§9.5)
    resumeTtlAt: timestamp('resume_ttl_at', { withTimezone: true }), // SUSPENDED expiry
    terminalAt: timestamp('terminal_at', { withTimezone: true }),
    errorCode: text('error_code'),
    errorMessage: text('error_message'),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .$onUpdate(() => /* @__PURE__ */ new Date())
      .notNull(),
  },
  (table) => [
    // §9.1 idempotent acceptance: duplicate submits return the existing job.
    uniqueIndex('uq_job_owner_idempotency').on(
      table.ownerType,
      table.ownerId,
      table.idempotencyKey
    ),
    // Reconciler scan: non-terminal jobs past deadline (state filter first).
    index('idx_job_state_deadline').on(table.state, table.deadlineAt),
    // User-facing job list.
    index('idx_job_owner_created').on(table.ownerId, table.createdAt),
    check(
      'ck_job_owner_type',
      sql`${table.ownerType} IN ('user', 'organization')`
    ),
    check(
      'ck_job_state',
      sql`${table.state} IN ('ACCEPTED', 'QUEUED', 'DISPATCHING', 'RUNNING', 'RECONCILING', 'QUARANTINED', 'SUSPENDED', 'SUCCEEDED', 'FAILED', 'CANCELED', 'EXPIRED')`
    ),
  ]
);

// One step at Wave 1; Director-style stage-at-a-time materialization is
// additive because steps exist in the schema from day one (§9.3).
export const jobStep = table(
  'job_step',
  {
    id: text('id').primaryKey(),
    jobId: text('job_id')
      .notNull()
      .references(() => job.id, { onDelete: 'cascade' }),
    stepNo: integer('step_no').notNull(),
    stage: text('stage').notNull().default('main'),
    state: text('state').notNull().default('ACCEPTED'),
    reservationId: text('reservation_id'), // each step owns its reservation (§9.5)
    input: text('input'),
    output: text('output'), // R2 keys + metadata only — never bytes
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .$onUpdate(() => /* @__PURE__ */ new Date())
      .notNull(),
  },
  (table) => [
    uniqueIndex('uq_job_step_no').on(table.jobId, table.stepNo),
    check(
      'ck_job_step_state',
      sql`${table.state} IN ('ACCEPTED', 'QUEUED', 'DISPATCHING', 'RUNNING', 'RECONCILING', 'QUARANTINED', 'SUSPENDED', 'SUCCEEDED', 'FAILED', 'CANCELED', 'EXPIRED')`
    ),
  ]
);

export const jobAttempt = table(
  'job_attempt',
  {
    id: text('id').primaryKey(),
    jobId: text('job_id')
      .notNull()
      .references(() => job.id, { onDelete: 'cascade' }),
    stepId: text('step_id')
      .notNull()
      .references(() => jobStep.id, { onDelete: 'cascade' }),
    attemptNo: integer('attempt_no').notNull(),
    providerSlug: text('provider_slug').notNull(), // openrouter / fal / ...
    providerRoute: text('provider_route').notNull(), // concrete provider model id
    providerTaskId: text('provider_task_id'), // null until the provider answers
    state: text('state').notNull().default('DISPATCHING'),
    requestSnapshot: text('request_snapshot'), // provider request JSON (small)
    responseSnapshot: text('response_snapshot'), // provider response JSON; >64KB -> R2 pointer
    costUnit: text('cost_unit'), // image / megapixel / second / token
    costQuantity: doublePrecision('cost_quantity'),
    providerCostUsd: doublePrecision('provider_cost_usd'), // authoritative actuals where reported
    errorCode: text('error_code'),
    errorMessage: text('error_message'),
    // ── ADR 0005 §3.2 (owner amendment): job_attempt IS the dispatch ledger;
    // no generic kernel_outbox in the target architecture. DDL default
    // 'DISPATCHED' deliberately marks rows from pre-push writers (old executor
    // path, W1-F D1 imports) as already-dispatched so the compensating scan
    // never picks them up; the W1-E accept transaction sets 'PENDING'
    // explicitly.
    dispatchState: text('dispatch_state').notNull().default('DISPATCHED'),
    dispatchGeneration: integer('dispatch_generation').notNull().default(0),
    // Deterministic Cloud Task name derived from attemptId+dispatchGeneration;
    // dedup authority is Cloud Tasks itself, so no unique index here.
    taskName: text('task_name'),
    dispatchAttempts: integer('dispatch_attempts').notNull().default(0),
    nextDispatchAt: timestamp('next_dispatch_at', { withTimezone: true }),
    lastDispatchError: text('last_dispatch_error'), // observable summary, never secrets
    enqueuedAt: timestamp('enqueued_at', { withTimezone: true }),
    dispatchLeaseToken: text('dispatch_lease_token'),
    dispatchLeaseUntil: timestamp('dispatch_lease_until', {
      withTimezone: true,
    }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .$onUpdate(() => /* @__PURE__ */ new Date())
      .notNull(),
  },
  (table) => [
    // §9.5: a provider task can be recorded at most once per route.
    // Postgres unique indexes treat NULL provider_task_id rows as distinct
    // (NULLS DISTINCT default — same behavior sqlite had): pre-response
    // attempts don't collide.
    uniqueIndex('uq_job_attempt_provider_task').on(
      table.providerRoute,
      table.providerTaskId
    ),
    uniqueIndex('uq_job_attempt_step_no').on(table.stepId, table.attemptNo),
    index('idx_job_attempt_job').on(table.jobId),
    check(
      'ck_job_attempt_state',
      sql`${table.state} IN ('DISPATCHING', 'RUNNING', 'SUCCEEDED', 'FAILED', 'EXPIRED', 'UNKNOWN')`
    ),
    check(
      'ck_job_attempt_dispatch_state',
      sql`${table.dispatchState} IN ('PENDING', 'ENQUEUED', 'DISPATCHING', 'DISPATCHED', 'FAILED')`
    ),
    // docs/ops/supabase-setup.md §4: partial indexes so the compensating scan
    // (Cloud Scheduler → executor reconcile) never full-scans job_attempt.
    index('idx_job_attempt_dispatch_pending')
      .on(table.nextDispatchAt)
      .where(sql`${table.dispatchState} = 'PENDING'`),
    index('idx_job_attempt_dispatch_lease')
      .on(table.dispatchLeaseUntil)
      .where(sql`${table.dispatchState} = 'DISPATCHING'`),
    index('idx_job_attempt_dispatch_enqueued')
      .on(table.enqueuedAt)
      .where(sql`${table.dispatchState} = 'ENQUEUED'`),
  ]
);

// kernel_outbox(ADR 0003 迁移期的通用 outbox)已随 W1-E 退役(迁移 0007
// DROP):ADR 0005 §3.2 目标架构不建通用 outbox —— job_attempt 上面那组
// dispatch_* 列就是派发账本,Cloud Tasks 承担投递/延迟/重试,补偿扫描走
// 三个局部索引。旧 dispatch 事件由受理事务内建的 PENDING attempt 承接;
// resume 语义 = 带 scheduleTime 的 Cloud Task;persist-repair 语义 =
// reconciler 依 media_asset+attempt 持久化状态修复(设计 spec §3.2)。

// Webhook inbox (§2.2): INSERT ... ON CONFLICT DO NOTHING on
// (provider, provider_event_id) — duplicate deliveries become audit rows
// that cannot mutate settled state.
export const webhookInbox = table(
  'webhook_inbox',
  {
    id: text('id').primaryKey(),
    provider: text('provider').notNull(),
    providerEventId: text('provider_event_id').notNull(), // e.g. OpenRouter "<job_id>-<status>"
    jobId: text('job_id'), // null => quarantined unknown-job webhook
    eventType: text('event_type'),
    payload: text('payload'), // raw body; >64KB parks in R2 instead
    payloadR2Key: text('payload_r2_key'),
    signatureOk: boolean('signature_ok').notNull().default(true),
    processedAt: timestamp('processed_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex('uq_webhook_inbox_event').on(
      table.provider,
      table.providerEventId
    ),
    index('idx_webhook_inbox_job').on(table.jobId),
  ]
);

// Per-job forensic audit trail (qval_event heritage). High-volume telemetry
// goes to the metrics plane, NOT here.
export const jobEvent = table(
  'job_event',
  {
    id: text('id').primaryKey(),
    jobId: text('job_id')
      .notNull()
      .references(() => job.id, { onDelete: 'cascade' }),
    kind: text('kind').notNull(), // state_transition / webhook / replay / ...
    detail: text('detail'),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [index('idx_job_event_job').on(table.jobId, table.createdAt)]
);

// Immutable asset rows written only by the persist step / repair consumer.
// Deterministic per-attempt R2 keys make replays overwrite, never duplicate.
//
// 第二写入方(登记在案):`scripts/library-assets/backfill-kernel-meta.ts`
// —— **只做 width / height 的 NULL→值 单向填空**,永不改 state / r2_key / 行数,
// 也不写 updated_at(走 raw SQL 绕开 $onUpdate)。之所以能破例:恰一次对账
// (kernel/validation.ts)数的是 `COUNT(*) WHERE job_id=?`,孤儿扫描
// (executor/reconciler.ts)看的是 state 与行龄 —— 两处推理吃的都是「行数 +
// state」,填一个此前为 NULL 的像素尺寸对它们不可见。
//
// 第三写入方(登记在案,0018 起):`models/media-asset-upload.ts` 的
// `recordUploadedAsset` —— 资产库上传入口,**新增** meta.source='upload' 的行。
// 它能破「改行数的写入方不许加」的原因逐条对上面两处推理:
//   1. 恰一次对账按 job 计数(COUNT(*) WHERE job_id=?),上传行 job_id 恒
//      NULL,永不进任何 job 的账;任何人不得给上传行填 job_id。
//   2. 孤儿扫描扫 state='STORED' + owner_type='user' + 行龄 10min–24h 的行并
//      HEAD 其 r2_key —— 写入顺序**先 PUT R2 成功再 INSERT**,HEAD 必过;
//      顺序倒了对象缺席,10 分钟后进 dlq_record,这条顺序不可交换。
// 边界更新为:新增写入方必须逐条论证不破坏上述两处推理(per-job 行数、
// state 语义、对象先于行存在),并在此登记。
export const mediaAsset = table(
  'media_asset',
  {
    id: text('id').primaryKey(),
    jobId: text('job_id').references(() => job.id),
    attemptId: text('attempt_id'),
    ownerType: text('owner_type').notNull().default('user'),
    ownerId: text('owner_id').notNull(),
    r2Key: text('r2_key').notNull(),
    contentType: text('content_type').notNull(),
    // bigint: sqlite INTEGER is 64-bit; video assets can exceed int4's 2GB.
    bytes: bigint('bytes', { mode: 'number' }),
    width: integer('width'),
    height: integer('height'),
    durationMs: integer('duration_ms'),
    sha256: text('sha256'),
    state: text('state').notNull().default('STORED'),
    lineage: text('lineage'), // JSON parent asset ids (§7.4)
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .$onUpdate(() => /* @__PURE__ */ new Date())
      .notNull(),
  },
  (table) => [
    uniqueIndex('uq_media_asset_r2_key').on(table.r2Key),
    index('idx_media_asset_owner').on(table.ownerId, table.createdAt),
    index('idx_media_asset_job').on(table.jobId),
    check(
      'ck_media_asset_state',
      sql`${table.state} IN ('STORED', 'MODERATED', 'QUARANTINED', 'DELETED')`
    ),
    check(
      'ck_media_asset_owner_type',
      sql`${table.ownerType} IN ('user', 'organization')`
    ),
  ]
);

// ---------------------------------------------------------------------------
// Asset library product surface — everything the right-hand panel renders that
// the kernel has no opinion about.
//
// These live beside media_asset rather than as columns on it, for two reasons
// that are not stylistic:
//   1. `favorite` is per-user state, and the mirrored batch is one shared row
//      set — a favourite can't hang off the asset row no matter what, so a
//      (user, asset) table is required either way.
//   2. media_asset is written only by platform-executor's persist step, and
//      two places reason from that ("exactly once" reconciliation in
//      kernel/validation.ts, the orphan sweep in executor/reconciler.ts).
//      Keeping it untouched keeps those inferences true, and makes rollback a
//      pair of DROP TABLEs.
//      第二写入方(唯一例外):`scripts/library-assets/backfill-kernel-meta.ts`,
//      **只做 width/height 的 NULL→值 单向填空**,永不改 state / r2_key / 行数
//      / updated_at。上面两处推理吃的是行数与 state,故不受影响。
//
// 命名规则(写在这里防后来者「顺手统一」):
//   `media_asset_*` = 主语是资产的侧表,行随资产 ON DELETE CASCADE 一起消失;
//   `asset_*`       = 主语是用户的组织结构(标签/文件夹),资产只是其成员。
// ---------------------------------------------------------------------------

export const mediaAssetMeta = table(
  'media_asset_meta',
  {
    assetId: text('asset_id')
      .primaryKey()
      .references(() => mediaAsset.id, { onDelete: 'cascade' }),
    // 'upload' = 用户上传件(0018 起,写面是 models/media-asset-upload.ts)。
    source: text('source').notNull().default('kernel'),
    batch: text('batch'),
    /** 来源侧资产 id,供再采集时比对,不参与任何运行时逻辑。 */
    sourceRef: text('source_ref'),
    /** 缩略对象 key;为空时前端退回原图。 */
    thumbR2Key: text('thumb_r2_key'),
    /** 仅在 content_type 推不出形态时覆盖(目前只有 '3d')。 */
    kind: text('kind'),
    title: text('title'),
    prompt: text('prompt'),
    modelSlug: text('model_slug'),
    toolSlug: text('tool_slug'),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .$onUpdate(() => /* @__PURE__ */ new Date())
      .notNull(),
    /**
     * 生成时用到的输入素材,JSON 数组文本 ["https://…", …]。详情弹层
     * REFERENCES 区块的唯一数据源。
     *
     * 之所以是一列文本而不是一张表:输入是 job.input 里的**绝对 URL**
     * (即时上传件从没变成 media_asset 行),外键无处可指;它只被按顺序渲染
     * 缩略图,从不反查。NULL = 无从得知(UI 整块隐藏);'[]' = 已知无参考图
     * (同样隐藏,但语义不同,不许在读面上合并成一个分支)。
     * 不占用 media_asset.lineage —— 那是内核侧「父资产 id」槽位,语义不同,
     * 且挂在一张不可变表上。
     *
     * ⚠️ 位置约束:这一列必须留在 schema 声明的**最后**。sqlite 侧是
     * `ALTER TABLE … ADD COLUMN` 物理追加到末尾,而 `gen-table-map.ts:5-8`
     * 用「声明序 == D1 物理列序」当不变量;插到列中间会让 table-map 的位置
     * 回退悄悄错位。以后再加列,同样往后加。
     */
    inputRefs: text('input_refs'),
  },
  (table) => [
    index('idx_media_asset_meta_source').on(table.source, table.batch),
    // Filters 的 Tool / Model 两维直接吃这两条:谓词是 slug 等值,回表要
    // asset_id 去和主查询的可见集合求交,所以第二列放 asset_id 让它成为
    // 覆盖索引。/api/assets/facets 的 GROUP BY 也走前缀。
    index('idx_media_asset_meta_tool').on(table.toolSlug, table.assetId),
    index('idx_media_asset_meta_model').on(table.modelSlug, table.assetId),
    check(
      'ck_media_asset_meta_source',
      sql`${table.source} IN ('kernel', 'library-mirror', 'upload')`
    ),
  ]
);

export const mediaAssetFavorite = table(
  'media_asset_favorite',
  {
    userId: text('user_id').notNull(),
    assetId: text('asset_id')
      .notNull()
      .references(() => mediaAsset.id, { onDelete: 'cascade' }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.userId, table.assetId] }),
    index('idx_media_asset_favorite_user').on(table.userId, table.createdAt),
  ]
);

/**
 * 软隐藏 —— 产品面「Delete」按钮真正落库的东西。
 *
 * 为什么不是 DELETE、也不是 UPDATE media_asset.state='DELETED':
 *   1. kernel/validation.ts 的恰一次对账是 `COUNT(*) WHERE job_id=?`,**不带
 *      state 过滤** —— 标成 DELETED 它照样数得到(等于没删),硬删则直接被判
 *      violation;
 *   2. executor/reconciler.ts 的 24h 孤儿扫描会把硬删留下的残局刷进 dlq_record;
 * 三条里随便哪一条都足以否掉硬删,合起来这张表是唯一解。撤销 = DELETE 本行。
 */
export const mediaAssetHidden = table(
  'media_asset_hidden',
  {
    userId: text('user_id').notNull(),
    assetId: text('asset_id')
      .notNull()
      .references(() => mediaAsset.id, { onDelete: 'cascade' }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  // 列表主查询里这张表只以 `NOT EXISTS (… WHERE user_id=? AND asset_id=?)` 出现,
  (table) => [primaryKey({ columns: [table.userId, table.assetId] })]
);

/**
 * user_voice —— 用户音色库(Audio Suite 的 My Voice)。迁移 0042。
 *
 * voice-clone / design-voice 两面的**真正产物是音色**(MiniMax 的
 * custom_voice_id),预览 mp3 只是试听。此前这个 id 在 fal 结果解析层被
 * 静默剥离(videos.ts 的 videoResultSchema 只认四个产物键),12 分买回
 * 一段试听、音色 7 天后被供应商回收 —— 这张表是那条递延链的落点。
 *
 * 写入方两个(与 media_asset 的单写入方纪律不同,这里天然两段式):
 *   1. platform-executor persist:job 成功且结果带 custom_voice_id 时插行
 *      (voice-clone → 'saved';design-voice → 'preview' 等用户勾选);
 *   2. /api/voices PATCH:preview → saved + 改名(Save to Library)。
 *
 * job_id 唯一 = 重放幂等(persist 会被 poll 与 reconciler 两条路径各跑一次)。
 * provider_voice_id 只能用于同 provider 的 TTS(MiniMax voice_setting.voice_id
 * —— ElevenLabs 与 MiniMax 的音色标识不是一个体系),前端按模型 family 过滤。
 */
export const userVoice = table(
  'user_voice',
  {
    id: text('id').primaryKey(),
    ownerId: text('owner_id').notNull(),
    name: text('name').notNull(),
    provider: text('provider').notNull().default('minimax'),
    providerVoiceId: text('provider_voice_id').notNull(),
    sourceTool: text('source_tool').notNull(),
    status: text('status').notNull().default('saved'),
    jobId: text('job_id').references(() => job.id),
    previewR2Key: text('preview_r2_key'),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .$onUpdate(() => /* @__PURE__ */ new Date())
      .notNull(),
  },
  (table) => [
    uniqueIndex('uq_user_voice_job').on(table.jobId),
    index('idx_user_voice_owner').on(table.ownerId, table.createdAt),
    check('ck_user_voice_status', sql`${table.status} IN ('preview', 'saved')`),
  ]
);

/**
 * Image History 弹层「Uploads」页签的数据源 —— 用户即时上传件的历史。
 *
 * 为什么不是 media_asset 行:那张表只由 platform-executor 的持久化步骤写入,
 * kernel/validation.ts 的恰一次对账与 executor/reconciler.ts 的孤儿扫描都从
 * 「行数 + state」推理 —— BFF 侧新增写入方违反上方登记的纪律。上传件没有 job、
 * 也不进资产库读面,它只是「这个用户上传过什么」,故独立成表(命名规则:
 * 主语是用户的组织结构,归 `asset_*` 族)。
 *
 * (user_id, r2_key) 唯一:同一份字节重复上传只留一行,冲突时把 created_at 顶到
 * 当前时刻 —— 历史里它回到最前,而不是攒重复行。`url` 落库存上传当时算出的
 * 公开地址:上传桶的 upload_path 是后台可改配置,按 key 读时现拼会让旧行在
 * 配置变更后整体指错;资产库「存 key 读时拼」的前提(稳定公开域 + key 含全
 * 路径)在这张表上不成立。r2_key 仍单独存一份,当的是与存储对象对账的身份键。
 */
export const assetUpload = table(
  'asset_upload',
  {
    id: text('id').primaryKey(),
    userId: text('user_id').notNull(),
    r2Key: text('r2_key').notNull(),
    url: text('url').notNull(),
    contentType: text('content_type').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex('uq_asset_upload_user_key').on(table.userId, table.r2Key),
    index('idx_asset_upload_user').on(table.userId, table.createdAt),
  ]
);

/**
 * 标签定义(每用户),id 形如 `lbl_<uuid>`。
 *
 * `name` 原样存供显示,`name_key`(= name.trim().toLowerCase())单独存一列做判重。
 * 为什么不直接对 lower(name) 建表达式唯一索引:PG 的 lower() 吃 locale、SQLite 的
 * lower() 只认 ASCII —— 同一个「Ä」两方言判重结果会分叉,而 e2e 恰好一条 pg 车道
 * 一条 sqlite 车道。把归一化提到 TS 里做,两边落库的就是同一个字节串。
 *
 * 每用户 200 个标签的上限**不在这里**:计数约束要触发器,两方言各写一份必然漂移;
 * 由写面在应用层查一次 count 拦下并回 409。落库拦的只有单个名字的 1..100 长度
 */
export const assetLabel = table(
  'asset_label',
  {
    id: text('id').primaryKey(),
    userId: text('user_id').notNull(),
    name: text('name').notNull(),
    nameKey: text('name_key').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .$onUpdate(() => /* @__PURE__ */ new Date())
      .notNull(),
  },
  (table) => [
    uniqueIndex('uq_asset_label_user_name').on(table.userId, table.nameKey),
    // 冗余唯一索引:asset_label_link 的复合外键 (label_id,user_id) 需要一个父侧
    // 落脚点。两方言都要求外键父列有 UNIQUE 支撑,单靠 id 主键指不到两列。
    // 它对查询没用,存在的唯一理由就是撑住那条外键 —— 别当无用索引删掉。
    uniqueIndex('uq_asset_label_id_user').on(table.id, table.userId),
    index('idx_asset_label_user').on(table.userId, table.createdAt),
    check(
      'ck_asset_label_name',
      sql`length(trim(${table.name})) BETWEEN 1 AND 100`
    ),
  ]
);

/**
 * 打标关系(M:N)。
 *
 * ⚠️ 这张表**绝不能 leftJoin 进列表主查询**:一条资产带 3 个标签就复制成 3 行,
 * `limit + 1` 的 hasMore 探测立刻从「数资产」变成「数标签」,翻页边界静默丢行。
 * 筛选走 EXISTS 子查询,展示值走分页后的 `asset_id IN (…)` 水合查询。
 */
export const assetLabelLink = table(
  'asset_label_link',
  {
    userId: text('user_id').notNull(),
    assetId: text('asset_id')
      .notNull()
      .references(() => mediaAsset.id, { onDelete: 'cascade' }),
    labelId: text('label_id').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.userId, table.assetId, table.labelId] }),
    // 复合外键 (label_id, user_id) → asset_label(id, user_id)。
    // 三元组主键只保证「同一用户不重复打同一个标签」,挡不住写入方把 user_id 填成
    // A 却挂了 B 的 label_id —— 那会让 A 的列表里冒出 B 的标签名,是一条跨用户
    // 泄露。把 user_id 一起指过去,数据库层面就写不歪。
    // 删标签 ⇒ 关系行 CASCADE 消失 ⇒ 资产本身一行不动。
    // 对齐(asset_label_link_label_id_user_id_asset_label_id_user_id_fk,59 字符;
    // PG 标识符上限 63 字节,超了会被**静默截断**,以后往里加列先数一遍)。
    foreignKey({
      columns: [table.labelId, table.userId],
      foreignColumns: [assetLabel.id, assetLabel.userId],
    }).onDelete('cascade'),
    // 按标签筛的 EXISTS 谓词是 (label_id=?, asset_id=a.id);第二列放 asset_id
    // 让它成为覆盖索引,同时给上面那条外键的级联删除当查找路径。
    index('idx_asset_label_link_label').on(table.labelId, table.assetId),
  ]
);

/**
 * `Unsorted` / `All Creations` 的二分本身就是扁平分区语义,UI 上也没有面包屑或
 * 展开箭头承载层级。日后真要层级,加一列 `parent_id` 是零数据迁移的向后兼容演进
 * —— 所以**现在不预埋空列**,空列只会让读面多一个永远为 null 的分支。
 */
export const assetFolder = table(
  'asset_folder',
  {
    id: text('id').primaryKey(),
    userId: text('user_id').notNull(),
    name: text('name').notNull(),
    nameKey: text('name_key').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .$onUpdate(() => /* @__PURE__ */ new Date())
      .notNull(),
  },
  (table) => [
    uniqueIndex('uq_asset_folder_user_name').on(table.userId, table.nameKey),
    // 同 uq_asset_label_id_user:撑 asset_folder_item 的复合外键,别删。
    uniqueIndex('uq_asset_folder_id_user').on(table.id, table.userId),
    index('idx_asset_folder_user').on(table.userId, table.createdAt),
    check(
      'ck_asset_folder_name',
      sql`length(trim(${table.name})) BETWEEN 1 AND 100`
    ),
  ]
);

/**
 * 归档关系 —— **单属**:一个资产对同一用户只能待在一个文件夹里。
 *
 * 主键是 (user_id, asset_id),**故意不含 folder_id**:这样「移动」写成
 * `ON CONFLICT (user_id, asset_id) DO UPDATE SET folder_id = excluded.folder_id`
 * 就是原子的,而「同一资产被塞进两个文件夹」被数据库结构性挡住,不靠写面自律。
 * 这是它与 assetLabelLink(三元组主键、真 M:N)的唯一差异。
 */
export const assetFolderItem = table(
  'asset_folder_item',
  {
    userId: text('user_id').notNull(),
    assetId: text('asset_id')
      .notNull()
      .references(() => mediaAsset.id, { onDelete: 'cascade' }),
    folderId: text('folder_id').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.userId, table.assetId] }),
    // 复合外键 (folder_id, user_id) → asset_folder(id, user_id),理由同
    // assetLabelLink。默认名 asset_folder_item_folder_id_user_id_asset_folder_id_user_id_fk
    // 是 62 字符 —— 距 PG 的 63 字节上限只剩 1 个字符,这两张表的表名/列名以后
    // 别再加长,否则约束名会被静默截断成另一个名字。
    // 删文件夹 ⇒ 归属行 CASCADE 消失 ⇒ 里面的资产回落 Unsorted,资产本身不动。
    foreignKey({
      columns: [table.folderId, table.userId],
      foreignColumns: [assetFolder.id, assetFolder.userId],
    }).onDelete('cascade'),
    index('idx_asset_folder_item_folder').on(table.folderId, table.assetId),
  ]
);

// ---------------------------------------------------------------------------
// Money — reservation/settlement replacing check-then-charge.
// The insufficient-funds guard is a BEFORE INSERT trigger (PG migration
// 0002, PL/pgSQL port of sqlite migration 0003): logical conflicts must
// become statement ERRORS so the whole acceptance transaction rolls back
// (the "money aborts" idiom, ADR 0002 §2.2 / ADR 0003 §2.2).
// ---------------------------------------------------------------------------

export const creditReservation = table(
  'credit_reservation',
  {
    id: text('id').primaryKey(),
    ownerType: text('owner_type').notNull().default('user'),
    ownerId: text('owner_id').notNull(),
    jobId: text('job_id')
      .notNull()
      .references(() => job.id, { onDelete: 'cascade' }),
    stepId: text('step_id'),
    credits: integer('credits').notNull(),
    state: text('state').notNull().default('HELD'),
    // Hold TTL for the sweeper; release is STATE-AWARE (§9.3): a hold is
    // never released solely because expires_at passed while the job is
    // RUNNING / RECONCILING / QUARANTINED.
    expiresAt: timestamp('expires_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .$onUpdate(() => /* @__PURE__ */ new Date())
      .notNull(),
  },
  (table) => [
    // Open-holds sum in the funds trigger + sweeper scans.
    index('idx_credit_reservation_owner_state').on(table.ownerId, table.state),
    index('idx_credit_reservation_job').on(table.jobId),
    check(
      'ck_credit_reservation_state',
      sql`${table.state} IN ('HELD', 'CAPTURED', 'RELEASED', 'REVERSED')`
    ),
    check('ck_credit_reservation_amount', sql`${table.credits} > 0`),
    check(
      'ck_credit_reservation_owner_type',
      sql`${table.ownerType} IN ('user', 'organization')`
    ),
  ]
);

// §9.5: UNIQUE(reservation_id, entry_type) makes every financial effect
// exactly-once even if the settling step retries.
export const creditReservationEntry = table(
  'credit_reservation_entry',
  {
    id: text('id').primaryKey(),
    reservationId: text('reservation_id')
      .notNull()
      .references(() => creditReservation.id, { onDelete: 'cascade' }),
    entryType: text('entry_type').notNull(), // reserve / capture / release / reverse
    credits: integer('credits').notNull(),
    detail: text('detail'), // JSON: which grants a capture drained (refund path)
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex('uq_credit_reservation_entry_type').on(
      table.reservationId,
      table.entryType
    ),
    check(
      'ck_credit_reservation_entry_type',
      sql`${table.entryType} IN ('reserve', 'capture', 'release', 'reverse')`
    ),
  ]
);

// Retry-budget exhaustion lands here (§9.5): settle billed work, release
// holds, alert; operator replay is explicit and preserves idempotency.
export const dlqRecord = table(
  'dlq_record',
  {
    id: text('id').primaryKey(),
    jobId: text('job_id').references(() => job.id),
    source: text('source').notNull(), // workflow / queue / webhook / reconciler
    reason: text('reason').notNull(),
    payload: text('payload'),
    replayedAt: timestamp('replayed_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [index('idx_dlq_record_job').on(table.jobId)]
);

// ---------------------------------------------------------------------------
// Canonical model registry (ADR 0002 §2.4) — routing is DATA.
// canonical_model -> ordered provider routes -> append-only price versions.
// Jobs pin provider_route + price_version at accept; consolidating onto a
// different provider later is a registry edit, not a re-architecture.
// Seeded by PG migrations 0003-0005 (replaying sqlite 0005/0006/0008).
// ---------------------------------------------------------------------------

export const canonicalModel = table(
  'canonical_model',
  {
    id: text('id').primaryKey(), // e.g. gemini-3.1-flash-lite-image
    family: text('family').notNull(), // gemini-image / gpt-image / veo / ...
    displayName: text('display_name').notNull(),
    mediaType: text('media_type').notNull(),
    capabilities: text('capabilities'), // JSON flags: {"t2i":true,...}
    status: text('status').notNull().default('live'),
    safetyTier: text('safety_tier').notNull().default('standard'),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .$onUpdate(() => /* @__PURE__ */ new Date())
      .notNull(),
  },
  (table) => [
    index('idx_canonical_model_media_status').on(table.mediaType, table.status),
    check(
      'ck_canonical_model_status',
      sql`${table.status} IN ('live', 'hidden', 'deprecated')`
    ),
    check(
      'ck_canonical_model_media_type',
      // 'world' = 可漫游 3D 世界文件(0044):executor 车道按它走异步线。
      sql`${table.mediaType} IN ('image', 'video', 'audio', 'world')`
    ),
  ]
);

export const modelProviderRoute = table(
  'model_provider_route',
  {
    id: text('id').primaryKey(), // '<providerSlug>:<providerModelId>'
    canonicalModelId: text('canonical_model_id')
      .notNull()
      .references(() => canonicalModel.id, { onDelete: 'cascade' }),
    providerSlug: text('provider_slug').notNull(), // openrouter / fal / ...
    providerModelId: text('provider_model_id').notNull(),
    priority: integer('priority').notNull().default(100), // lower dispatches first
    enabled: boolean('enabled').notNull().default(true),
    constraints: text('constraints'), // JSON capability SUBSET for this route
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .$onUpdate(() => /* @__PURE__ */ new Date())
      .notNull(),
  },
  (table) => [
    uniqueIndex('uq_model_provider_route').on(
      table.canonicalModelId,
      table.providerSlug,
      table.providerModelId
    ),
    index('idx_model_provider_route_pick').on(
      table.canonicalModelId,
      table.enabled,
      table.priority
    ),
  ]
);

// Append-only: prices are never mutated (§2.4). The active price is the
// newest effective_at <= now; jobs snapshot the row id as price_version.
export const modelPrice = table(
  'model_price',
  {
    id: text('id').primaryKey(), // price version id, e.g. pv0-gemini-3-pro-image
    canonicalModelId: text('canonical_model_id')
      .notNull()
      .references(() => canonicalModel.id, { onDelete: 'cascade' }),
    credits: integer('credits').notNull(),
    unit: text('unit').notNull().default('job'), // job | image | second
    /**
     * 档位(0074)。值 = 端点 `resolution` 字段的字面量('1080p' / '4k' /
     *
     * **NULL = 不分档,适用于该模型的所有请求** —— 0074 之前的每一行都是 NULL,
     * 所以加这一列不改任何既有价。分档价存在的理由:供应商(至少 fal)按分辨率
     * 分档收费,而我们一个模型一个每秒价,高档会把毛利吃穿(seedance-2.0 的 4K
     */
    variant: text('variant'),
    unitCostUsdEst: doublePrecision('unit_cost_usd_est'), // margin tracking vs usage.cost
    effectiveAt: timestamp('effective_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index('idx_model_price_pick').on(table.canonicalModelId, table.effectiveAt),
    index('idx_model_price_variant').on(
      table.canonicalModelId,
      table.variant,
      table.effectiveAt
    ),
    check('ck_model_price_credits', sql`${table.credits} > 0`),
    check(
      'ck_model_price_unit',
      sql`${table.unit} IN ('job', 'image', 'second')`
    ),
  ]
);

// Re-validation probes (ADR 0002 §5). One row per delayed-firing probe;
// `fired_at` is written exactly once (CAS on IS NULL) while `deliveries`
// counts every observed delivery — the gap between the two IS the
// duplicate-delivery evidence. Epoch-ms columns stay NUMBERS (bigint mode
// 'number'), mirroring the sqlite plain-integer columns.
export const validationProbe = table(
  'validation_probe',
  {
    id: text('id').primaryKey(),
    mechanism: text('mechanism').notNull(), // alarm | queue | sleep | repair
    scheduledAt: bigint('scheduled_at', { mode: 'number' }).notNull(), // epoch ms
    targetFireAt: bigint('target_fire_at', { mode: 'number' }).notNull(), // epoch ms
    firedAt: bigint('fired_at', { mode: 'number' }), // epoch ms, write-once
    deliveries: integer('deliveries').notNull().default(0),
    note: text('note'),
  },
  (table) => [
    index('idx_validation_probe_mech').on(table.mechanism, table.scheduledAt),
  ]
);

/**
 * 每用户的侧栏钉选工具 —— 一行一用户,列表整体存一列 JSON 数组文本
 * (与 media_asset_meta.inputRefs 同款先例)。
 *
 * 「主动清空」是两个态 —— 前者显示默认四件套,后者显示空列表。关系表的
 * 「0 行」无法区分这两者,除非再引一张哨兵表或首次写入时物化默认集(并发
 * 双击首次 pin 还要处理种子竞态)。JSON 列天然三态:NULL = 从未定制(读面
 * 回默认)、'[]' = 清空、'["edit-image",…]' = 定制序列(数组序即显示序,
 * 新钉的插头部,免掉 position 列与 fractional index)。
 *
 * 写面是读-改-写(非原子):对象是单用户自己的 UI 偏好,并发冲突最坏丢一次
 * 点击且下次操作自愈,无跨用户影响、无资金参与 —— 与 asset-user-state.ts
 * 头注四「不开事务」同一论证。tool_key 词表由前端目录派生(TOOL_GROUPS
 * href 尾段,唯一性有单测),库侧不设 CHECK:工具增删是纯前端数据变更,
 * 不该牵动迁移;读面对未知 key 静默过滤,工具下架后自动从钉选里消失。
 */
export const userUiSetting = table('user_ui_setting', {
  userId: text('user_id').primaryKey(),
  /** JSON 数组文本;NULL 与 '[]' 语义不同(见表头注),不许在读面合并。 */
  pinnedTools: text('pinned_tools'),
  updatedAt: timestamp('updated_at', { withTimezone: true })
    .defaultNow()
    .$onUpdate(() => /* @__PURE__ */ new Date())
    .notNull(),
});

/**
 * Tool 级供应商覆盖(ADR 0006 §2.1)——「换一个 tool 的供应商,其他 tool
 * 不动」的落点。一行 = 某个 tool 对某个 canonical model 钉死一家供应商;
 * 无行 = 走 model_provider_route 的默认优先级路由(现状语义)。
 *
 * accept 期解析(platform/kernel/accept.ts resolveModel):有覆盖行 →
 * 只在该 provider_slug 的启用路由里做能力+优先级解析;该供应商无可执行
 * 路由 → NO_ENABLED_ROUTE 拒单(显性配置错误,绝不静默回落)。
 *
 * 钉的是 provider 而非 provider_model_id:同供应商内的 t2i/i2i 端点拆分
 * (如 fal nano-banana-2 与 /edit)仍按 capability 正常选路。
 * provider_slug 不设外键/CHECK:词表权威在代码侧 ProviderManifest 名录
 * (随部署面走),库侧 CHECK 会与迁移分链部署打架;未登记 slug 的后果 =
 * 覆盖解析无匹配路由 → 拒单,与「写了错 provider」同款可观测。
 */
export const toolProviderOverride = table(
  'tool_provider_override',
  {
    id: text('id').primaryKey(),
    /** formId 的 tool 段,如 'create-image' / 'edit-image'(src/config/tools)。 */
    toolSlug: text('tool_slug').notNull(),
    canonicalModelId: text('canonical_model_id')
      .notNull()
      .references(() => canonicalModel.id, { onDelete: 'cascade' }),
    providerSlug: text('provider_slug').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .$onUpdate(() => /* @__PURE__ */ new Date())
      .notNull(),
  },
  (table) => [
    uniqueIndex('uq_tool_provider_override').on(
      table.toolSlug,
      table.canonicalModelId
    ),
    index('idx_tool_provider_override_model').on(table.canonicalModelId),
  ]
);

// ---------------------------------------------------------------------------
// Create Image 面的四项能力(迁移 0028):分享 / IP 扫描 / 品牌库 / 角色世界。
// 全是 per-user 侧表,media_asset 与 registry 三表一行不动。
// ---------------------------------------------------------------------------

/**
 * 分享可见性 —— 详情弹层 `↗` 那个三档菜单的落库形态。
 *
 * 关掉分享是把行改成 `visibility='off'` 而不是删行:slug 因此对同一张资产
 * 恒定,关掉再打开还是同一个链接(用户的预期就是这样;要彻底作废就删资产)。
 * slug 独立于 assetId 是安全考虑:内部 id 出现在公开 URL 上等于把「库里还有
 * 哪些 id」的枚举面送出去。
 */
export const assetShare = table(
  'asset_share',
  {
    assetId: text('asset_id')
      .primaryKey()
      .references(() => mediaAsset.id, { onDelete: 'cascade' }),
    userId: text('user_id').notNull(),
    /** 'off' 私有 | 'generation' 只给图与 prompt | 'details' 连生成参数一起公开。 */
    visibility: text('visibility').notNull().default('off'),
    /** 公开链接段 `/share/{slug}`。 */
    slug: text('slug').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .$onUpdate(() => /* @__PURE__ */ new Date())
      .notNull(),
  },
  (table) => [
    uniqueIndex('uq_asset_share_slug').on(table.slug),
    index('idx_asset_share_user').on(table.userId, table.updatedAt),
    check(
      'ck_asset_share_visibility',
      sql`${table.visibility} IN ('off', 'generation', 'details')`
    ),
  ]
);

/**
 * IP 安全扫描结果 —— 一个用户对一张资产只留最新一次结论(重扫 = upsert)。
 *
 * `findings` 是 JSON 数组文本;`NULL` = 还没有结论(pending/failed),
 * `'[]'` = 扫过了、干净。读面**不许**把两者合成一个布尔:「没查出问题」
 * 和「没查」差得很远(同 media_asset_meta.inputRefs 的三态纪律)。
 */
export const assetIpScan = table(
  'asset_ip_scan',
  {
    userId: text('user_id').notNull(),
    assetId: text('asset_id')
      .notNull()
      .references(() => mediaAsset.id, { onDelete: 'cascade' }),
    /** 'pending' | 'clear' | 'flagged' | 'failed' */
    status: text('status').notNull(),
    /** 落库是为了对账:收费动作的金额必须能从这一行还原,不靠 ledger reason 反查。 */
    creditsCharged: integer('credits_charged').notNull().default(0),
    findings: text('findings'),
    error: text('error'),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .$onUpdate(() => /* @__PURE__ */ new Date())
      .notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.userId, table.assetId] }),
    check(
      'ck_asset_ip_scan_status',
      sql`${table.status} IN ('pending', 'clear', 'flagged', 'failed')`
    ),
  ]
);

export const brandKit = table(
  'brand_kit',
  {
    id: text('id').primaryKey(),
    userId: text('user_id').notNull(),
    name: text('name').notNull(),
    description: text('description'),
    coverUrl: text('cover_url'),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .$onUpdate(() => /* @__PURE__ */ new Date())
      .notNull(),
  },
  (table) => [
    index('idx_brand_kit_user').on(table.userId, table.createdAt),
    // 撑 brandKitItem 的复合外键(同 0015 的 uq_*_id_user,对查询无用别删)。
    uniqueIndex('uq_brand_kit_id_user').on(table.id, table.userId),
    check(
      'ck_brand_kit_name',
      sql`length(trim(${table.name})) BETWEEN 1 AND 100`
    ),
  ]
);

/**
 * 品牌库条目。`assetId` 可空:从资产库存进来的指向真资产(资产删了条目
 * CASCADE 消失,不留死链),颜色/字体这类条目没有资产,值在 `value` 里。
 */
export const brandKitItem = table(
  'brand_kit_item',
  {
    id: text('id').primaryKey(),
    kitId: text('kit_id').notNull(),
    userId: text('user_id').notNull(),
    /** 'logo' | 'color' | 'font' | 'image' | 'style' | 'rule'(0031 加后两个) */
    slot: text('slot').notNull(),
    assetId: text('asset_id').references(() => mediaAsset.id, {
      onDelete: 'cascade',
    }),
    url: text('url'),
    value: text('value'),
    label: text('label'),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    foreignKey({
      columns: [table.kitId, table.userId],
      foreignColumns: [brandKit.id, brandKit.userId],
    }).onDelete('cascade'),
    index('idx_brand_kit_item_kit').on(table.kitId, table.createdAt),
    // 同一张资产在同一个 kit 里只进一次 —— 重复点 Save to Brand Kit 幂等。
    uniqueIndex('uq_brand_kit_item_kit_asset')
      .on(table.kitId, table.assetId)
      .where(sql`${table.assetId} IS NOT NULL`),
    check(
      'ck_brand_kit_item_slot',
      sql`${table.slot} IN ('logo', 'color', 'font', 'image', 'style', 'rule')`
    ),
  ]
);

/**
 * 角色 / 世界 / 物件 / 背景 / 风格 —— create-image 参考图区第二个来源
 * (`Characters & Worlds`)背后的东西。
 *
 * `refs` 是 JSON 数组文本(绝对 URL):这些是视觉参考,选中一条实体就是把
 * 它们铺进 `visualReferences`。与 mediaAssetMeta.inputRefs 同一取舍——
 * 按顺序渲染、从不反查,而即时上传件根本没有 media_asset 行可指。
 */
export const creativeEntity = table(
  'creative_entity',
  {
    id: text('id').primaryKey(),
    userId: text('user_id').notNull(),
    /** 'character' | 'world' | 'object' | 'background' | 'style' */
    kind: text('kind').notNull(),
    name: text('name').notNull(),
    currentVersionId: text('current_version_id'),
    description: text('description'),
    /** 封面。单列而不是「取 refs[0]」:换封面不该动参考图顺序。 */
    thumbUrl: text('thumb_url'),
    refs: text('refs').notNull().default('[]'),
    /** 锚点视图标记(0146):{ multi_view?, face_id? } → url。 */
    viewRefs: jsonb('view_refs').$type<Record<string, string>>(),
    /**
     * 角色背景故事(kind='character' 才有意义,其余 kind 恒 NULL)。
     * 不复用 description:那是五 kind 通用的备注,角色卡上两者是不同栏位。
     */
    backgroundStory: text('background_story'),
    /** 绑定音色 id + 显示名快照。目录是配置投影,不设外键。 */
    voiceId: text('voice_id'),
    voiceName: text('voice_name'),
    /** Stable My Voice asset; stock catalog voices continue to use voiceId. */
    voiceAssetId: text('voice_asset_id').references(() => userVoice.id, {
      onDelete: 'restrict',
    }),
    /** Explicitly retained Director cast remains available to other works. */
    librarySaved: boolean('library_saved').notNull().default(false),
    characterSource: jsonb('character_source').$type<Record<string, unknown>>(),
    /*
     * world 六列(0044,kind='world' 才有意义,其余 kind 恒 NULL)。
     * 写入方是前端闭环而非 executor:pano job 完成 → POST 建 draft;
     * 3D job 提交/完成 → PATCH building/ready。job id 两列是断线重连的
     * 抓手 —— 用户中途关页,库视图按 scene_job_id 复查一次补 PATCH。
     */
    worldStatus: text('world_status'),
    worldPanoR2Key: text('world_pano_r2_key'),
    worldSceneR2Key: text('world_scene_r2_key'),
    worldSceneContentType: text('world_scene_content_type'),
    worldPanoJobId: text('world_pano_job_id'),
    worldSceneJobId: text('world_scene_job_id'),
    /*
     * 出身章(0078):这个实体是**在哪部 Director 片子里生出来的**。
     * 只有 `createDirectorAnchors()` 落库那一刻写,此后再不改;用户自己建的
     * 实体恒 NULL。
     *
     * 与 `director_story_entity`(0062)分工不重叠,别把两者混用:那张表答的
     * 是「这部片子**用了**谁」(可增可删,用户手动挂进来的也算),这一列答的
     * 是「谁**生的**」。全局角色库的隔离判据(`notDirectorAnchorWhere()`)只
     * 能走这一列 —— 拿 attach 关系当判据会把用户自己建、后来挂进片子的角色
     * 一起从库里抹掉。
     *
     * **不设外键**,与 0078 头注同一取舍:story 是软删,读面按「story 还活着」
     * 判,软删后锚点自动落回角色库;外键不带 ON DELETE 会挡住将来真删 story,
     * 带 CASCADE 则是把用户库里的一行连坐删掉。悬空 id 在谓词里只是「查不到
     * 活着的 story」→ 实体照常可见,落回库永远是安全的那一侧。
     */
    originStoryId: text('origin_story_id'),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .$onUpdate(() => /* @__PURE__ */ new Date())
      .notNull(),
  },
  (table) => [
    check(
      'ck_creative_entity_world_status',
      sql`${table.worldStatus} IS NULL OR ${table.worldStatus} IN ('draft', 'building', 'ready')`
    ),
    index('idx_creative_entity_user_kind').on(
      table.userId,
      table.kind,
      table.createdAt
    ),
    /* 同名锚点认领按 story 查(见 0078 头注:story id 是主键,再拼 user_id
       对选择性没有贡献)。部分索引:用户自建的实体这一列恒 NULL,不进索引。 */
    index('idx_creative_entity_voice_asset')
      .on(table.voiceAssetId)
      .where(sql`${table.voiceAssetId} IS NOT NULL`),
    index('idx_creative_entity_origin_story')
      .on(table.originStoryId)
      .where(sql`${table.originStoryId} IS NOT NULL`),
    check(
      'ck_creative_entity_kind',
      sql`${table.kind} IN ('character', 'world', 'object', 'background', 'style')`
    ),
    check(
      'ck_creative_entity_name',
      sql`length(trim(${table.name})) BETWEEN 1 AND 100`
    ),
  ]
);

/**
 * 媒体只存 R2 键(content),Recreate 的入参原样存 origin_input。
 * status 是管理端的上/下架闸:同步脚本重跑不覆盖它。
 */
export const template = table(
  'template',
  {
    id: text('id').primaryKey(),
    /** 'image' | 'video' | 'world' | 'character' */
    resourceType: text('resource_type').notNull(),
    tool: text('tool').notNull(),
    name: text('name').notNull().default(''),
    prompt: text('prompt').notNull().default(''),
    formId: text('form_id'),
    originInput: jsonb('origin_input').$type<Record<string, unknown>>(),
    content: jsonb('content')
      .$type<Record<string, unknown>>()
      .notNull()
      .default({}),
    /** 'live' | 'hidden' */
    status: text('status').notNull().default('live'),
    sortOrder: integer('sort_order').notNull().default(0),
    source: text('source').notNull().default('builtin'),
    sourceUrl: text('source_url'),
    syncedAt: timestamp('synced_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .$onUpdate(() => /* @__PURE__ */ new Date())
      .notNull(),
  },
  (table) => [
    index('idx_template_list').on(
      table.resourceType,
      table.status,
      table.sortOrder,
      table.id
    ),
    index('idx_template_tool').on(table.tool),
    check(
      'ck_template_resource_type',
      sql`${table.resourceType} IN ('image', 'video', 'world', 'character')`
    ),
    check('ck_template_status', sql`${table.status} IN ('live', 'hidden')`),
    check('ck_template_source', sql`${table.source} IN ('builtin', 'manual')`),
  ]
);

export const directorPersonalPreset = table(
  'director_personal_preset',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    kind: text('kind').notNull(),
    title: text('title').notNull(),
    description: text('description').notNull().default(''),
    content: text('content').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
  },
  (t) => [
    index('idx_director_personal_preset_owner').on(t.userId, t.kind),
    check(
      'ck_director_personal_preset_kind',
      sql`${t.kind} IN ('skill', 'template')`
    ),
  ]
);

export const templateToolIntro = table('template_tool_intro', {
  tool: text('tool').primaryKey(),
  title: text('title').notNull(),
  description: text('description').notNull().default(''),
  previewVideoR2Key: text('preview_video_r2_key'),
  updatedAt: timestamp('updated_at', { withTimezone: true })
    .defaultNow()
    .$onUpdate(() => /* @__PURE__ */ new Date())
    .notNull(),
});

/**
 * 多次创作实证)。story → scene → shot 等编辑器层实体在下一批迁移落地,
 * 两表的 uq(id, user_id) 就是为那批复合外键预留的锚点。
 */
export const directorProject = table(
  'director_project',
  {
    id: text('id').primaryKey(),
    userId: text('user_id').notNull(),
    name: text('name').notNull().default(''),
    /* 整部剧的设定圣经(0107,ADR 0008),建集时拼进集级 brief;NULL = 未写。 */
    seriesBible: text('series_bible'),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .$onUpdate(() => /* @__PURE__ */ new Date())
      .notNull(),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
  },
  (table) => [
    uniqueIndex('uq_director_project_id_user').on(table.id, table.userId),
    index('idx_director_project_user').on(table.userId, table.updatedAt),
  ]
);

/** director_story.brief 存入口聊天框首条输入,P2 编辑器/P4 agent 环消费。 */
export const directorStory = table(
  'director_story',
  {
    id: text('id').primaryKey(),
    userId: text('user_id').notNull(),
    projectId: text('project_id').notNull(),
    title: text('title').notNull().default(''),
    brief: text('brief').notNull().default(''),
    /*
     * 画幅锁 / 渲染档锁(0064,GAP-1):NULL = 未锁,顶栏继续按第一个视频
     * 版本推断显示(shot-media.ts boardAspectLabel)。值域收口在契约层
     * (DirectorAspectRatio / DirectorRenderTier),列上不加 CHECK。
     */
    aspectRatio: text('aspect_ratio'),
    renderTier: text('render_tier'),
    dialogueLanguage: text('dialogue_language'),
    /** 选定风格(0144,风格库 id);NULL = 不限风格。 */
    styleId: text('style_id'),
    /**
     * 分镜方案(0148,LQW-326):{ mode, videoModelSlug, resolution };NULL = 未选,
     * 按逐镜处理。值域在契约层收口(DirectorStoryboardPlan)。
     */
    storyboardPlan: jsonb('storyboard_plan'),
    /*
     * 多集连载(0107,ADR 0008):NULL = 单体片;非 NULL = 剧集的一集,
     * episode_no 在 (project, season) 内唯一(存活集之间,见部分唯一索引)。
     * recap/cliffhanger 供建下一集时拼集级 brief;series_bible 在 project 上。
     */
    seasonNo: integer('season_no'),
    episodeNo: integer('episode_no'),
    recapText: text('recap_text'),
    cliffhangerText: text('cliffhanger_text'),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .$onUpdate(() => /* @__PURE__ */ new Date())
      .notNull(),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
  },
  (table) => [
    uniqueIndex('uq_director_story_id_user').on(table.id, table.userId),
    // 显式命名:drizzle 默认拼接名超 PG 63 字节上限会被静默截断。
    foreignKey({
      name: 'fk_director_story_project_user',
      columns: [table.projectId, table.userId],
      foreignColumns: [directorProject.id, directorProject.userId],
    }).onDelete('cascade'),
    index('idx_director_story_project').on(table.projectId, table.createdAt),
    index('idx_director_story_user').on(table.userId, table.updatedAt),
    uniqueIndex('uq_director_story_episode')
      .on(table.projectId, table.seasonNo, table.episodeNo)
      .where(
        sql`${table.episodeNo} IS NOT NULL AND ${table.deletedAt} IS NULL`
      ),
    index('idx_director_story_episodes')
      .on(table.projectId, table.seasonNo, table.episodeNo)
      .where(sql`${table.deletedAt} IS NULL`),
  ]
);

/**
 * Series 剧本档案(0108,S3):一部剧(project)一份长文档 —— 剧本原文 +
 * 解析产物(角色表/场景表/分集大纲)。剧本全文不走聊天管(消息硬闸
 * 4000 字,历史重放每回合全文重放),落库按需取(read_series_script)。
 * 不软删:生命周期跟 project 走(软删期读面查不到,硬删级联带走)。
 */
export const directorSeriesDoc = table(
  'director_series_doc',
  {
    id: text('id').primaryKey(),
    userId: text('user_id').notNull(),
    /** 一部剧一份文档:uq_director_series_doc_project 是 upsert 的冲突键。 */
    projectId: text('project_id').notNull(),
    title: text('title').notNull().default(''),
    outline: text('outline').notNull().default(''),
    /** 导入的剧本原文(≤50000,契约层收口);未导入为空串。 */
    fullText: text('full_text').notNull().default(''),
    /** 解析产物(ScriptParseOutput);没跑过/解析失败为 NULL。 */
    parsedJson: jsonb('parsed_json').$type<Record<string, unknown>>(),
    episodeCount: integer('episode_count'),
    episodeSeconds: integer('episode_seconds'),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .$onUpdate(() => /* @__PURE__ */ new Date())
      .notNull(),
  },
  (table) => [
    uniqueIndex('uq_director_series_doc_project').on(table.projectId),
    uniqueIndex('uq_director_series_doc_id_user').on(table.id, table.userId),
    // 复合外键防跨用户挂接;命名与级联纪律照 fk_director_story_project_user。
    foreignKey({
      name: 'fk_director_series_doc_project_user',
      columns: [table.projectId, table.userId],
      foreignColumns: [directorProject.id, directorProject.userId],
    }).onDelete('cascade'),
    index('idx_director_series_doc_user').on(table.userId, table.updatedAt),
  ]
);

/**
 * Director 编辑器批(0055,P2):scene / shot / shot_version。
 * 排序全部是分数索引字符串(fractional-indexing,"a0"/"a1"…插入取中位),
 * 列名 sortOrder 避开 SQL 保留字,对外契约字段叫 order。
 */
export const directorScene = table(
  'director_scene',
  {
    id: text('id').primaryKey(),
    userId: text('user_id').notNull(),
    storyId: text('story_id').notNull(),
    sortOrder: text('sort_order').notNull(),
    description: text('description').notNull().default(''),
    /** Explicit scene-first production plan; never a visual acceptance flag. */
    productionPlan: jsonb('production_plan'),
    /** Actual playback verdict bound to an immutable edit fingerprint/export. */
    productionReview: jsonb('production_review'),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .$onUpdate(() => /* @__PURE__ */ new Date())
      .notNull(),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
  },
  (table) => [
    uniqueIndex('uq_director_scene_id_user').on(table.id, table.userId),
    foreignKey({
      name: 'fk_director_scene_story_user',
      columns: [table.storyId, table.userId],
      foreignColumns: [directorStory.id, directorStory.userId],
    }).onDelete('cascade'),
    index('idx_director_scene_story').on(table.storyId, table.sortOrder),
  ]
);

export const directorShot = table(
  'director_shot',
  {
    id: text('id').primaryKey(),
    userId: text('user_id').notNull(),
    storyId: text('story_id').notNull(),
    sceneId: text('scene_id').notNull(),
    sortOrder: text('sort_order').notNull(),
    /** 用户自定义名(0063);NULL/'' = 沿用 SCENE.SHOT 自动编号。 */
    title: text('title'),
    colorLabel: text('color_label'),
    /**
     * 裸指针指向 director_shot_version.id,不设外键:版本行背靠 shot 的
     */
    activeVersionId: text('active_version_id'),
    currentSpecRevisionId: text('current_spec_revision_id'),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .$onUpdate(() => /* @__PURE__ */ new Date())
      .notNull(),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
  },
  (table) => [
    uniqueIndex('uq_director_shot_id_user').on(table.id, table.userId),
    foreignKey({
      name: 'fk_director_shot_scene_user',
      columns: [table.sceneId, table.userId],
      foreignColumns: [directorScene.id, directorScene.userId],
    }).onDelete('cascade'),
    index('idx_director_shot_scene').on(table.sceneId, table.sortOrder),
    index('idx_director_shot_story').on(table.storyId),
  ]
);

/** 版本 = 不可变资源快照:url/缩略/元数据冗余在行上,生成历史清理不伤成片。 */
export const directorShotVersion = table(
  'director_shot_version',
  {
    id: text('id').primaryKey(),
    userId: text('user_id').notNull(),
    storyId: text('story_id').notNull(),
    shotId: text('shot_id').notNull(),
    type: text('type').notNull().default('video'),
    source: text('source').notNull().default('uploaded'),
    resourceUrl: text('resource_url').notNull(),
    resourceThumbnailUrl: text('resource_thumbnail_url'),
    resourceMetadata: jsonb('resource_metadata'),
    jobId: text('job_id'),
    shotSpecRevisionId: text('shot_spec_revision_id'),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
  },
  (table) => [
    foreignKey({
      name: 'fk_director_shot_version_shot_user',
      columns: [table.shotId, table.userId],
      foreignColumns: [directorShot.id, directorShot.userId],
    }).onDelete('cascade'),
    index('idx_director_shot_version_shot').on(table.shotId, table.createdAt),
    /* 项目封面查询(listDirectorProjects)按 (user_id, story_id) 取版本。 */
    index('idx_director_shot_version_story').on(table.userId, table.storyId),
    // 生成版本的幂等键(0056):reconcile 的 onConflictDoNothing 靠它背书,
    // 事务内 SELECT 复查在 READ COMMITTED 下挡不住并发双落。
    uniqueIndex('uq_director_shot_version_job')
      .on(table.jobId)
      .where(sql`${table.jobId} IS NOT NULL`),
  ]
);

/** Immutable production inputs. Parent row locks serialize revision allocation. */
export const creativeEntityVersion = table(
  'creative_entity_version',
  {
    id: text('id').primaryKey(),
    userId: text('user_id').notNull(),
    entityId: text('entity_id')
      .notNull()
      .references(() => creativeEntity.id, { onDelete: 'restrict' }),
    revision: integer('revision').notNull(),
    inputHash: text('input_hash').notNull(),
    spec: jsonb('spec').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex('uq_creative_entity_version_revision').on(
      table.entityId,
      table.revision
    ),
    uniqueIndex('uq_creative_entity_version_hash').on(
      table.entityId,
      table.inputHash
    ),
    index('idx_creative_entity_version_user').on(table.userId, table.entityId),
  ]
);

export const directorShotSpecRevision = table(
  'director_shot_spec_revision',
  {
    id: text('id').primaryKey(),
    userId: text('user_id').notNull(),
    storyId: text('story_id').notNull(),
    shotId: text('shot_id').notNull(),
    revision: integer('revision').notNull(),
    inputHash: text('input_hash').notNull(),
    spec: jsonb('spec').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    foreignKey({
      name: 'fk_director_shot_spec_shot_user',
      columns: [table.shotId, table.userId],
      foreignColumns: [directorShot.id, directorShot.userId],
    }).onDelete('restrict'),
    uniqueIndex('uq_director_shot_spec_revision').on(
      table.shotId,
      table.revision
    ),
    uniqueIndex('uq_director_shot_spec_hash').on(table.shotId, table.inputHash),
    index('idx_director_shot_spec_story').on(table.userId, table.storyId),
  ]
);

/** Keep the source voice available for every immutable production version. */
export const creativeEntityVersionVoice = table(
  'creative_entity_version_voice',
  {
    versionId: text('version_id')
      .notNull()
      .references(() => creativeEntityVersion.id, { onDelete: 'cascade' }),
    voiceAssetId: text('voice_asset_id')
      .notNull()
      .references(() => userVoice.id, { onDelete: 'restrict' }),
  },
  (table) => [
    uniqueIndex('uq_creative_entity_version_voice').on(
      table.versionId,
      table.voiceAssetId
    ),
  ]
);

/**
 * Director agent 会话(0057,P4a):一个 story 同时至多一个活跃会话
 * (部分唯一索引),auto_mode = 双模式(Check with me first / Run to the end)的
 * gate_policy 实现位;last_seq 是事件 seq 分配器(UPDATE … RETURNING)。
 */
export const directorAgentSession = table(
  'director_agent_session',
  {
    id: text('id').primaryKey(),
    userId: text('user_id').notNull(),
    storyId: text('story_id').notNull(),
    status: text('status').notNull().default('active'),
    title: text('title'),
    isPrimary: boolean('is_primary').notNull().default(true),
    agentModel: text('agent_model').notNull(),
    autoMode: jsonb('auto_mode'),
    conversationSummary: text('conversation_summary'),
    scratchpad: jsonb('scratchpad'),
    lastSeq: integer('last_seq').notNull().default(0),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .$onUpdate(() => /* @__PURE__ */ new Date())
      .notNull(),
  },
  (table) => [
    uniqueIndex('uq_director_agent_session_id_user').on(table.id, table.userId),
    uniqueIndex('uq_director_agent_session_primary')
      .on(table.storyId)
      .where(sql`${table.status} = 'active' AND ${table.isPrimary} = true`),
    foreignKey({
      name: 'fk_director_agent_session_story_user',
      columns: [table.storyId, table.userId],
      foreignColumns: [directorStory.id, directorStory.userId],
    }).onDelete('cascade'),
    index('idx_director_agent_session_story').on(
      table.storyId,
      table.createdAt
    ),
  ]
);

/**
 * Director 时间线 clip(0058,P5a):四固定轨 track_id =
 * `{storyId}:{video|bgm|vo|captions}`(轨不建表);三 kind
 * (shot/resource/text);同轨排序 = sort_order 分数索引(COLLATE "C"),
 * 时间定位 timeline_start_ms 与排序解耦;shot_id 裸指针
 * (active_version_id 同款取舍)。
 */
export const directorClip = table(
  'director_clip',
  {
    id: text('id').primaryKey(),
    userId: text('user_id').notNull(),
    storyId: text('story_id').notNull(),
    trackId: text('track_id').notNull(),
    kind: text('kind').notNull(),
    shotId: text('shot_id'),
    resourceUrl: text('resource_url'),
    resourceType: text('resource_type'),
    sortOrder: text('sort_order').notNull(),
    timelineStartMs: integer('timeline_start_ms').notNull().default(0),
    durationMs: integer('duration_ms'),
    sourceInMs: integer('source_in_ms'),
    sourceOutMs: integer('source_out_ms'),
    speed: doublePrecision('speed').notNull().default(1),
    volume: doublePrecision('volume').notNull().default(1),
    text: text('text'),
    style: jsonb('style'),
    position: jsonb('position'),
    /**
     * 引子,轨上出现真 clip 之后要回收 —— 用显式标记认它,不靠"起点 0 +
     * 时长 5000 + 镜头没版本"的形状猜测(那会误删真做的首镜)。
     */
    seedPlaceholder: boolean('seed_placeholder').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .$onUpdate(() => /* @__PURE__ */ new Date())
      .notNull(),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
  },
  (table) => [
    uniqueIndex('uq_director_clip_id_user').on(table.id, table.userId),
    foreignKey({
      name: 'fk_director_clip_story_user',
      columns: [table.storyId, table.userId],
      foreignColumns: [directorStory.id, directorStory.userId],
    }).onDelete('cascade'),
    index('idx_director_clip_track').on(table.trackId, table.sortOrder),
    index('idx_director_clip_story').on(table.storyId),
  ]
);

/**
 * Director 时间轴**轨道开关**(0077):gutter 上每轨那颗按钮的落库位。
 * 行是懒建的 —— 默认值(全开)是代码常量,用户真拨了某轨才 upsert 出
 * 那一行;老 story 一行不写。track_id 自带 story 前缀,全局唯一。
 */
export const directorTimelineTrack = table(
  'director_timeline_track',
  {
    id: text('id').primaryKey(),
    userId: text('user_id').notNull(),
    storyId: text('story_id').notNull(),
    trackId: text('track_id').notNull(),
    muted: boolean('muted').notNull().default(false),
    hidden: boolean('hidden').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .$onUpdate(() => /* @__PURE__ */ new Date())
      .notNull(),
  },
  (table) => [
    uniqueIndex('uq_director_timeline_track_track_id').on(table.trackId),
    foreignKey({
      name: 'fk_director_timeline_track_story_user',
      columns: [table.storyId, table.userId],
      foreignColumns: [directorStory.id, directorStory.userId],
    }).onDelete('cascade'),
    index('idx_director_timeline_track_story').on(table.storyId, table.userId),
  ]
);

/**
 * Director 导出任务(0060,P6):不走 kernel(导出免费),受理时把整个
 * 合成快照反规范化进行,platform-render worker 只读本行;单 story 单
 * 在途导出由部分唯一索引背书。
 */
export const directorExport = table(
  'director_export',
  {
    id: text('id').primaryKey(),
    userId: text('user_id').notNull(),
    storyId: text('story_id').notNull(),
    status: text('status').notNull().default('queued'),
    format: jsonb('format').notNull(),
    snapshot: jsonb('snapshot').notNull(),
    requestKey: text('request_key'),
    purpose: text('purpose').notNull().default('preview'),
    qualityReviewId: text('quality_review_id'),
    inputFingerprint: text('input_fingerprint'),
    outputKey: text('output_key'),
    error: text('error'),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .$onUpdate(() => /* @__PURE__ */ new Date())
      .notNull(),
  },
  (table) => [
    foreignKey({
      name: 'fk_director_export_story_user',
      columns: [table.storyId, table.userId],
      foreignColumns: [directorStory.id, directorStory.userId],
    }).onDelete('cascade'),
    uniqueIndex('uq_director_export_active')
      .on(table.storyId)
      .where(sql`${table.status} IN ('queued', 'running')`),
    index('idx_director_export_story').on(table.storyId, table.createdAt),
    uniqueIndex('uq_director_export_request').on(
      table.userId,
      table.storyId,
      table.requestKey
    ),
  ]
);

/** Director agent 事件日志(0057):聊天流即事件流,重放按 seq。 */
export const directorAgentEvent = table(
  'director_agent_event',
  {
    id: text('id').primaryKey(),
    userId: text('user_id').notNull(),
    sessionId: text('session_id').notNull(),
    seq: integer('seq').notNull(),
    messageId: text('message_id'),
    kind: text('kind').notNull(),
    payload: jsonb('payload'),
    rendered: boolean('rendered').notNull().default(false),
    /** 吃颗后悔药回退掉的事件(0145):读面与模型历史都跳过。 */
    rewoundAt: timestamp('rewound_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    foreignKey({
      name: 'fk_director_agent_event_session_user',
      columns: [table.sessionId, table.userId],
      foreignColumns: [directorAgentSession.id, directorAgentSession.userId],
    }).onDelete('cascade'),
    uniqueIndex('uq_director_agent_event_seq').on(table.sessionId, table.seq),
  ]
);

/**
 * story ↔ creative_entity 绑定(0062):编辑器右栏 Characters & World 的
 * 数据源。creative_entity 是用户级全局资产,这张连接表回答的是「这个故事
 * 用了哪些角色/场景/道具」。分组按 entity.kind,顺序按加入时间。
 */
export const directorStoryEntity = table(
  'director_story_entity',
  {
    id: text('id').primaryKey(),
    userId: text('user_id').notNull(),
    storyId: text('story_id').notNull(),
    entityId: text('entity_id').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    foreignKey({
      name: 'fk_director_story_entity_story_user',
      columns: [table.storyId, table.userId],
      foreignColumns: [directorStory.id, directorStory.userId],
    }).onDelete('cascade'),
    foreignKey({
      name: 'fk_director_story_entity_entity',
      columns: [table.entityId],
      foreignColumns: [creativeEntity.id],
    }).onDelete('cascade'),
    uniqueIndex('uq_director_story_entity').on(table.storyId, table.entityId),
    index('idx_director_story_entity_story').on(table.storyId, table.createdAt),
    /* 外键引用侧:creative_entity 硬删时按 entity_id 级联查。 */
    index('idx_director_story_entity_entity').on(table.entityId),
  ]
);

/**
 * 从全局资产库**导入**进故事素材池的那一类资源(0080)。
 *
 * 两池隔离(#450/#451/#452)之后库里的东西进不来,只能下载再传一遍;
 * story 池落一条新行、`source:'uploaded'`),这张表就是那条新行的落点。
 *
 * 三条不许被顺手优化掉的地方:
 * - **字节一份不复制**:只存 asset_id 指回 media_asset。`uq_media_asset_r2_key`
 *   全表唯一,复制字节必须造新 key,而上传件按 `(userId, md5)` 去重会让归属
 *   不是纯函数(media-asset.ts 头注)。
 * - **url/thumbnail/metadata 是导入那一刻的快照,不是缓存**(与
 *   `directorShotVersion` 同一条取舍):不 join media_asset,原件在库里被软隐藏
 *   /归档之后故事池里这一份照旧在 —— 那正是拷贝语义。改成现取 = 用户在资产库
 *   归档一张图,正在剪的片子里素材跟着消失。
 * - **唯一索引只对活行生效**:全量唯一会让「移出池子再加回来」变成永久拒收
 *   (冲突的是那条已软删的死行,DO NOTHING 之后点了没反应还不报错)。
 *
 * 本表**不挂镜头** —— 「入池但不挂镜头」正是 `shot-media.ts` 那个 `Unused` 档
 * 存在的理由;导入不许顺手 createShot(),凭空多一个镜头会改成片时长。
 */
export const directorStoryResource = table(
  'director_story_resource',
  {
    id: text('id').primaryKey(),
    userId: text('user_id').notNull(),
    storyId: text('story_id').notNull(),
    /** 全局库里的原件 id(media_asset.id)。 */
    assetId: text('asset_id').notNull(),
    /** 'image' | 'video' | 'audio';值域收口在契约层(DirectorResourceKind)。 */
    resourceType: text('resource_type').notNull(),
    resourceUrl: text('resource_url').notNull(),
    resourceThumbnailUrl: text('resource_thumbnail_url'),
    resourceMetadata: jsonb('resource_metadata'),
    source: text('source').notNull().default('uploaded'),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
  },
  (table) => [
    foreignKey({
      name: 'fk_director_story_resource_story_user',
      columns: [table.storyId, table.userId],
      foreignColumns: [directorStory.id, directorStory.userId],
    }).onDelete('cascade'),
    /*
     * media_asset 实际从不硬删(下架写的是 state),这条外键在这里的作用是
     * 挡住导入一个不存在的 asset_id;真被物理清掉时底层字节也没了,跟着消失
     * 是对的那一侧。
     */
    foreignKey({
      name: 'fk_director_story_resource_asset',
      columns: [table.assetId],
      foreignColumns: [mediaAsset.id],
    }).onDelete('cascade'),
    // 幂等键:一个 story 里一份原件至多一条**活**行(死行不参与,见头注)。
    uniqueIndex('uq_director_story_resource_live')
      .on(table.storyId, table.assetId)
      .where(sql`${table.deletedAt} IS NULL`),
    index('idx_director_story_resource_story')
      .on(table.storyId, table.userId, table.createdAt)
      .where(sql`${table.deletedAt} IS NULL`),
    /* 外键引用侧:media_asset 硬删时按 asset_id 级联查。 */
    index('idx_director_story_resource_asset').on(table.assetId),
  ]
);

/* ------------------------------------------------------------------ */
/* Agent Ori(/suite/chat)—— 0066。                                    */

/* 与 director_agent_* 是同形不同表:事件流那一层的代码共用            */
/* (contracts/agent-chat.ts + blocks/agent-chat/),行分开 —— Ori 的   */
/* 会话不挂 story、一个用户并存多条,放宽 0057 那三条约束的风险远大于  */
/* 复制两张 DDL(迁移头注有完整推导)。                                */
/* ------------------------------------------------------------------ */

/**
 * Ori 会话。title 由服务端在首条消息后自动起(session_title 事件),
 * 用户改过之后 title_source 翻 'user',自动起名不再覆盖。
 */
export const oriSession = table(
  'ori_session',
  {
    id: text('id').primaryKey(),
    userId: text('user_id').notNull(),
    title: text('title'),
    titleSource: text('title_source').notNull().default('agent'),
    status: text('status').notNull().default('active'),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    agentModel: text('agent_model').notNull(),
    autoMode: jsonb('auto_mode'),
    conversationSummary: text('conversation_summary'),
    scratchpad: jsonb('scratchpad'),
    lastSeq: integer('last_seq').notNull().default(0),
    lastActivityAt: timestamp('last_activity_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .$onUpdate(() => /* @__PURE__ */ new Date())
      .notNull(),
  },
  (table) => [
    uniqueIndex('uq_ori_session_id_user').on(table.id, table.userId),
    index('idx_ori_session_user_activity')
      .on(table.userId, table.lastActivityAt)
      .where(sql`${table.deletedAt} IS NULL`),
  ]
);

/** Ori 事件日志。顺序性靠 uq(session_id, seq) + session.last_seq 原子分配。 */
export const oriEvent = table(
  'ori_event',
  {
    id: text('id').primaryKey(),
    userId: text('user_id').notNull(),
    sessionId: text('session_id').notNull(),
    seq: integer('seq').notNull(),
    messageId: text('message_id'),
    kind: text('kind').notNull(),
    payload: jsonb('payload'),
    rendered: boolean('rendered').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    foreignKey({
      name: 'fk_ori_event_session_user',
      columns: [table.sessionId, table.userId],
      foreignColumns: [oriSession.id, oriSession.userId],
    }).onDelete('cascade'),
    uniqueIndex('uq_ori_event_seq').on(table.sessionId, table.seq),
    index('idx_ori_event_session_seq').on(table.sessionId, table.seq),
  ]
);

/**
 * 「这条会话产出了哪些作业」的归属标。
 *
 * uq(proposal_id) 让同一张确认卡被点两次不会双提交双扣;uq(job_id)(部分)
 * 让断线补账幂等;右栏「Current chat」作用域按 job_id 反查 media_asset,
 * 因此**不需要改 executor,也不需要给 media_asset_meta 加列**。
 */
export const oriGeneration = table(
  'ori_generation',
  {
    id: text('id').primaryKey(),
    userId: text('user_id').notNull(),
    sessionId: text('session_id').notNull(),
    messageId: text('message_id'),
    proposalId: text('proposal_id').notNull(),
    jobId: text('job_id'),
    formId: text('form_id').notNull(),
    toolSlug: text('tool_slug'),
    modelSlug: text('model_slug'),
    mediaType: text('media_type'),
    quotedCredits: integer('quoted_credits'),
    /**
     * 提案的表单值(0067)。只在服务端两个点之间流动:出卡时写,确认时读。
     *
     * 确认卡的 payload 刻意不带它 —— 让客户端回传表单值等于把「要提交什么」
     * 交给客户端:改个分辨率、改个张数,价照旧、单变贵,而报价是出卡那一刻
     * 算的。客户端能影响的只有「确不确认」与「它当时看到的价」。
     */
    formValues: jsonb('form_values'),
    state: text('state').notNull().default('proposed'),
    /**
     * Auto 模式的收尾簿记(0073):'pending' = 服务端自动下的单、agent 还
     * 没回来收尾;'done' = 收过尾;NULL = Ask 模式(人点确认)的行。
     * 接力那一棒按 `session_id + follow_up='pending'` 查还欠哪些单。
     */
    followUp: text('follow_up'),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .$onUpdate(() => /* @__PURE__ */ new Date())
      .notNull(),
  },
  (table) => [
    foreignKey({
      name: 'fk_ori_generation_session_user',
      columns: [table.sessionId, table.userId],
      foreignColumns: [oriSession.id, oriSession.userId],
    }).onDelete('cascade'),
    uniqueIndex('uq_ori_generation_proposal').on(table.proposalId),
    uniqueIndex('uq_ori_generation_job')
      .on(table.jobId)
      .where(sql`${table.jobId} IS NOT NULL`),
    index('idx_ori_generation_session').on(table.sessionId, table.createdAt),
  ]
);

/**
 * 社区 feed(0075):Director 首页 Inspirations 九段墙 + `/suite/director/feed/*`
 * 全量页的数据层。
 *
 * ## 为什么不复用 template 表
 *
 * `template`(0050)是**工具预设**:右侧资产库 Templates 胶囊按
 * (resource_type, tool) 查,Recreate 靠 origin_input 回填。它没有创作者、没有
 * 发布位、没有品类,而 feed 的三件核心恰好是这三样;更要命的是 `listTemplates`
 * 只按 resource_type + status 过滤 —— 往同一张表塞 feed 行,那些行会**直接漏进
 * 资产库的 Templates 胶囊**(同款前科:「激活恒为 null 的字段=同时改变所有
 * 消费方」)。所以另开两张表,与 template 只保留 `source_template_id` 一条
 * 溯源指针。
 *
 * ## 首批内容
 *
 * 「把自己的 Director 项目发布到灵感墙」这个位还没做,库里零 story。首批展示位
 * 由我们已镜像到自己 R2 的视频素材池(template.resource_type='video')选入,
 * `source='curated'`、无创作者。故事发布位上线后写 `source='story'` 的行,
 * 两种同池共存,读面不用改。
 */
export const communityCategory = table(
  'community_category',
  {
    id: text('id').primaryKey(),
    /** 'home' | 'director',词表在 shared/contracts/community.ts。 */
    surface: text('surface').notNull(),
    slug: text('slug').notNull(),
    label: text('label').notNull(),
    blurb: text('blurb').notNull().default(''),
    /** 胶囊图标键(前端 slug → 图标映射的兜底)。 */
    iconSlug: text('icon_slug'),
    sortOrder: integer('sort_order').notNull().default(0),
    /** NULL = 未上架:整条品类不出现在胶囊行,也不出 feed 页。 */
    publishedAt: timestamp('published_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .$onUpdate(() => /* @__PURE__ */ new Date())
      .notNull(),
  },
  (table) => [
    uniqueIndex('uq_community_category_surface_slug').on(
      table.surface,
      table.slug
    ),
    index('idx_community_category_list').on(table.surface, table.sortOrder),
  ]
);

export const communityPost = table(
  'community_post',
  {
    id: text('id').primaryKey(),
    surface: text('surface').notNull(),
    /** 'image' | 'video' | 'story'(词表 shared/contracts/community.ts)。 */
    postKind: text('post_kind').notNull(),
    categoryId: text('category_id')
      .notNull()
      .references(() => communityCategory.id, { onDelete: 'cascade' }),
    title: text('title').notNull().default(''),
    description: text('description').notNull().default(''),
    /** 'image' | 'video':决定卡上挂不挂悬停 `<video>`。 */
    contentType: text('content_type').notNull().default('video'),
    /*
     * 媒体只存 R2 键(与 template 同规矩:库里不存 URL)。宽高是 justified
     * 装箱的输入,缺了整行就排不进墙 —— 所以是 NOT NULL,不给默认值。
     */
    thumbnailR2Key: text('thumbnail_r2_key').notNull(),
    thumbnailWidth: integer('thumbnail_width').notNull(),
    thumbnailHeight: integer('thumbnail_height').notNull(),
    previewR2Key: text('preview_r2_key'),
    previewWidth: integer('preview_width'),
    previewHeight: integer('preview_height'),
    /** 「Direct this」灌进首页 composer 的提示词。 */
    seedPrompt: text('seed_prompt').notNull().default(''),
    /** 同上的参考图(公开 URL 数组;curated 行为空)。 */
    seedReferences: jsonb('seed_references')
      .$type<string[]>()
      .notNull()
      .default([]),
    /** 'curated'(编辑部从素材池选入) | 'story'(用户发布的 Director 故事)。 */
    source: text('source').notNull().default('curated'),
    /** curated 行的溯源指针;不建外键:模板下架不该连带删展示位。 */
    sourceTemplateId: text('source_template_id'),
    /** story 行的来源故事与作者(curated 行为 NULL —— 不伪造作者)。 */
    storyId: text('story_id'),
    creatorUserId: text('creator_user_id'),
    sortOrder: integer('sort_order').notNull().default(0),
    /** NULL = 未发布(草稿 / 已下架):不出 feed,也不计进 publishedPostCount。 */
    publishedAt: timestamp('published_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .$onUpdate(() => /* @__PURE__ */ new Date())
      .notNull(),
  },
  (table) => [
    /*
     * feed 主查询是 (surface, category_id) + 已发布,按 (sort_order desc, id desc)
     * 游标翻页 —— 部分索引把未发布行整个排除在外,索引里只有在架的那些。
     */
    index('idx_community_post_feed')
      .on(table.surface, table.categoryId, table.sortOrder, table.id)
      .where(sql`${table.publishedAt} IS NOT NULL`),
    index('idx_community_post_category').on(table.categoryId),
    /* 同一条模板只能选入一次 —— 重放迁移靠它幂等,不靠先查后插。 */
    uniqueIndex('uq_community_post_source_template')
      .on(table.sourceTemplateId)
      .where(sql`${table.sourceTemplateId} IS NOT NULL`),
    check(
      'ck_community_post_content_type',
      sql`${table.contentType} IN ('image', 'video')`
    ),
    check(
      'ck_community_post_source',
      sql`${table.source} IN ('curated', 'story')`
    ),
  ]
);

/** Durable production orchestration; media billing remains in job/reservation. */
export const directorCanvasDocument = table(
  'director_canvas_document',
  {
    storyId: text('story_id').primaryKey(),
    userId: text('user_id').notNull(),
    revision: integer('revision').notNull().default(1),
    document: jsonb('document').notNull(),
    // Keep counters for removed nodes so restoring an ID cannot reuse old input identity.
    inputs: jsonb('inputs').notNull(),
    commands: jsonb('commands').notNull().default({}),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    foreignKey({
      columns: [t.storyId, t.userId],
      foreignColumns: [directorStory.id, directorStory.userId],
    }).onDelete('cascade'),
  ]
);

/** Immutable submission receipts, not a second queue or credit ledger. */
export const directorCanvasExecution = table(
  'director_canvas_execution',
  {
    id: text('id').primaryKey(),
    storyId: text('story_id').notNull(),
    userId: text('user_id').notNull(),
    nodeId: text('node_id').notNull(),
    inputRevision: integer('input_revision').notNull(),
    requestKey: text('request_key').notNull(),
    inputHash: text('input_hash').notNull(),
    submission: jsonb('submission').notNull(),
    acceptanceState: text('acceptance_state').notNull().default('prepared'),
    jobId: text('job_id').references(() => job.id),
    error: text('error'),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    foreignKey({
      columns: [t.storyId, t.userId],
      foreignColumns: [directorStory.id, directorStory.userId],
    }).onDelete('cascade'),
    uniqueIndex('uq_canvas_execution_request').on(
      t.storyId,
      t.nodeId,
      t.requestKey
    ),
    uniqueIndex('uq_canvas_execution_job').on(t.jobId),
    index('idx_canvas_execution_story').on(t.storyId, t.createdAt),
  ]
);

export const directorProductionRun = table(
  'director_production_run',
  {
    id: text('id').primaryKey(),
    userId: text('user_id').notNull(),
    storyId: text('story_id').notNull(),
    billingOwnerType: text('billing_owner_type').notNull(),
    billingOwnerId: text('billing_owner_id').notNull(),
    requestKey: text('request_key').notNull(),
    requestHash: text('request_hash').notNull(),
    settings: jsonb('settings').notNull(),
    status: text('status').notNull().default('running'),
    budgetLimit: integer('budget_limit').notNull(),
    committedCredits: integer('committed_credits').notNull().default(0),
    lastSeq: integer('last_seq').notNull().default(0),
    generation: integer('generation').notNull().default(0),
    leaseUntil: timestamp('lease_until', { withTimezone: true }),
    nextWakeAt: timestamp('next_wake_at', { withTimezone: true }),
    error: text('error'),
    cancelRequestedAt: timestamp('cancel_requested_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex('uq_production_request').on(t.userId, t.storyId, t.requestKey),
    uniqueIndex('uq_production_active_story')
      .on(t.storyId)
      .where(sql`${t.status} in ('running','waiting_review','paused')`),
    uniqueIndex('uq_production_id_user').on(t.id, t.userId),
    foreignKey({
      columns: [t.storyId, t.userId],
      foreignColumns: [directorStory.id, directorStory.userId],
    }).onDelete('cascade'),
    index('idx_production_wake').on(t.status, t.nextWakeAt),
  ]
);
export const directorProductionStep = table(
  'director_production_step',
  {
    id: text('id').primaryKey(),
    runId: text('run_id')
      .notNull()
      .references(() => directorProductionRun.id, { onDelete: 'cascade' }),
    shotId: text('shot_id').references(() => directorShot.id),
    shotSpecRevisionId: text('shot_spec_revision_id'),
    subjectType: text('subject_type').notNull().default('shot'),
    subjectId: text('subject_id').notNull().default(''),
    subjectRevision: text('subject_revision').notNull().default(''),
    output: jsonb('output'),
    supersedesStepId: text('supersedes_step_id'),
    stage: text('stage').notNull(),
    candidateNo: integer('candidate_no').notNull().default(1),
    status: text('status').notNull().default('pending'),
    input: jsonb('input').notNull(),
    inputHash: text('input_hash').notNull(),
    jobId: text('job_id').references(() => job.id),
    resultVersionId: text('result_version_id'),
    error: text('error'),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex('uq_production_step_identity').on(
      t.runId,
      t.subjectType,
      t.subjectId,
      t.stage,
      t.candidateNo
    ),
    uniqueIndex('uq_production_step_job').on(t.jobId),
    index('idx_production_step_run').on(t.runId, t.status),
  ]
);
export const directorDialogueDocument = table(
  'director_dialogue_document',
  {
    storyId: text('story_id').primaryKey(),
    userId: text('user_id').notNull(),
    revision: integer('revision').notNull().default(0),
    lines: jsonb('lines').notNull().default([]),
  },
  (t) => [
    foreignKey({
      columns: [t.storyId, t.userId],
      foreignColumns: [directorStory.id, directorStory.userId],
    }).onDelete('cascade'),
  ]
);

export const directorDialogueRevision = table(
  'director_dialogue_revision',
  {
    id: text('id').primaryKey(),
    storyId: text('story_id').notNull(),
    userId: text('user_id').notNull(),
    lineId: text('line_id').notNull(),
    revision: integer('revision').notNull(),
    snapshot: jsonb('snapshot').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    foreignKey({
      columns: [t.storyId, t.userId],
      foreignColumns: [directorStory.id, directorStory.userId],
    }).onDelete('cascade'),
    uniqueIndex('uq_dialogue_line_revision').on(
      t.storyId,
      t.lineId,
      t.revision
    ),
  ]
);

export const directorQualityReview = table(
  'director_quality_review',
  {
    id: text('id').primaryKey(),
    userId: text('user_id').notNull(),
    storyId: text('story_id').notNull(),
    subjectType: text('subject_type').notNull(),
    subjectId: text('subject_id').notNull(),
    inputFingerprint: text('input_fingerprint').notNull(),
    status: text('status').notNull(),
    payload: jsonb('payload').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    foreignKey({
      columns: [t.storyId, t.userId],
      foreignColumns: [directorStory.id, directorStory.userId],
    }).onDelete('cascade'),
    index('idx_quality_subject').on(
      t.storyId,
      t.subjectType,
      t.subjectId,
      t.createdAt
    ),
  ]
);
export const directorProductionDependency = table(
  'director_production_dependency',
  {
    upstreamId: text('upstream_id')
      .notNull()
      .references(() => directorProductionStep.id, { onDelete: 'cascade' }),
    downstreamId: text('downstream_id')
      .notNull()
      .references(() => directorProductionStep.id, { onDelete: 'cascade' }),
    outputSlot: text('output_slot').notNull(),
  },
  (t) => [primaryKey({ columns: [t.upstreamId, t.downstreamId] })]
);
export const directorProductionEvent = table(
  'director_production_event',
  {
    runId: text('run_id')
      .notNull()
      .references(() => directorProductionRun.id, { onDelete: 'cascade' }),
    seq: integer('seq').notNull(),
    kind: text('kind').notNull(),
    payload: jsonb('payload').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.runId, t.seq] })]
);

/** Frozen whole-episode preparation; paid work still belongs to existing jobs/runs. */
export const directorEpisodePreparation = table(
  'director_episode_preparation',
  {
    id: text('id').primaryKey(),
    userId: text('user_id').notNull(),
    storyId: text('story_id').notNull().unique(),
    inputHash: text('input_hash').notNull(),
    manifest: jsonb('manifest').notNull(),
    state: text('state').notNull().default('preparing'),
    progress: jsonb('progress').notNull().default({}),
    budgetStartedAt: timestamp('budget_started_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    leaseToken: text('lease_token'),
    leaseUntil: timestamp('lease_until', { withTimezone: true }),
    runId: text('run_id'),
    error: text('error'),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (table) => [
    foreignKey({
      name: 'fk_episode_preparation_story_user',
      columns: [table.storyId, table.userId],
      foreignColumns: [directorStory.id, directorStory.userId],
    }).onDelete('cascade'),
  ]
);
