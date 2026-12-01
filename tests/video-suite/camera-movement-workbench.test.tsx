// @vitest-environment jsdom

import type { ReactNode } from 'react';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { VIDEO_CAMERA_MOVES } from '@/shared/blocks/video-suite/camera-movement';
import type { VideoToolConfig } from '@/shared/blocks/video-suite/types';

vi.mock('@/core/i18n/navigation', () => ({
  Link: ({ children }: { children: ReactNode }) => <a>{children}</a>,
  useRouter: () => ({ push: vi.fn() }),
}));

vi.mock('@/shared/contexts/app', () => ({
  useAppContext: () => ({
    user: { id: 'camera-test-user' },
    setIsShowSignModal: vi.fn(),
  }),
}));

vi.mock('@/shared/blocks/image-suite/suite-shell', () => ({
  SuiteShell: ({ left, right }: { left: ReactNode; right: ReactNode }) => (
    <div>
      <main>{left}</main>
      <aside>{right}</aside>
    </div>
  ),
}));

vi.mock('@/shared/blocks/image-suite/asset-library', () => ({
  AssetLibrary: () => <div data-testid="asset-library" />,
}));

vi.mock('@/shared/blocks/image-suite/model-selector', () => ({
  ModelSelector: () => null,
}));

vi.mock('@/shared/blocks/image-suite/suite-dock', () => ({
  SuiteDock: () => null,
}));

vi.mock('@/shared/blocks/image-suite/image-history-dialog', () => ({
  ImageHistoryDialog: () => null,
}));

vi.mock('@/shared/blocks/image-suite/reference-picker-panel', () => ({
  ReferencePickerPanel: () => null,
}));

vi.mock('@/shared/blocks/image-suite/generation-cell', () => ({
  FailedGenerationCell: () => null,
  LiveGenerationCell: () => null,
}));

const { VideoWorkbench } = await import(
  '@/shared/blocks/video-suite/workbench'
);

const CAMERA_TOOL: VideoToolConfig = {
  slug: 'camera-test',
  label: 'Camera Test',
  capability: 'video.t2v',
  promptRequired: true,
  credits: 1,
  fields: [
    {
      kind: 'prompt',
      title: 'Prompt',
      placeholder: 'Describe your video',
      preset: 'A cyclist at dusk.',
      promptTools: true,
      maximizable: true,
      autoPolish: true,
    },
  ],
};

const fetchMock = vi.fn();
const originalRangeGetClientRects = Object.getOwnPropertyDescriptor(
  Range.prototype,
  'getClientRects'
);
const originalRangeGetBoundingClientRect = Object.getOwnPropertyDescriptor(
  Range.prototype,
  'getBoundingClientRect'
);

const workbench = (tool: VideoToolConfig = CAMERA_TOOL) => (
  <VideoWorkbench
    tool={tool}
    toolModel={{ slug: 'camera-test-model', name: 'Test Model', credits: 1 }}
  />
);

const renderWorkbench = (tool: VideoToolConfig = CAMERA_TOOL) =>
  render(workbench(tool));

beforeEach(() => {
  Object.defineProperties(Range.prototype, {
    getClientRects: {
      configurable: true,
      value: () => [],
    },
    getBoundingClientRect: {
      configurable: true,
      value: () => new DOMRect(),
    },
  });
  // 草稿按 300ms debounce 落盘:上一条用例活过 debounce 就会被下一条水合回来。
  window.localStorage.clear();
  fetchMock.mockReset();
  fetchMock.mockResolvedValue({ ok: false, json: async () => ({}) });
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  if (originalRangeGetClientRects) {
    Object.defineProperty(
      Range.prototype,
      'getClientRects',
      originalRangeGetClientRects
    );
  } else {
    Reflect.deleteProperty(Range.prototype, 'getClientRects');
  }
  if (originalRangeGetBoundingClientRect) {
    Object.defineProperty(
      Range.prototype,
      'getBoundingClientRect',
      originalRangeGetBoundingClientRect
    );
  } else {
    Reflect.deleteProperty(Range.prototype, 'getBoundingClientRect');
  }
});

describe('VideoWorkbench camera movement', () => {
  it('selects and replaces one controlled camera atom without appending prose', async () => {
    renderWorkbench();

    fireEvent.click(screen.getByRole('button', { name: 'Add camera movement' }));

    const picker = await screen.findByRole('dialog', {
      name: 'Camera movement',
    });
    const cards = VIDEO_CAMERA_MOVES.map((move) =>
      within(picker).getByRole('button', {
        name: new RegExp(`^${move.label}`),
      })
    );
    expect(cards).toHaveLength(13);

    fireEvent.click(
      within(picker).getByRole('button', { name: /^Tracking Shot/ })
    );
    expect(
      screen.getByRole('dialog', { name: 'Camera movement' })
    ).toBeTruthy();
    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => {
      expect(
        screen.queryByRole('dialog', { name: 'Camera movement' })
      ).toBeNull();
    });

    const trackingChip = await screen.findByRole('button', {
      name: 'Switch Camera movement: Tracking Shot',
    });
    const editor = screen.getByRole('textbox', { name: 'Prompt' });
    expect(editor.textContent).toContain('A cyclist at dusk.');
    expect(editor.textContent).not.toContain('Track alongside the subject.');

    fireEvent.click(trackingChip);
    fireEvent.click(screen.getByRole('option', { name: 'Pan Left' }));

    expect(
      await screen.findByRole('button', {
        name: 'Switch Camera movement: Pan Left',
      })
    ).toBeTruthy();
    expect(
      screen.getAllByRole('button', { name: /^Switch Camera movement:/ })
    ).toHaveLength(1);
    expect(editor.textContent).toContain('A cyclist at dusk.');
    expect(editor.textContent).not.toContain('Pan smoothly right to left.');
  });

  it('shares the controlled camera atom with the expanded PromptEditor', async () => {
    renderWorkbench();

    fireEvent.click(screen.getByRole('button', { name: 'Add camera movement' }));
    const picker = await screen.findByRole('dialog', {
      name: 'Camera movement',
    });
    fireEvent.click(
      within(picker).getByRole('button', { name: /^Tracking Shot/ })
    );
    await screen.findByRole('button', {
      name: 'Switch Camera movement: Tracking Shot',
    });

    const expandButton = screen.getByRole('button', { name: 'Expand prompt' });
    expandButton.focus();
    fireEvent.click(expandButton);
    const expanded = screen.getByRole('dialog', { name: 'Prompt' });
    const expandedEditor = within(expanded).getByRole('textbox', {
      name: 'Prompt',
    });
    await waitFor(() => expect(document.activeElement).toBe(expandedEditor));
    const editorHost = within(expanded).getByTestId(
      'prompt-expand-editor-host'
    );
    expect(editorHost.classList.contains('flex')).toBe(true);
    expect(editorHost.classList.contains('min-h-0')).toBe(true);
    expect(editorHost.classList.contains('flex-1')).toBe(true);
    expect(editorHost.classList.contains('flex-col')).toBe(true);
    const expandedChip = await within(expanded).findByRole('button', {
      name: 'Switch Camera movement: Tracking Shot',
    });
    expect(
      screen.getAllByRole('button', {
        name: 'Switch Camera movement: Tracking Shot',
      })
    ).toHaveLength(2);

    fireEvent.click(expandedChip);
    fireEvent.click(screen.getByRole('option', { name: 'Pan Left' }));
    await waitFor(() => {
      expect(
        screen.getAllByRole('button', {
          name: 'Switch Camera movement: Pan Left',
        })
      ).toHaveLength(2);
    });
    expect(
      within(expanded).getByRole('textbox', { name: 'Prompt' }).textContent
    ).toContain('A cyclist at dusk.');

    fireEvent.click(within(expanded).getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog', { name: 'Prompt' })).toBeNull();
    expect(
      screen.getAllByRole('button', {
        name: 'Switch Camera movement: Pan Left',
      })
    ).toHaveLength(1);
  });

  it('writes keyboard input from the focused expanded editor back to prose', async () => {
    renderWorkbench({
      ...CAMERA_TOOL,
      fields: [
        {
          kind: 'prompt',
          title: 'Plain Prompt',
          placeholder: 'Describe your video',
          preset: 'Plain prose.',
          maximizable: true,
        },
      ],
    });

    fireEvent.click(screen.getByRole('button', { name: 'Expand prompt' }));
    const expanded = screen.getByRole('dialog', { name: 'Plain Prompt' });
    const expandedEditor = within(expanded).getByRole('textbox', {
      name: 'Plain Prompt',
    });
    await waitFor(() => expect(document.activeElement).toBe(expandedEditor));

    expandedEditor
      .querySelector('p')
      ?.append(document.createTextNode(' Keyboard input.'));
    fireEvent.input(expandedEditor, {
      inputType: 'insertText',
      data: ' Keyboard input.',
    });

    fireEvent.click(within(expanded).getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog', { name: 'Plain Prompt' })).toBeNull();
    const inlineEditor = screen.getByRole('textbox', { name: 'Plain Prompt' });
    await waitFor(() => {
      expect(inlineEditor.textContent).toBe('Plain prose. Keyboard input.');
    });
  });

  it('clears prose and camera together while allowing a camera-only required prompt', async () => {
    fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
      if (String(input).startsWith('/api/forms/creations/')) {
        return {
          ok: true,
          json: async () => ({
            success: true,
            data: { jobId: 'camera-only-job', state: 'ACCEPTED' },
          }),
        };
      }
      return { ok: false, json: async () => ({}) };
    });
    renderWorkbench();

    fireEvent.click(screen.getByRole('button', { name: 'Add camera movement' }));
    let picker = await screen.findByRole('dialog', {
      name: 'Camera movement',
    });
    fireEvent.click(
      within(picker).getByRole('button', { name: /^Tracking Shot/ })
    );
    await screen.findByRole('button', {
      name: 'Switch Camera movement: Tracking Shot',
    });

    fireEvent.click(screen.getByRole('button', { name: 'Clear Prompt' }));
    await waitFor(() => {
      expect(
        screen.queryByRole('button', {
          name: /^Switch Camera movement:/,
        })
      ).toBeNull();
    });
    expect(screen.getByRole('textbox', { name: 'Prompt' }).textContent).toBe(
      ''
    );

    fireEvent.click(screen.getByRole('button', { name: 'Add camera movement' }));
    picker = await screen.findByRole('dialog', { name: 'Camera movement' });
    fireEvent.click(
      within(picker).getByRole('button', { name: /^Tracking Shot/ })
    );
    await screen.findByRole('button', {
      name: 'Switch Camera movement: Tracking Shot',
    });

    expect(
      screen.getByRole('button', { name: /^Generate/ }).getAttribute('disabled')
    ).toBeNull();
    expect(screen.queryByText('Add a prompt to continue.')).toBeNull();

    const editor = screen.getByRole('textbox', { name: 'Prompt' });
    const proseText = () => {
      const clone = editor.cloneNode(true) as HTMLElement;
      clone.querySelector('[data-camera-preset-node]')?.remove();
      return clone.textContent;
    };
    expect(proseText()).toBe('');
    fireEvent.click(screen.getByRole('button', { name: /^Generate/ }));
    await waitFor(() => {
      expect(
        fetchMock.mock.calls.filter(([input]) =>
          String(input).startsWith('/api/forms/creations/')
        )
      ).toHaveLength(1);
    });
    const creationCall = fetchMock.mock.calls.find(([input]) =>
      String(input).startsWith('/api/forms/creations/')
    );
    const body = JSON.parse(
      (creationCall?.[1] as RequestInit | undefined)?.body as string
    ) as { input: { prompt: string } };
    expect(body.input.prompt).toBe('Track alongside the subject.');
    expect(
      body.input.prompt.match(/Track alongside the subject\./g)
    ).toHaveLength(1);
    expect(proseText()).toBe('');
    expect(
      screen.getByRole('button', {
        name: 'Switch Camera movement: Tracking Shot',
      })
    ).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Clear Prompt' }));
    await waitFor(() => {
      expect(
        screen.queryByRole('button', {
          name: /^Switch Camera movement:/,
        })
      ).toBeNull();
    });
  });

  it('submits prose plus one camera description while keeping the editor prose-only', async () => {
    fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
      if (String(input).startsWith('/api/forms/creations/')) {
        return {
          ok: true,
          json: async () => ({
            success: true,
            data: { jobId: 'camera-job-1', state: 'ACCEPTED' },
          }),
        };
      }
      return { ok: false, json: async () => ({}) };
    });
    renderWorkbench({ ...CAMERA_TOOL, count: [2, 2] });

    fireEvent.click(screen.getByRole('button', { name: 'Add camera movement' }));
    const picker = await screen.findByRole('dialog', {
      name: 'Camera movement',
    });
    fireEvent.click(
      within(picker).getByRole('button', { name: /^Tracking Shot/ })
    );
    await screen.findByRole('button', {
      name: 'Switch Camera movement: Tracking Shot',
    });

    fireEvent.click(screen.getByRole('button', { name: /^Generate/ }));

    // 同 formId 两单之间留足服务端最小间隔(LQW-209,~1.1s 真实等待)。
    await waitFor(
      () => {
        expect(
          fetchMock.mock.calls.filter(([input]) =>
            String(input).startsWith('/api/forms/creations/')
          )
        ).toHaveLength(2);
      },
      { timeout: 3000 }
    );
    const bodies = fetchMock.mock.calls
      .filter(([input]) => String(input).startsWith('/api/forms/creations/'))
      .map(
        ([, init]) =>
          JSON.parse((init as RequestInit | undefined)?.body as string) as {
            input: { prompt: string };
          }
      );

    expect(bodies.map((body) => body.input.prompt)).toEqual([
      'A cyclist at dusk. Track alongside the subject.',
      'A cyclist at dusk. Track alongside the subject.',
    ]);
    for (const body of bodies) {
      expect(
        body.input.prompt.match(/Track alongside the subject\./g)
      ).toHaveLength(1);
    }
    const editor = screen.getByRole('textbox', { name: 'Prompt' });
    expect(editor.textContent).toContain('A cyclist at dusk.');
    expect(editor.textContent).not.toContain('Track alongside the subject.');
  });

  it('composes once after Auto Polish and writes back only polished prose', async () => {
    fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
      if (String(input) === '/api/prompt/enhance') {
        return {
          ok: true,
          json: async () => ({
            success: true,
            data: { text: 'Polished prose.' },
          }),
        };
      }
      if (String(input).startsWith('/api/forms/creations/')) {
        return {
          ok: true,
          json: async () => ({
            success: true,
            data: { jobId: 'camera-job-polished', state: 'ACCEPTED' },
          }),
        };
      }
      return { ok: false, json: async () => ({}) };
    });
    renderWorkbench();

    fireEvent.click(screen.getByRole('button', { name: 'Add camera movement' }));
    const picker = await screen.findByRole('dialog', {
      name: 'Camera movement',
    });
    fireEvent.click(
      within(picker).getByRole('button', { name: /^Tracking Shot/ })
    );
    await screen.findByRole('button', {
      name: 'Switch Camera movement: Tracking Shot',
    });
    fireEvent.click(screen.getByRole('switch', { name: 'Auto Polish' }));

    fireEvent.click(screen.getByRole('button', { name: /^Generate/ }));

    await waitFor(() => {
      expect(
        fetchMock.mock.calls.some(([input]) =>
          String(input).startsWith('/api/forms/creations/')
        )
      ).toBe(true);
    });
    const enhanceRequest = fetchMock.mock.calls.find(
      ([input]) => String(input) === '/api/prompt/enhance'
    );
    const enhanceBody = JSON.parse(
      (enhanceRequest?.[1] as RequestInit | undefined)?.body as string
    ) as { prompt: string };
    expect(enhanceBody.prompt).toBe('A cyclist at dusk.');

    const submitRequest = fetchMock.mock.calls.find(([input]) =>
      String(input).startsWith('/api/forms/creations/')
    );
    const submitBody = JSON.parse(
      (submitRequest?.[1] as RequestInit | undefined)?.body as string
    ) as { input: { prompt: string } };
    expect(submitBody.input.prompt).toBe(
      'Polished prose. Track alongside the subject.'
    );
    expect(
      submitBody.input.prompt.match(/Track alongside the subject\./g)
    ).toHaveLength(1);

    await waitFor(() => {
      const editor = screen.getByRole('textbox', { name: 'Prompt' });
      expect(editor.textContent).toContain('Polished prose.');
      expect(editor.textContent).not.toContain('Track alongside the subject.');
    });
  });

  it('does not give promptTools-disabled fields camera controls or atoms', () => {
    renderWorkbench({
      ...CAMERA_TOOL,
      fields: [
        {
          kind: 'prompt',
          title: 'Plain Prompt',
          placeholder: 'Describe your video',
          preset: 'Plain prose.',
          maximizable: true,
        },
      ],
    });

    expect(
      screen.queryByRole('button', { name: 'Add camera movement' })
    ).toBeNull();
    expect(document.querySelector('[data-camera-preset-node]')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Expand prompt' }));
    expect(
      within(screen.getByRole('dialog', { name: 'Plain Prompt' })).queryByRole(
        'button',
        { name: /^Switch Camera movement:/ }
      )
    ).toBeNull();
  });

  it('does not submit stale camera state after promptTools is disabled at the same index', async () => {
    fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
      if (String(input).startsWith('/api/forms/creations/')) {
        return {
          ok: true,
          json: async () => ({
            success: true,
            data: { jobId: 'plain-job', state: 'ACCEPTED' },
          }),
        };
      }
      return { ok: false, json: async () => ({}) };
    });
    const view = renderWorkbench({
      ...CAMERA_TOOL,
      fields: [
        {
          kind: 'prompt',
          title: 'Prompt',
          placeholder: 'Describe your video',
          preset: '',
          promptTools: true,
        },
      ],
    });

    fireEvent.click(screen.getByRole('button', { name: 'Add camera movement' }));
    const picker = await screen.findByRole('dialog', {
      name: 'Camera movement',
    });
    fireEvent.click(
      within(picker).getByRole('button', { name: /^Tracking Shot/ })
    );
    await screen.findByRole('button', {
      name: 'Switch Camera movement: Tracking Shot',
    });

    const plainEmptyTool: VideoToolConfig = {
      ...CAMERA_TOOL,
      fields: [
        {
          kind: 'prompt',
          title: 'Plain Prompt',
          placeholder: 'Describe your video',
          preset: '',
        },
      ],
    };
    view.rerender(workbench(plainEmptyTool));

    expect(
      screen.getByRole('button', { name: /^Generate/ }).getAttribute('disabled')
    ).not.toBeNull();
    expect(screen.getByText('Add a prompt to continue.')).toBeTruthy();

    const plainEditor = screen.getByRole('textbox', { name: 'Plain Prompt' });
    plainEditor
      .querySelector('p')
      ?.append(document.createTextNode('Plain prose.'));
    fireEvent.input(plainEditor, {
      inputType: 'insertText',
      data: 'Plain prose.',
    });
    await waitFor(() => {
      expect(
        screen
          .getByRole('button', { name: /^Generate/ })
          .getAttribute('disabled')
      ).toBeNull();
    });
    fireEvent.click(screen.getByRole('button', { name: /^Generate/ }));

    await waitFor(() => {
      expect(
        fetchMock.mock.calls.some(([input]) =>
          String(input).startsWith('/api/forms/creations/')
        )
      ).toBe(true);
    });
    const request = fetchMock.mock.calls.find(([input]) =>
      String(input).startsWith('/api/forms/creations/')
    );
    const body = JSON.parse(
      (request?.[1] as RequestInit | undefined)?.body as string
    ) as { input: { prompt: string } };
    expect(body.input.prompt).toBe('Plain prose.');
  });
});
