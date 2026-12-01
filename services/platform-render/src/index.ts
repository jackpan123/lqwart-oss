/**
 * platform-render —— Director 导出渲染服务(P6,ADR 0005 拓扑内的第三个
 * Cloud Run 面)。独立于 platform-executor:ffmpeg 把镜像撑大、把 CPU 吃
 * 满,塞进 min=0 高频冷启的主生成面会放大它的冷启并互相抢核(摸底结论);
 * 本服务 --cpu=2 --concurrency=1,一实例一渲染。
 *
 * min-instances=0 契约同 executor:接 Cloud Tasks OIDC 推送,请求结束即
 * 可回收,进程内无轮询无后台尾巴。env 缺失一律降级不 crash。
 */
import { spawn } from 'node:child_process';
import { readFile, unlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';

import { serve } from '@hono/node-server';

import {
  createKernelDbHandle,
  executorDsnFromEnv,
  type KernelDbHandle,
} from '../../shared/db';
import { portFromEnv } from '../../shared/env';
import { log } from '../../shared/logger';
import { lazyMediaStore, mediaConfiguredFromEnv } from '../../shared/r2';
import { fsMediaStoreFromEnv } from '../../shared/r2-fs';
import { createRenderApp } from './app';
import type { CommandResult } from './render';

const SERVICE = 'platform-render';

const dsn = executorDsnFromEnv();
const handle: KernelDbHandle | null = dsn
  ? createKernelDbHandle(dsn, {
      onError: (err) =>
        log.error('pg pool error', { service: SERVICE, err: String(err) }),
    })
  : null;
if (!handle) {
  log.warn('DATABASE_URL not configured — render endpoint answers 503', {
    service: SERVICE,
  });
}

/** 真 spawn:stdout 全收(ffprobe 要读),stderr 只留尾 4KB(诊断够用)。 */
function runCommand(
  command: string,
  args: string[],
  timeoutMs: number
): Promise<CommandResult> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderrTail = '';
    let settled = false;
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        child.kill('SIGKILL');
        reject(new Error(`${command} timed out after ${timeoutMs}ms`));
      }
    }, timeoutMs);
    child.stdout.on('data', (chunk: Buffer) => {
      stdout += chunk.toString('utf8');
      if (stdout.length > 64_000) stdout = stdout.slice(-64_000);
    });
    child.stderr.on('data', (chunk: Buffer) => {
      stderrTail += chunk.toString('utf8');
      if (stderrTail.length > 4_000) stderrTail = stderrTail.slice(-4_000);
    });
    child.on('error', (err) => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        reject(err);
      }
    });
    child.on('close', (code) => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        resolve({ code, stdout, stderrTail });
      }
    });
  });
}

const fsMode = process.env.MEDIA_STORE_MODE === 'fs';
const app = createRenderApp({
  db: handle?.db ?? null,
  media: fsMode ? fsMediaStoreFromEnv() : lazyMediaStore(),
  mediaReady: fsMode || mediaConfiguredFromEnv(),
  run: runCommand,
  tmpDir: tmpdir(),
  readFile: (path) => readFile(path),
  removeFile: (path) => unlink(path),
});

const port = portFromEnv();

const server = serve(
  { fetch: app.fetch, port, hostname: '0.0.0.0' },
  (info) => {
    log.info('platform-render listening', { service: SERVICE, port: info.port });
  }
);

let shuttingDown = false;
async function shutdown(signal: string): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  log.info('shutdown begin', { service: SERVICE, signal });
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await handle?.close().catch(() => undefined);
  log.info('shutdown complete', { service: SERVICE });
  process.exit(0);
}
process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));
