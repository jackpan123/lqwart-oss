#!/usr/bin/env node
/**
 * Run a command with variables loaded from an env file (via dotenv-cli).
 *
 *   tsx scripts/with-env.ts [--env <file> | --env=<file>] <command> [args...]
 *
 * File selection, first match wins: the --env flag, $ENV_FILE,
 * `.env.<NODE_ENV>` when NODE_ENV is set, then `.env`.
 */
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';

function takeEnvFlag(argv: string[]): { file?: string; rest: string[] } {
  const rest: string[] = [];
  let file: string | undefined;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--env') {
      file = argv[++i];
      if (!file) fail('--env needs a file name, e.g. --env .env.production');
    } else if (arg.startsWith('--env=')) {
      file = arg.slice('--env='.length);
      if (!file) fail('--env= needs a file name, e.g. --env=.env.production');
    } else {
      rest.push(arg);
    }
  }
  return { file, rest };
}

function fail(message: string): never {
  console.error(`with-env: ${message}`);
  process.exit(1);
}

const { file: flagFile, rest } = takeEnvFlag(process.argv.slice(2));
if (rest.length === 0) fail('no command given');

const candidates = [
  flagFile,
  process.env.ENV_FILE,
  process.env.NODE_ENV ? `.env.${process.env.NODE_ENV}` : undefined,
  '.env',
].filter((f): f is string => Boolean(f));
const envFile = flagFile ?? candidates.find((f) => existsSync(f)) ?? '.env';

console.log(`with-env: loading ${envFile}`);
const result = spawnSync('dotenv', ['-e', envFile, '--', ...rest], {
  stdio: 'inherit',
  shell: process.platform === 'win32',
});
process.exit(result.status ?? 1);
