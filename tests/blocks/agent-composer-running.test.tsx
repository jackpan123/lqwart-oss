// @vitest-environment happy-dom
import React from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { AgentComposer } from '@/shared/blocks/agent-chat/composer';
import type { AgentChatApi } from '@/shared/blocks/agent-chat/types';

vi.mock('@tiptap/react', () => ({
  useEditor: () => null,
  EditorContent: () => <div />,
}));
vi.mock('@/shared/blocks/agent-chat/my-assets-dialog', () => ({
  AgentMyAssetsDialog: () => null,
}));
vi.mock('@/shared/blocks/agent-chat/composer-controls', () => ({
  AgentAttachControl: () => null,
  AgentAttachmentChips: () => null,
  AgentRunModeControl: () => null,
  DIRECTOR_MODE_COPY: {},
  useAgentAttachments: () => ({
    attachments: [],
    attachmentsRef: { current: [] },
    uploading: false,
    setAttachments: vi.fn(),
    addFiles: vi.fn(),
    pickAsset: vi.fn(),
    removeAttachment: vi.fn(),
  }),
}));
afterEach(cleanup);

describe('composer after reloading an active turn', () => {
  it('offers Stop instead of another send, and returns to Send after the server finishes', () => {
    const agent: AgentChatApi = {
      session: {
        id: 's1',
        status: 'active',
        agentModel: 'test',
        autoMode: null,
        lastSeq: 1,
        createdAt: 1,
        updatedAt: 1,
      },
      events: [],
      configured: true,
      loadFailed: false,
      sending: false,
      turnRunning: true,
      relayStopped: false,
      error: null,
      send: vi.fn(async () => true),
      answer: vi.fn(async () => true),
      updateSession: vi.fn(async () => true),
      stopRelay: vi.fn(),
    };
    const props = {
      agent,
      draftKey: 'test-active-turn',
      copy: {
        loadFailed: 'Failed',
        ready: 'Ready',
        pending: 'Pending',
        ariaLabel: 'Message',
      },
      suggestionChips: [],
    };
    const view = render(<AgentComposer {...props} />);
    fireEvent.click(screen.getByRole('button', { name: 'Stop response' }));
    expect(agent.stopRelay).toHaveBeenCalledOnce();
    expect(agent.send).not.toHaveBeenCalled();
    view.rerender(
      <AgentComposer {...props} agent={{ ...agent, relayStopped: true }} />
    );
    expect(
      screen.getByRole('button', { name: 'Stopping' }).hasAttribute('disabled')
    ).toBe(true);
    view.rerender(
      <AgentComposer {...props} agent={{ ...agent, turnRunning: false }} />
    );
    expect(screen.getByRole('button', { name: 'Send message' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Stop response' })).toBeNull();
  });
});
