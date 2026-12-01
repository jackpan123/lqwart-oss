import { POST } from '@/app/api/director/stories/[id]/scene-assets/route';
import { beforeEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  user: vi.fn(),
  canvas: vi.fn(),
  upload: vi.fn(),
}));
vi.mock('@/shared/models/user', () => ({ getSignUser: mocks.user }));
vi.mock('@/shared/models/director-canvas', () => ({
  getDirectorCanvas: mocks.canvas,
  CanvasError: class extends Error {
    code = 'not_found';
  },
}));
vi.mock('@/shared/services/storage', () => ({
  getStorageService: async () => ({ uploadFile: mocks.upload }),
}));
beforeEach(() => {
  vi.clearAllMocks();
  mocks.user.mockResolvedValue({ id: 'user' });
  mocks.canvas.mockResolvedValue({});
  mocks.upload.mockResolvedValue({
    success: true,
    url: 'https://media.example.com/uploads/director3d/user/story/a.glb',
  });
});
const ctx = { params: Promise.resolve({ id: 'story' }) };
function request(bytes: Uint8Array) {
  const data = new FormData();
  data.append(
    'file',
    new File([bytes as BlobPart], 'model.glb', { type: 'model/gltf-binary' })
  );
  return new Request(
    'https://example.com/api/director/stories/story/scene-assets',
    { method: 'POST', body: data }
  );
}
it('requires authentication and story access before reading or storing upload', async () => {
  mocks.user.mockResolvedValue(null);
  expect((await POST(request(new Uint8Array(0)), ctx)).status).toBe(401);
  expect(mocks.canvas).not.toHaveBeenCalled();
  expect(mocks.upload).not.toHaveBeenCalled();
  mocks.user.mockResolvedValue({ id: 'user' });
  mocks.canvas.mockRejectedValue(new Error('denied'));
  await POST(request(new Uint8Array(0)), ctx);
  expect(mocks.upload).not.toHaveBeenCalled();
});
it('rejects invalid GLB before storage', async () => {
  const result = await POST(request(new Uint8Array([1, 2, 3])), ctx);
  expect(result.status).toBe(400);
  expect(mocks.upload).not.toHaveBeenCalled();
});
it('stores valid GLB only under authenticated story namespace', async () => {
  const json = JSON.stringify({ asset: { version: '2.0' } });
  const text = json.padEnd(Math.ceil(json.length / 4) * 4, ' ');
  const bytes = new Uint8Array(20 + text.length);
  const view = new DataView(bytes.buffer);
  [0x46546c67, 2, bytes.length, text.length, 0x4e4f534a].forEach((n, i) =>
    view.setUint32(i * 4, n, true)
  );
  bytes.set(new TextEncoder().encode(text), 20);
  const response = await POST(request(bytes), ctx);
  expect(response.status).toBe(200);
  expect(mocks.upload).toHaveBeenCalledWith(
    expect.objectContaining({
      key: expect.stringMatching(/^director3d\/user\/story\/.*\.glb$/),
      contentType: 'model/gltf-binary',
    })
  );
});
