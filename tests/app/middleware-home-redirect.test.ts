import { describe, expect, it } from 'vitest';

import { middleware } from '@/middleware';

const SESSION_COOKIE = '__Secure-better-auth.session_token=abc.def';

async function get(path: string, { signedIn }: { signedIn: boolean }) {
  const { NextRequest } = await import('next/server');
  const request = new NextRequest(new URL(path, 'https://example.com'), {
    headers: signedIn ? { cookie: SESSION_COOKIE } : {},
  });
  return middleware(request);
}

describe('已登录访问首页自动进工作台', () => {
  it('带会话访问 / 跳到 /home', async () => {
    const res = await get('/', { signedIn: true });

    expect(res.status).toBe(307);
    expect(new URL(res.headers.get('location')!).pathname).toBe('/home');
  });

  it('带会话访问带语言前缀的首页 /zh 跳到 /zh/home', async () => {
    const res = await get('/zh', { signedIn: true });

    expect(res.status).toBe(307);
    expect(new URL(res.headers.get('location')!).pathname).toBe('/zh/home');
  });

  it('匿名访问 / 仍然直出营销首页', async () => {
    const res = await get('/', { signedIn: false });

    expect(res.status).not.toBe(307);
    expect(res.headers.get('location')).toBeNull();
  });

  it('跳转不是永久跳转,且绝不进任何缓存', async () => {
    // 301/308 会被浏览器永久钉住:登出后访问 / 仍被弹去 /home,
    const res = await get('/', { signedIn: true });

    expect([301, 308]).not.toContain(res.status);
    expect(res.headers.get('cache-control')).toMatch(/no-store/);
  });

  it('只管首页:带会话访问 /pricing 不被弹走', async () => {
    const res = await get('/pricing', { signedIn: true });

    expect(res.headers.get('location')).toBeNull();
  });

  it('/home 自己不再跳转(否则就是死循环)', async () => {
    const res = await get('/home', { signedIn: true });

    expect(res.headers.get('location')).toBeNull();
  });
});
