import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  cookies: vi.fn(),
  owner: vi.fn(),
  catalog: vi.fn(),
  credits: vi.fn(),
  redirect: vi.fn(),
}));

vi.mock('next/headers', () => ({ cookies: mocks.cookies }));
vi.mock('@/core/i18n/navigation', () => ({ redirect: mocks.redirect }));
vi.mock('@/shared/blocks/image-suite/creation-memory', () => ({
  CREATE_IMAGE_MODEL_COOKIE: 'lqwart_cim_model',
}));
vi.mock('@/shared/blocks/image-suite/data', () => ({
  DEFAULT_CREATE_MODEL: 'nano-banana-2',
}));
vi.mock('@/shared/models/user', () => ({ getActiveOwner: mocks.owner }));
vi.mock('@/shared/models/model-catalog', () => ({
  fetchImageModelCatalog: mocks.catalog,
}));
vi.mock('@/shared/models/credit', () => ({ getCreditSummary: mocks.credits }));

const { default: Page } = await import(
  '@/app/[locale]/(app)/suite/create-image/page'
);
const owner = { ownerType: 'user', ownerId: 'u1', userId: 'u1', role: null };
const catalog = {
  createModels: [
    { routeSlug: 'nano-banana-2', credits: 89 },
    { routeSlug: 'gpt-image-2', credits: 25 },
    { routeSlug: 'budget-image', credits: 15 },
    { routeSlug: 'disabled-image', credits: 10, available: false },
  ],
};

function remember(value?: string) {
  mocks.cookies.mockResolvedValue({
    get: (name: string) =>
      name === 'lqwart_cim_model' && value ? { value } : undefined,
  });
}
function visit(locale = 'en') {
  return Page({ params: Promise.resolve({ locale }) });
}

beforeEach(() => {
  vi.resetAllMocks();
  remember('gpt-image-2');
  mocks.owner.mockResolvedValue(owner);
  mocks.catalog.mockResolvedValue(catalog);
  mocks.credits.mockResolvedValue({ availableCredits: 100 });
});

describe('create-image entry', () => {
  it('loads a remembered model catalog during owner validation, then reads only the validated owner credits', async () => {
    let finishOwner!: (value: typeof owner) => void;
    mocks.owner.mockReturnValue(
      new Promise((resolve) => {
        finishOwner = resolve;
      })
    );
    const response = visit();
    try {
      await vi.waitFor(() => expect(mocks.catalog).toHaveBeenCalledOnce());
      expect(mocks.credits).not.toHaveBeenCalled();
    } finally {
      finishOwner(owner);
      await response;
    }
    expect(mocks.credits).toHaveBeenCalledWith(owner);
    expect(mocks.redirect).toHaveBeenCalledWith({
      href: '/suite/create-image/gpt-image-2',
      locale: 'en',
    });
  });

  it('starts validated credits while the catalog is still pending', async () => {
    let finishCatalog!: (value: typeof catalog) => void;
    mocks.catalog.mockReturnValue(
      new Promise((resolve) => {
        finishCatalog = resolve;
      })
    );
    const response = visit();
    await vi.waitFor(() => expect(mocks.credits).toHaveBeenCalledWith(owner));
    expect(mocks.redirect).not.toHaveBeenCalled();
    finishCatalog(catalog);
    await response;
  });

  it('avoids catalog and credit reads for anonymous visitors without memory', async () => {
    remember();
    mocks.owner.mockResolvedValue(null);
    await visit();
    expect(mocks.catalog).not.toHaveBeenCalled();
    expect(mocks.credits).not.toHaveBeenCalled();
    expect(mocks.redirect).toHaveBeenCalledWith({
      href: '/suite/create-image/nano-banana-2',
      locale: 'en',
    });
  });

  it('preserves anonymous memory and locale without a credit query', async () => {
    mocks.owner.mockResolvedValue(null);
    await visit('zh');
    expect(mocks.credits).not.toHaveBeenCalled();
    expect(mocks.redirect).toHaveBeenCalledWith({
      href: '/suite/create-image/gpt-image-2',
      locale: 'zh',
    });
  });

  it('uses available credits of the validated workspace for the affordability fallback', async () => {
    const team = {
      ownerType: 'organization',
      ownerId: 'team1',
      userId: 'u1',
      role: 'member',
    };
    mocks.owner.mockResolvedValue(team);
    mocks.credits.mockResolvedValue({
      balanceCredits: 100,
      heldCredits: 80,
      availableCredits: 20,
    });
    await visit();
    expect(mocks.credits).toHaveBeenCalledWith(team);
    expect(mocks.redirect).toHaveBeenCalledWith({
      href: '/suite/create-image/budget-image',
      locale: 'en',
    });
  });

  it('rejects remembered models that are unavailable', async () => {
    remember('disabled-image');
    await visit();
    expect(mocks.redirect).toHaveBeenCalledWith({
      href: '/suite/create-image/nano-banana-2',
      locale: 'en',
    });
  });

  it('keeps the default fallback when a parallel catalog read fails', async () => {
    const logging = vi.spyOn(console, 'error').mockImplementation(() => {});
    mocks.catalog.mockRejectedValue(new Error('catalog unavailable'));
    try {
      await visit();
      expect(mocks.redirect).toHaveBeenCalledWith({
        href: '/suite/create-image/nano-banana-2',
        locale: 'en',
      });
    } finally {
      logging.mockRestore();
    }
  });

  it('observes an early catalog rejection and a later owner rejection without reading private credits', async () => {
    const logging = vi.spyOn(console, 'error').mockImplementation(() => {});
    let failOwner!: (reason: Error) => void;
    mocks.owner.mockReturnValue(
      new Promise((_, reject) => {
        failOwner = reject;
      })
    );
    mocks.catalog.mockRejectedValue(new Error('catalog unavailable'));
    try {
      await visit();
      expect(mocks.redirect).toHaveBeenCalledWith({
        href: '/suite/create-image/nano-banana-2',
        locale: 'en',
      });
      failOwner(new Error('owner unavailable'));
      await Promise.resolve();
      expect(mocks.credits).not.toHaveBeenCalled();
    } finally {
      logging.mockRestore();
    }
  });
});
