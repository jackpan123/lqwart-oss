// @vitest-environment happy-dom
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { studioRequestKey } from '@/shared/blocks/studio/studio-request-key';
import { useStudioCanvas } from '@/shared/blocks/studio/use-studio-canvas';
import type { CanvasSnapshot } from '@/shared/contracts/director-canvas';

const response = (data: unknown) =>
  new Response(JSON.stringify({ success: true, data }), { status: 200 });
const snapshot = (): CanvasSnapshot => ({
  revision: 1,
  executions: [],
  inputs: {},
  document: {
    schemaVersion: 1,
    groups: [],
    edges: [],
    viewport: { x: 0, y: 0, zoom: 1 },
    nodes: [
      {
        id: 'node-a',
        type: 'asset',
        ref: null,
        inputRevision: 1,
        position: { x: 20, y: 30 },
        data: { mediaKind: 'image' },
      },
    ],
  },
});
let server: CanvasSnapshot;
let requests: { url: string; body?: any; method: string }[];
let handle: (url: string, init?: RequestInit) => Promise<Response>;
beforeEach(() => {
  server = snapshot();
  requests = [];
  sessionStorage.clear();
  handle = async (_url, init) => {
    if (init?.method === 'PATCH') {
      const body = JSON.parse(String(init.body));
      server = {
        ...server,
        revision: server.revision + 1,
        document: body.document,
      };
    }
    return response(server);
  };
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      requests.push({
        url,
        method: init?.method ?? 'GET',
        body: init?.body ? JSON.parse(String(init.body)) : undefined,
      });
      return handle(url, init);
    })
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it('persists movement and viewport without executing a job or changing input identity', async () => {
  const { result } = renderHook(() => useStudioCanvas('story', true));
  await waitFor(() => expect(result.current.document).not.toBeNull());
  act(() =>
    result.current.update((doc) => ({
      ...doc,
      viewport: { x: 14, y: 18, zoom: 0.8 },
      nodes: doc.nodes.map((node) => ({
        ...node,
        position: { x: 300, y: 500 },
      })),
    }))
  );
  await act(() => result.current.save());
  expect(server.document.nodes[0]).toMatchObject({
    id: 'node-a',
    inputRevision: 1,
    position: { x: 300, y: 500 },
  });
  expect(server.document.viewport).toEqual({ x: 14, y: 18, zoom: 0.8 });
  expect(requests.filter((item) => item.method !== 'GET')).toHaveLength(1);
  expect(
    requests.find((item) => item.method === 'PATCH')?.body.expectedRevision
  ).toBe(1);
  expect(result.current.dirty).toBe(false);
});

it('preserves a conflicting local draft across reads and discards it only on explicit recovery', async () => {
  const { result } = renderHook(() => useStudioCanvas('story', true));
  await waitFor(() => expect(result.current.snapshot).not.toBeNull());
  act(() =>
    result.current.update((doc) => ({
      ...doc,
      viewport: { x: 99, y: 1, zoom: 1 },
    }))
  );
  handle = async (_url, init) =>
    init?.method === 'PATCH'
      ? new Response(
          JSON.stringify({
            success: false,
            error: { message: 'Canvas changed in another window' },
          }),
          { status: 409 }
        )
      : response({ ...server, revision: 7 });
  await act(async () => {
    await expect(result.current.save()).rejects.toThrow('another window');
  });
  await act(() => result.current.reload());
  expect(result.current.document?.viewport.x).toBe(99);
  expect(result.current.conflict).toBe(true);
  expect(result.current.snapshot?.revision).toBe(1);
  await act(() => result.current.reload(true));
  expect(result.current.document?.viewport.x).toBe(0);
  expect(result.current.snapshot?.revision).toBe(7);
  expect(result.current.conflict).toBe(false);
});

it('does not erase changes typed while a save is in flight', async () => {
  const { result } = renderHook(() => useStudioCanvas('story', true));
  await waitFor(() => expect(result.current.document).not.toBeNull());
  let release!: (value: Response) => void;
  handle = async (_url, init) =>
    init?.method === 'PATCH'
      ? new Promise((resolve) => {
          release = resolve;
        })
      : response(server);
  act(() =>
    result.current.update((doc) => ({
      ...doc,
      viewport: { x: 10, y: 0, zoom: 1 },
    }))
  );
  let save!: Promise<CanvasSnapshot>;
  act(() => {
    save = result.current.save();
  });
  act(() =>
    result.current.update((doc) => ({
      ...doc,
      viewport: { x: 25, y: 0, zoom: 1 },
    }))
  );
  await act(async () => {
    release(
      response({
        ...server,
        revision: 2,
        document: { ...server.document, viewport: { x: 10, y: 0, zoom: 1 } },
      })
    );
    await save;
  });
  expect(result.current.document?.viewport.x).toBe(25);
  expect(result.current.dirty).toBe(true);
  expect(result.current.snapshot?.revision).toBe(2);
});

it('saves the real form before execution and reuses the same request key after an unknown response', async () => {
  const { result } = renderHook(() => useStudioCanvas('story', true));
  await waitFor(() => expect(result.current.document).not.toBeNull());
  let attempts = 0;
  handle = async (url, init) => {
    if (init?.method === 'PATCH') {
      const body = JSON.parse(String(init.body));
      server = {
        ...server,
        revision: server.revision + 1,
        document: {
          ...body.document,
          nodes: body.document.nodes.map((node: any) => ({
            ...node,
            inputRevision: 4,
          })),
        },
      };
    }
    if (url.endsWith('/execute')) {
      attempts += 1;
      if (attempts === 1) throw new Error('Failed to fetch');
      return response({
        jobId: 'job-a',
        nodeId: 'node-a',
        inputRevision: 4,
        state: 'QUEUED',
      });
    }
    return response(server);
  };
  const form = {
    formId: 'create-image:real-model',
    values: {
      tool: 'create-image',
      prompt: 'Maya by the window',
      imageCount: 1,
    },
  };
  await act(async () => {
    expect(await result.current.execute('node-a', form)).toBeNull();
  });
  expect(result.current.error).toBe('Failed to fetch');
  await act(async () => {
    expect(await result.current.execute('node-a', form)).toMatchObject({
      jobId: 'job-a',
    });
  });
  const executions = requests.filter((item) => item.url.endsWith('/execute'));
  expect(executions).toHaveLength(2);
  expect(executions[0].body).toEqual(executions[1].body);
  expect(executions[0].body.expectedInputRevision).toBe(4);
  const patch = requests.find((item) => item.method === 'PATCH')!;
  expect(patch.body.document.nodes[0].data.form).toEqual(form);
  expect(
    requests.some(
      (item) => item.url.includes('/shots') || item.url.includes('/forms/')
    )
  ).toBe(false);
});

it('restores an uncertain execution request key after refresh', async () => {
  server.executions = [
    {
      id: 'receipt',
      nodeId: 'node-a',
      inputRevision: 1,
      jobId: null,
      requestKey: 'frozen-request',
      state: 'SUBMITTING',
      resourceIds: [],
      createdAt: 1,
      error: null,
    },
  ];
  server.document.nodes[0] = {
    ...server.document.nodes[0],
    type: 'asset',
    ref: null,
    data: {
      mediaKind: 'image',
      form: { formId: 'create-image:model', values: { prompt: 'hello' } },
    },
  };
  handle = async (url) =>
    url.endsWith('/execute')
      ? response({
          jobId: 'recovered',
          nodeId: 'node-a',
          inputRevision: 1,
          state: 'QUEUED',
        })
      : response(server);
  const { result } = renderHook(() => useStudioCanvas('story', true));
  await waitFor(() =>
    expect(result.current.snapshot?.executions).toHaveLength(1)
  );
  await act(async () => {
    await result.current.execute('node-a', {
      formId: 'create-image:model',
      values: { prompt: 'hello' },
    });
  });
  expect(
    requests.find((item) => item.url.endsWith('/execute'))?.body.requestKey
  ).toBe('frozen-request');
  expect(requests.filter((item) => item.method === 'PATCH')).toHaveLength(0);
});

it('replays the entire frozen timeline command after a lost response and a newer server revision', async () => {
  const first = renderHook(() => useStudioCanvas('story', true));
  await waitFor(() => expect(first.result.current.snapshot).not.toBeNull());
  let attempts = 0;
  handle = async (url) => {
    if (url.endsWith('/commands')) {
      attempts += 1;
      if (attempts === 1) {
        server = { ...server, revision: 2 };
        throw new Error('Failed to fetch');
      }
    }
    return response(server);
  };
  const command = {
    action: 'add-to-timeline' as const,
    expectedRevision: 1,
    requestKey: 'timeline-key',
    sourceNodeId: 'node-a',
    track: 'video' as const,
    startMs: 0,
  };
  await act(async () => {
    expect(await first.result.current.command(command)).toBe(false);
  });
  first.unmount();
  const second = renderHook(() => useStudioCanvas('story', true));
  await waitFor(() => expect(second.result.current.snapshot?.revision).toBe(2));
  await act(async () => {
    expect(
      await second.result.current.command({ ...command, expectedRevision: 2 })
    ).toBe(true);
  });
  const writes = requests.filter((item) => item.url.endsWith('/commands'));
  expect(writes).toHaveLength(2);
  expect(writes[1].body).toEqual(writes[0].body);
  expect(writes[1].body.expectedRevision).toBe(1);
});

it('requires reload after a definite timeline CAS rejection and gives the next user action a fresh key and revision', async () => {
  const { result } = renderHook(() => useStudioCanvas('story', true));
  await waitFor(() => expect(result.current.snapshot?.revision).toBe(1));
  let attempts = 0;
  handle = async (url) => {
    if (url.endsWith('/commands')) {
      attempts += 1;
      if (attempts === 1) {
        server = { ...server, revision: 2 };
        return new Response(
          JSON.stringify({
            success: false,
            error: {
              message:
                'The canvas selection changed. Reload before adding the clip.',
            },
          }),
          { status: 409 }
        );
      }
    }
    return response(server);
  };
  const action = () => ({
    action: 'add-to-timeline' as const,
    expectedRevision: result.current.snapshot!.revision,
    requestKey: studioRequestKey('story', 'timeline:node-a:video'),
    sourceNodeId: 'node-a',
    track: 'video' as const,
    startMs: 0,
  });
  await act(async () => {
    expect(await result.current.command(action())).toBe(false);
  });
  expect(result.current.conflict).toBe(true);
  expect(attempts).toBe(1);
  await act(async () => {
    expect(await result.current.command(action())).toBe(false);
  });
  expect(attempts).toBe(1);
  await act(() => result.current.reload(true));
  expect(result.current.conflict).toBe(false);
  expect(result.current.snapshot?.revision).toBe(2);
  await act(async () => {
    expect(await result.current.command(action())).toBe(true);
  });
  const writes = requests.filter((item) => item.url.endsWith('/commands'));
  expect(writes).toHaveLength(2);
  expect(writes[1].body.requestKey).not.toBe(writes[0].body.requestKey);
  expect(writes[1].body.expectedRevision).toBe(2);
});

it('undoes and redoes saved layout edits without generation requests', async () => {
  const { result } = renderHook(() => useStudioCanvas('story', true));
  await waitFor(() => expect(result.current.document).not.toBeNull());
  act(() =>
    result.current.update((doc) => ({
      ...doc,
      pipeline: {
        positions: { 'node-a': { x: 100, y: 200 } },
        visibleNodeIds: ['node-a'],
      },
    }))
  );
  await act(() => result.current.save());
  act(() => result.current.travel('undo'));
  expect(result.current.document?.pipeline).toBeUndefined();
  act(() => result.current.travel('redo'));
  expect(result.current.document?.pipeline?.positions['node-a']).toEqual({
    x: 100,
    y: 200,
  });
  await act(() => result.current.save());
  expect(
    requests.every((r) => r.method === 'GET' || r.method === 'PATCH')
  ).toBe(true);
});
