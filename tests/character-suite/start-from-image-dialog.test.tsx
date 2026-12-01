// @vitest-environment happy-dom
import { act, type ImgHTMLAttributes } from 'react';
import { fireEvent } from '@testing-library/react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const historyUrl = 'https://media.test/history/front.webp';
/** 每次 History pick 依次取队首;空了回落 historyUrl(首两条用例沿用)。 */
const pickQueue: string[] = [];

vi.mock('next/image', () => ({
  default: (
    props: ImgHTMLAttributes<HTMLImageElement> & {
      fill?: boolean;
      unoptimized?: boolean;
    }
  ) => {
    const { alt, fill, unoptimized, ...imageProps } = props;
    return (
      // eslint-disable-next-line @next/next/no-img-element -- deterministic Next Image test stub
      <img
        {...imageProps}
        alt={alt ?? ''}
        data-fill={fill ? 'true' : undefined}
        data-unoptimized={unoptimized ? 'true' : undefined}
      />
    );
  },
}));

vi.mock('@/core/i18n/navigation', () => ({
  useRouter: () => ({ push: vi.fn() }),
}));

vi.mock('@/shared/blocks/audio-suite/voice-select-dialog', () => ({
  VoiceSelectDialog: () => null,
}));

vi.mock('@/shared/blocks/image-suite/image-history-dialog', () => ({
  ImageHistoryDialog: ({
    open,
    onPick,
  }: {
    open: boolean;
    onPick: (url: string) => void;
  }) =>
    open ? (
      <button
        type="button"
        data-testid="history-pick"
        onClick={() => onPick(pickQueue.shift() ?? historyUrl)}
      >
        Pick history image
      </button>
    ) : null,
}));

vi.mock('@/shared/blocks/character-suite/spotlight-celebration', () => ({
  SpotlightCelebration: ({ entity }: { entity: { name: string } }) => (
    <div data-testid="spotlight">@{entity.name} is ready</div>
  ),
}));

const { StartFromImageDialog } = await import(
  '@/shared/blocks/character-suite/start-from-image-dialog'
);

let host: HTMLDivElement;
let root: Root;
let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  pickQueue.length = 0;
  fetchMock = vi.fn(
    async () =>
      new Response(
        JSON.stringify({
          success: true,
          data: {
            id: 'character-image-1',
            kind: 'character',
            name: 'History Hero',
            description: null,
            thumbUrl: historyUrl,
            refs: [historyUrl],
            backgroundStory: null,
            voiceId: null,
            voiceName: null,
            characterSource: { flowType: 'image' },
            world: null,
            createdAt: 1,
          },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      )
  );
  vi.stubGlobal('fetch', fetchMock);
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => {
    root.render(<StartFromImageDialog open onOpenChange={() => undefined} />);
  });
});

afterEach(async () => {
  await act(async () => root.unmount());
  document.body.innerHTML = '';
  vi.unstubAllGlobals();
});

describe('StartFromImageDialog layout', () => {
  it('uses the measured wide two-column dialog and upload affordance', () => {
    const dialog = document.body.querySelector(
      '[data-testid="character-start-dialog"]'
    );
    const upload = document.body.querySelector(
      '[data-testid="character-start-upload"]'
    );
    /*
     * 随之上移到外层列容器,data-testid 留在内层投放区。像素约束照量不改,
     * 只是断言跟着挪到真正承载它的那一层。
     */
    expect(upload).not.toBeNull();
    const uploadColumn = upload!.parentElement;

    expect(dialog?.className).toContain('max-w-[920px]');
    expect(uploadColumn?.className).toContain('w-[596px]');
    expect(uploadColumn?.className).toContain('h-[462px]');
    expect(document.body.textContent).toContain(
      'Click or drag to upload / choose from'
    );
    expect(
      document.body.querySelectorAll('[data-testid="upload-image-icon"]')
    ).toHaveLength(3);
    expect(
      document.body.querySelector('[aria-label="Go back"]')
    ).not.toBeNull();
  });

  it('picks a front-facing image from History and creates through Spotlight', async () => {
    const history = document.body.querySelector<HTMLButtonElement>(
      '[data-testid="character-start-history"]'
    );
    expect(history).not.toBeNull();

    await act(async () => history!.click());
    await act(async () => {
      document.body
        .querySelector<HTMLButtonElement>('[data-testid="history-pick"]')!
        .click();
    });

    expect(
      document.body.querySelector<HTMLImageElement>('img[alt="Front-facing"]')
        ?.src
    ).toBe(historyUrl);

    const name = document.body.querySelector<HTMLInputElement>(
      '[data-testid="character-start-name"]'
    )!;
    await act(async () =>
      fireEvent.change(name, { target: { value: 'History Hero' } })
    );
    await act(async () => {
      document.body
        .querySelector<HTMLButtonElement>(
          '[data-testid="character-start-create"]'
        )!
        .click();
    });

    const request = fetchMock.mock.calls.find(
      ([url]) => url === '/api/creative-entities'
    );
    expect(request).toBeDefined();
    expect(JSON.parse(String(request![1]?.body))).toMatchObject({
      kind: 'character',
      name: 'History Hero',
      refs: [historyUrl],
      thumbUrl: historyUrl,
      characterSource: { flowType: 'image' },
    });
    expect(
      document.body.querySelector('[data-testid="spotlight"]')?.textContent
    ).toContain('History Hero');
  });
});

const mainUrl = 'https://media.test/history/main.webp';
const refA = 'https://media.test/history/angle-a.webp';
const refB = 'https://media.test/history/angle-b.webp';
const refC = 'https://media.test/history/angle-c.webp';

const q = <T extends Element = HTMLElement>(selector: string) =>
  document.body.querySelector<T>(selector);
const qa = (selector: string) =>
  Array.from(document.body.querySelectorAll<HTMLElement>(selector));
const click = async (element: HTMLElement | null) => {
  expect(element).not.toBeNull();
  await act(async () => element!.click());
};
const historyOpen = () => q('[data-testid="history-pick"]') !== null;
const pickFromHistory = async (url: string) => {
  pickQueue.push(url);
  await click(q('[data-testid="history-pick"]'));
};
const placeMain = async (url = mainUrl) => {
  await click(q('[data-testid="character-start-history"]'));
  await pickFromHistory(url);
};
const closeHistory = async () => {
  await act(async () => {
    fireEvent.keyDown(document.activeElement ?? document.body, {
      key: 'Escape',
    });
  });
};
/** 带为空时从整块「Choose from History」连续选一张后手动关。 */
const addOneRef = async (url = refA) => {
  await click(q('[data-testid="character-start-angles-history"]'));
  await pickFromHistory(url);
  await closeHistory();
};
const spyInputClicks = () => {
  const clicked: HTMLInputElement[] = [];
  const spy = vi
    .spyOn(HTMLInputElement.prototype, 'click')
    .mockImplementation(function (this: HTMLInputElement) {
      clicked.push(this);
    });
  return { clicked, restore: () => spy.mockRestore() };
};

describe('StartFromImageDialog two-state left column (LQW-154)', () => {
  it('empty state renders only the front-facing drop zone, no angles band', () => {
    const upload = q('[data-testid="character-start-upload"]')!;
    expect(upload.className).toContain('flex-1');
    expect(upload.textContent).toContain('Add Front-Facing Image');
    expect(q('[data-testid="character-start-angles"]')).toBeNull();
    expect(document.body.textContent).not.toContain('Add additional angles');
    expect(q('[aria-label="Replace"]')).toBeNull();
  });

  it('placing a main image shows preview with Replace/Remove and the angles band', async () => {
    await placeMain();

    const upload = q('[data-testid="character-start-upload"]')!;
    const column = upload.parentElement!;
    expect(column.className).toContain('w-[596px]');
    expect(column.className).toContain('h-[462px]');
    expect(column.className).toContain('gap-[4px]');
    expect(upload.className).toContain('flex-1');
    expect(upload.className).toContain('md:max-h-[360px]');
    expect(q<HTMLImageElement>('img[alt="Front-facing"]')?.src).toBe(mainUrl);
    expect(q('[aria-label="Add Front-Facing Image"]')).toBeNull();

    const replace = q('[aria-label="Replace"]')!;
    const remove = q('[aria-label="Remove"]')!;
    const corner = replace.parentElement!;
    expect(remove.parentElement).toBe(corner);
    expect(corner.querySelectorAll('button')).toHaveLength(2);
    expect(corner.className).toContain('top-[4px]');
    expect(corner.className).toContain('right-[4px]');
    expect(corner.className).toContain('gap-[2px]');
    expect(replace.className).toContain('size-8');
    expect(remove.className).toContain('size-8');

    const band = q('[data-testid="character-start-angles"]')!;
    expect(band.className).toContain('md:h-[130px]');
    expect(band.textContent).toContain('Add additional angles (up to 3)');
    expect(band.textContent).toContain('Choose from History');
    expect(band.textContent).toContain('Optional');
  });

  it('empty band History picks continuously and auto-closes at three', async () => {
    await placeMain();
    await click(q('[data-testid="character-start-angles-history"]'));

    await pickFromHistory(refA);
    expect(qa('[data-testid="character-start-angle"]')).toHaveLength(1);
    expect(historyOpen()).toBe(true);
    await pickFromHistory(refB);
    expect(qa('[data-testid="character-start-angle"]')).toHaveLength(2);
    expect(historyOpen()).toBe(true);
    await pickFromHistory(refC);
    expect(qa('[data-testid="character-start-angle"]')).toHaveLength(3);
    expect(historyOpen()).toBe(false);
    expect(qa('[data-testid="character-start-angle-slot"]')).toHaveLength(0);
  });

  it('one reference leaves two empty slots, each with its own History entry', async () => {
    await placeMain();
    await addOneRef();
    expect(historyOpen()).toBe(false);

    const thumbs = qa('[data-testid="character-start-angle"]');
    expect(thumbs).toHaveLength(1);
    expect(thumbs[0].querySelector('img')?.className).toContain(
      'object-contain'
    );
    const slots = qa('[data-testid="character-start-angle-slot"]');
    expect(slots).toHaveLength(2);
    for (const slot of slots) {
      expect(slot.textContent).toContain('Add additional angles');
      expect(slot.textContent).toContain('Choose from History');
      expect(slot.textContent).toContain('Optional');
    }

    // 空槽的 Choose from History:选一张即关。
    await click(
      slots[1].querySelector<HTMLElement>(
        '[data-testid="character-start-angle-slot-history"]'
      )
    );
    await pickFromHistory(refB);
    expect(historyOpen()).toBe(false);
    expect(qa('[data-testid="character-start-angle"]')).toHaveLength(2);
    expect(qa('[data-testid="character-start-angle-slot"]')).toHaveLength(1);

    // 点空槽空白处:参考图带的隐藏 input 被 click 一次。
    const inputs = spyInputClicks();
    await click(qa('[data-testid="character-start-angle-slot"]')[0]);
    inputs.restore();
    expect(inputs.clicked).toHaveLength(1);
    expect(inputs.clicked[0].multiple).toBe(true);
    expect(inputs.clicked[0].accept).toContain('image');

    // ✕ 删一张,空槽多一个。
    await click(qa('[aria-label="Remove reference"]')[0]);
    expect(qa('[data-testid="character-start-angle"]')).toHaveLength(1);
    expect(qa('[data-testid="character-start-angle-slot"]')).toHaveLength(2);
  });

  it('Replace reopens the main file input; Remove keeps references for the next main image', async () => {
    await placeMain();
    await addOneRef(refA);

    const inputs = spyInputClicks();
    await click(q('[aria-label="Replace"]'));
    inputs.restore();
    expect(inputs.clicked).toHaveLength(1);
    expect(inputs.clicked[0].multiple).toBe(false);
    expect(inputs.clicked[0].accept).toContain('image');

    await click(q('[aria-label="Remove"]'));
    expect(q('img[alt="Front-facing"]')).toBeNull();
    expect(q('[data-testid="character-start-angles"]')).toBeNull();
    expect(document.body.textContent).toContain('Add Front-Facing Image');
    expect(document.body.textContent).not.toContain('Add additional angles');

    await placeMain(historyUrl);
    const thumbs = qa('[data-testid="character-start-angle"]');
    expect(thumbs).toHaveLength(1);
    expect(thumbs[0].querySelector('img')?.getAttribute('src')).toBe(refA);
  });

  it('submits refs as [main, ...references] with the main image as thumb', async () => {
    await placeMain();
    await click(q('[data-testid="character-start-angles-history"]'));
    await pickFromHistory(refA);
    await pickFromHistory(refB);
    await closeHistory();

    const name = q<HTMLInputElement>('[data-testid="character-start-name"]')!;
    await act(async () =>
      fireEvent.change(name, { target: { value: 'Angle Hero' } })
    );
    await click(q('[data-testid="character-start-create"]'));

    const request = fetchMock.mock.calls.find(
      ([url]) => url === '/api/creative-entities'
    );
    expect(request).toBeDefined();
    expect(JSON.parse(String(request![1]?.body))).toMatchObject({
      refs: [mainUrl, refA, refB],
      thumbUrl: mainUrl,
      characterSource: { flowType: 'image' },
    });
  });
});
