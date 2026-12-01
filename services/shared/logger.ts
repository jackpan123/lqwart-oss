/**
 * 结构化 JSON 日志(W1 B 轨,ADR 0003 §2.1)。
 *
 * Cloud Run 把 stdout/stderr 的每一行按 JSON 解析进 Cloud Logging,
 * 识别 `severity` 字段做日志分级;`ts`/`level`/`msg` 供本地 grep 与测试断言。
 * 刻意不引日志库 —— 十几行满足双服务骨架所需,W1-D 移植业务逻辑时直接复用。
 */

type LogFields = Record<string, unknown>;

type Level = 'debug' | 'info' | 'warn' | 'error';

function emit(level: Level, msg: string, fields?: LogFields): void {
  const line = JSON.stringify({
    ts: new Date().toISOString(),
    level,
    severity: level.toUpperCase(), // Cloud Logging 分级依据
    msg,
    ...fields,
  });
  if (level === 'error') console.error(line);
  else console.log(line);
}

export const log = {
  debug: (msg: string, fields?: LogFields) => emit('debug', msg, fields),
  info: (msg: string, fields?: LogFields) => emit('info', msg, fields),
  warn: (msg: string, fields?: LogFields) => emit('warn', msg, fields),
  error: (msg: string, fields?: LogFields) => emit('error', msg, fields),
};
