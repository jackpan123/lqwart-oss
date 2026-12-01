/**
 * manifest → registry 三表 seed(蓝图 05-13 B.8/B.9 T1,AC5 单一源)。
 *
 * 职能:① 从 WorkflowManifest.registry 节生成 idempotent seed SQL(格式与
 * ② 从既有迁移 SQL 提取同 id 行做一致性比对——迁移里已 seed 的行与 manifest
 * 冲突 → CI 红;迁移里还没有该行(资产先合、上架迁移后发)→ skip,不判红。
 *
 * license 过渡承载(B.5/B.8):schema 无一等 license 列(openIssue #1),
 * 非 allowed 声明落 route.constraints.license(JSON),regions 并集落
 * constraints.geoBlock。卷12-02 迁一等列时本生成器同步改。
 */
import type {
  DepModel,
  DepNode,
  WorkflowManifest,
} from '@/shared/contracts/workflow-manifest';

export interface SeedRows {
  canonicalModel: {
    id: string;
    family: string;
    displayName: string;
    mediaType: string;
    capabilities: Record<string, boolean>;
    status: string;
  };
  route: {
    id: string;
    canonicalModelId: string;
    providerSlug: string;
    providerModelId: string;
    priority: number;
    enabled: boolean;
    constraints: RouteConstraints | null;
  };
  price: {
    id: string;
    canonicalModelId: string;
    credits: number;
    unit: string;
    unitCostUsdEst: number;
    effectiveAtMs: number;
  };
}

export interface RouteConstraints {
  license?: {
    id: string;
    commercialUse: string;
    condition?: string;
    surfacedAt?: string;
  };
  geoBlock?: string[];
}

const STRICTNESS: Record<string, number> = {
  allowed: 0,
  conditional: 1,
  'region-restricted': 2,
  'review-required': 3,
  forbidden: 4,
};

/** 依赖里最严的非 allowed 声明 → constraints.license;regions 并集 → geoBlock。 */
export function deriveRouteConstraints(
  m: WorkflowManifest
): RouteConstraints | null {
  const deps: (DepModel | DepNode)[] = [
    ...m.dependencies.models,
    ...m.dependencies.customNodes,
  ];
  const strictest = deps
    .filter((d) => d.commercialUse !== 'allowed')
    .sort((a, b) => STRICTNESS[b.commercialUse] - STRICTNESS[a.commercialUse])[0];
  const geoBlock = [
    ...new Set(deps.flatMap((d) => d.regions ?? [])),
  ].sort();

  if (!strictest && geoBlock.length === 0) return null;
  const constraints: RouteConstraints = {};
  if (strictest) {
    constraints.license = {
      id: strictest.license,
      commercialUse: strictest.commercialUse,
      ...(strictest.condition ? { condition: strictest.condition } : {}),
      ...(strictest.surfacedAt ? { surfacedAt: strictest.surfacedAt } : {}),
    };
  }
  if (geoBlock.length > 0) constraints.geoBlock = geoBlock;
  return constraints;
}

export function manifestToSeedRows(m: WorkflowManifest): SeedRows {
  const reg = m.registry;
  if (!reg) {
    throw new Error(
      `manifest ${m.slug} 缺 registry 节——seed 生成要求上架决策字段齐备(AC5)`
    );
  }
  return {
    canonicalModel: {
      id: m.canonicalModelId,
      family: reg.family,
      displayName: reg.displayName,
      mediaType: m.mediaType,
      capabilities: reg.capabilities,
      status: 'live',
    },
    route: {
      id: `modal:${m.slug}`,
      canonicalModelId: m.canonicalModelId,
      providerSlug: 'modal',
      providerModelId: m.slug,
      priority: reg.priority,
      enabled: reg.enabled,
      constraints: deriveRouteConstraints(m),
    },
    price: {
      id: reg.pricing.priceVersionId,
      canonicalModelId: m.canonicalModelId,
      credits: reg.pricing.credits,
      unit: reg.pricing.unit,
      unitCostUsdEst: reg.pricing.unitCostUsdEst,
      effectiveAtMs: reg.pricing.effectiveAtMs,
    },
  };
}

const q = (s: string) => `'${s.replace(/'/g, "''")}'`;
const qJson = (v: unknown) => q(JSON.stringify(v));

/** 生成与 0009 先例同构的迁移 SQL 片段(幂等,可直接落 migrations_postgres)。 */
export function seedRowsToSql(rows: SeedRows): string {
  const { canonicalModel: cm, route: rt, price: pr } = rows;
  const routeCols = [
    'id',
    'canonical_model_id',
    'provider_slug',
    'provider_model_id',
    'priority',
    'enabled',
    ...(rt.constraints ? ['constraints'] : []),
  ].join(', ');
  const routeVals = [
    q(rt.id),
    q(rt.canonicalModelId),
    q(rt.providerSlug),
    q(rt.providerModelId),
    String(rt.priority),
    String(rt.enabled),
    ...(rt.constraints ? [qJson(rt.constraints)] : []),
  ].join(', ');

  return [
    `INSERT INTO canonical_model (id, family, display_name, media_type, capabilities, status) VALUES`,
    `  (${q(cm.id)}, ${q(cm.family)}, ${q(cm.displayName)}, ${q(cm.mediaType)}, ${qJson(cm.capabilities)}, ${q(cm.status)})`,
    `ON CONFLICT DO NOTHING;`,
    `--> statement-breakpoint`,
    `INSERT INTO model_provider_route (${routeCols}) VALUES`,
    `  (${routeVals})`,
    `ON CONFLICT DO NOTHING;`,
    `--> statement-breakpoint`,
    `INSERT INTO model_price (id, canonical_model_id, credits, unit, unit_cost_usd_est, effective_at) VALUES`,
    `  (${q(pr.id)}, ${q(pr.canonicalModelId)}, ${pr.credits}, ${q(pr.unit)}, ${pr.unitCostUsdEst}, to_timestamp(${pr.effectiveAtMs} / 1000.0))`,
    `ON CONFLICT DO NOTHING;`,
    ``,
  ].join('\n');
}

// —— 迁移一致性(AC5):提取器只针对本仓 seed 约定格式(INSERT ... VALUES
// 元组 + ON CONFLICT),不是通用 SQL 解析——手写偏离该格式的 seed 不受检,
// 靠 review 纪律兜底。——

interface ExtractedRow {
  table: string;
  cols: string[];
  vals: string[];
}

/** 顶层逗号拆分(单引号内逗号/括号不拆,'' 转义)。 */
function splitTuple(tuple: string): string[] {
  const out: string[] = [];
  let cur = '';
  let depth = 0;
  let inStr = false;
  for (let i = 0; i < tuple.length; i++) {
    const ch = tuple[i];
    if (inStr) {
      cur += ch;
      if (ch === "'") {
        if (tuple[i + 1] === "'") {
          cur += "'";
          i++;
        } else {
          inStr = false;
        }
      }
      continue;
    }
    if (ch === "'") {
      inStr = true;
      cur += ch;
    } else if (ch === '(') {
      depth++;
      cur += ch;
    } else if (ch === ')') {
      depth--;
      cur += ch;
    } else if (ch === ',' && depth === 0) {
      out.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

/** 顶层括号元组提取:VALUES (..), (..) → 每元组一条。 */
function splitTuples(valuesBlock: string): string[] {
  const tuples: string[] = [];
  let depth = 0;
  let inStr = false;
  let start = -1;
  for (let i = 0; i < valuesBlock.length; i++) {
    const ch = valuesBlock[i];
    if (inStr) {
      if (ch === "'") {
        if (valuesBlock[i + 1] === "'") i++;
        else inStr = false;
      }
      continue;
    }
    if (ch === "'") inStr = true;
    else if (ch === '(') {
      if (depth === 0) start = i + 1;
      depth++;
    } else if (ch === ')') {
      depth--;
      if (depth === 0 && start >= 0) {
        tuples.push(valuesBlock.slice(start, i));
        start = -1;
      }
    }
  }
  return tuples;
}

const SEED_TABLES = ['canonical_model', 'model_provider_route', 'model_price'];

/** 审计/时间戳列:seed 语义之外,反向漂移检查跳过。 */
const AUDIT_COLS = new Set(['created_at', 'updated_at']);

export function extractSeededRows(sqlText: string): ExtractedRow[] {
  const rows: ExtractedRow[] = [];
  const re =
    /INSERT INTO (canonical_model|model_provider_route|model_price)\s*\(([^)]*)\)\s*VALUES\s*([\s\S]*?)ON CONFLICT/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(sqlText)) !== null) {
    const table = m[1].toLowerCase();
    if (!SEED_TABLES.includes(table)) continue;
    const cols = m[2].split(',').map((c) => c.trim().toLowerCase());
    for (const tuple of splitTuples(m[3])) {
      rows.push({ table, cols, vals: splitTuple(tuple) });
    }
  }
  return rows;
}

const unquote = (v: string): string | null => {
  const s = v.trim();
  if (/^'[\s\S]*'$/.test(s)) return s.slice(1, -1).replace(/''/g, "'");
  return null;
};

/** SQL 字面量与期望值比对:字符串/数值/布尔直等,JSON 深比,to_timestamp 提 ms。 */
function sqlValueEquals(sqlVal: string, expected: unknown): boolean {
  const s = sqlVal.trim();
  if (typeof expected === 'object' && expected !== null) {
    const str = unquote(s);
    if (str === null) return false;
    try {
      return JSON.stringify(sortKeys(JSON.parse(str))) ===
        JSON.stringify(sortKeys(expected));
    } catch {
      return false;
    }
  }
  if (typeof expected === 'boolean') return s.toLowerCase() === String(expected);
  if (typeof expected === 'number') {
    const ts = s.match(/to_timestamp\(\s*(\d+)\s*\/\s*1000(\.0)?\s*\)/i);
    if (ts) return Number(ts[1]) === expected;
    return Number(s) === expected;
  }
  return unquote(s) === String(expected);
}

function sortKeys(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(sortKeys);
  if (typeof v === 'object' && v !== null) {
    return Object.fromEntries(
      Object.entries(v as Record<string, unknown>)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([k, val]) => [k, sortKeys(val)])
    );
  }
  return v;
}

export interface ConsistencyResult {
  ok: boolean;
  /** 迁移中找到并通过比对的行 id。 */
  matched: string[];
  /** 迁移中尚无对应行的 id(未上架,合法跳过)。 */
  missing: string[];
  conflicts: string[];
}

/**
 * conflict;不存在 → missing(资产先合、迁移后发的正常态)。
 */
export function checkManifestMigrationConsistency(
  m: WorkflowManifest,
  migrationSqls: string[]
): ConsistencyResult {
  const rows = manifestToSeedRows(m);
  const extracted = migrationSqls.flatMap(extractSeededRows);

  const expectations: {
    table: string;
    id: string;
    fields: Record<string, unknown>;
  }[] = [
    {
      table: 'canonical_model',
      id: rows.canonicalModel.id,
      fields: {
        id: rows.canonicalModel.id,
        family: rows.canonicalModel.family,
        display_name: rows.canonicalModel.displayName,
        media_type: rows.canonicalModel.mediaType,
        capabilities: rows.canonicalModel.capabilities,
        status: rows.canonicalModel.status,
      },
    },
    {
      table: 'model_provider_route',
      id: rows.route.id,
      fields: {
        id: rows.route.id,
        canonical_model_id: rows.route.canonicalModelId,
        provider_slug: rows.route.providerSlug,
        provider_model_id: rows.route.providerModelId,
        priority: rows.route.priority,
        enabled: rows.route.enabled,
        ...(rows.route.constraints
          ? { constraints: rows.route.constraints }
          : {}),
      },
    },
    {
      table: 'model_price',
      id: rows.price.id,
      fields: {
        id: rows.price.id,
        canonical_model_id: rows.price.canonicalModelId,
        credits: rows.price.credits,
        unit: rows.price.unit,
        unit_cost_usd_est: rows.price.unitCostUsdEst,
        effective_at: rows.price.effectiveAtMs,
      },
    },
  ];

  const matched: string[] = [];
  const missing: string[] = [];
  const conflicts: string[] = [];

  for (const exp of expectations) {
    const found = extracted.filter((r) => {
      if (r.table !== exp.table) return false;
      const idIdx = r.cols.indexOf('id');
      return idIdx >= 0 && unquote(r.vals[idIdx]) === exp.id;
    });
    if (found.length === 0) {
      missing.push(`${exp.table}:${exp.id}`);
      continue;
    }
    let rowOk = true;
    for (const row of found) {
      for (const [col, expectedVal] of Object.entries(exp.fields)) {
        const idx = row.cols.indexOf(col);
        if (idx < 0) {
          rowOk = false;
          conflicts.push(
            `${exp.table}:${exp.id} 迁移行缺列 ${col}(manifest 期望 ${JSON.stringify(expectedVal)})`
          );
          continue;
        }
        if (!sqlValueEquals(row.vals[idx], expectedVal)) {
          rowOk = false;
          conflicts.push(
            `${exp.table}:${exp.id}.${col} 迁移值 ${row.vals[idx]} ≠ manifest 派生 ${JSON.stringify(expectedVal)}`
          );
        }
      }
      // 反向检查(review 修正):迁移行里存在但 manifest 已不声明的语义列
      // 同样是漂移——典型是依赖改回 allowed 后 constraints(license/geoBlock
      // 合规数据)在迁移里陈旧残留。时间戳类审计列不参与。
      for (const col of row.cols) {
        if (col in exp.fields) continue;
        if (AUDIT_COLS.has(col)) continue;
        rowOk = false;
        conflicts.push(
          `${exp.table}:${exp.id} 迁移行含 manifest 未声明的列 ${col}(陈旧残留?两侧任一漂移都判红)`
        );
      }
    }
    if (rowOk) matched.push(`${exp.table}:${exp.id}`);
  }

  return { ok: conflicts.length === 0, matched, missing, conflicts };
}
