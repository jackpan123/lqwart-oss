import { respData, respErr } from '@/shared/lib/resp';
import {
  mark,
  record,
  runWithTiming,
  withServerTiming,
} from '@/shared/lib/server-timing';
import { getPublicConfigs } from '@/shared/models/config';

async function readConfigs() {
  try {
    const configs = await mark('configs', () => getPublicConfigs());

    return respData(configs);
  } catch (e: any) {
    console.log('get configs failed', e);
    return respErr(e.message);
  }
}

export async function POST(_req: Request) {
  return runWithTiming(async () => {
    const start = performance.now();
    const response = await readConfigs();
    record('total', performance.now() - start);
    return withServerTiming(response);
  });
}
