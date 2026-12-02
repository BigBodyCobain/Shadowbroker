import '@testing-library/jest-dom/vitest';

import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

import type { PrivateDeliveryItem } from '@/mesh/wormholeClient';

const mocks = vi.hoisted(() => ({
  fetchWormholeState: vi.fn(),
  updatePrivateDeliveryAction: vi.fn(),
}));

vi.mock('@/mesh/wormholeClient', () => ({
  fetchWormholeState: mocks.fetchWormholeState,
  updatePrivateDeliveryAction: mocks.updatePrivateDeliveryAction,
}));

import QueuedGatePostsPanel, {
  QUEUED_GATE_POLL_MS,
  gateApprovalActions,
  pendingGatePosts,
} from '@/components/InfonetTerminal/QueuedGatePostsPanel';

function gateItem(overrides: Partial<PrivateDeliveryItem> = {}): PrivateDeliveryItem {
  return {
    id: 'outbox_gate_1',
    lane: 'gate',
    release_state: 'queued',
    required_tier: 'private_strong',
    current_tier: 'private_transitional',
    status: {
      code: 'queued_private_delivery',
      label: 'Queued for private delivery',
      reason_code: 'gate_release_waiting_for_private_strong',
      reason: 'The message is sealed locally and waiting for the required private lane.',
    },
    ...overrides,
  };
}

const approvalRequiredItem = gateItem({
  status: {
    code: 'weaker_privacy_approval_required',
    label: 'More private routing currently unavailable',
    reason_code: 'gate_release_waiting_for_private_strong',
    reason: 'This post is still queued because only one private transport is ready.',
  },
  approval: {
    required: true,
    reason_code: 'gate_release_waiting_for_private_strong',
    status_label: 'More private routing currently unavailable',
    detail: 'This post is still queued because only one private transport is ready.',
    actions: [
      { code: 'wait', label: 'Keep waiting', emphasis: 'primary' },
      { code: 'relay', label: 'Send with weaker privacy', emphasis: 'secondary' },
    ],
  },
});

function stateWith(items: PrivateDeliveryItem[]) {
  return { private_delivery: { items } };
}

describe('pendingGatePosts', () => {
  it('keeps only undelivered gate-lane items', () => {
    const items = [
      gateItem({ id: 'a' }),
      gateItem({ id: 'b', release_state: 'delivered' }),
      gateItem({ id: 'c', lane: 'dm' }),
    ];
    expect(pendingGatePosts({ items }).map((item) => item.id)).toEqual(['a']);
    expect(pendingGatePosts(null)).toEqual([]);
  });
});

describe('gateApprovalActions', () => {
  it('puts keep-waiting first and falls back to defaults', () => {
    const reversed = gateItem({
      approval: {
        required: true,
        actions: [
          { code: 'relay', label: 'Send with weaker privacy', emphasis: 'secondary' },
          { code: 'wait', label: 'Keep waiting', emphasis: 'primary' },
        ],
      },
    });
    expect(gateApprovalActions(reversed).map((action) => action.code)).toEqual(['wait', 'relay']);
    expect(gateApprovalActions(gateItem({ approval: { required: true } })).map((a) => a.code)).toEqual([
      'wait',
      'relay',
    ]);
  });
});

describe('QueuedGatePostsPanel', () => {
  beforeEach(() => {
    mocks.fetchWormholeState.mockReset();
    mocks.updatePrivateDeliveryAction.mockReset();
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it('renders nothing when no gate post is waiting', async () => {
    mocks.fetchWormholeState.mockResolvedValue(stateWith([gateItem({ lane: 'dm' })]));
    const { container } = render(<QueuedGatePostsPanel />);
    await waitFor(() => expect(mocks.fetchWormholeState).toHaveBeenCalled());
    expect(container).toBeEmptyDOMElement();
  });

  it('shows a queued post without approval buttons before approval is needed', async () => {
    mocks.fetchWormholeState.mockResolvedValue(stateWith([gateItem()]));
    render(<QueuedGatePostsPanel />);
    expect(await screen.findByText('Queued for private delivery')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /weaker privacy/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /keep waiting/i })).not.toBeInTheDocument();
  });

  it('asks for approval and sends the relay action only when clicked', async () => {
    mocks.fetchWormholeState
      .mockResolvedValueOnce(stateWith([approvalRequiredItem]))
      .mockResolvedValue(stateWith([]));
    mocks.updatePrivateDeliveryAction.mockResolvedValue({ ok: true, action: 'relay' });

    render(<QueuedGatePostsPanel />);
    const sendButton = await screen.findByRole('button', { name: 'Send with weaker privacy' });
    const buttons = screen.getAllByRole('button');
    expect(buttons.map((button) => button.textContent)).toEqual(['Keep waiting', 'Send with weaker privacy']);
    expect(screen.getByText(/only one private transport is ready/)).toBeInTheDocument();
    expect(mocks.updatePrivateDeliveryAction).not.toHaveBeenCalled();

    fireEvent.click(sendButton);

    await waitFor(() =>
      expect(mocks.updatePrivateDeliveryAction).toHaveBeenCalledWith('outbox_gate_1', 'relay'),
    );
    await waitFor(() => expect(screen.queryByTestId('queued-gate-posts')).not.toBeInTheDocument());
    expect(mocks.fetchWormholeState).toHaveBeenLastCalledWith(true);
  });

  it('sends the wait action from keep waiting', async () => {
    mocks.fetchWormholeState.mockResolvedValue(stateWith([approvalRequiredItem]));
    mocks.updatePrivateDeliveryAction.mockResolvedValue({ ok: true, action: 'wait' });

    render(<QueuedGatePostsPanel />);
    fireEvent.click(await screen.findByRole('button', { name: 'Keep waiting' }));

    await waitFor(() =>
      expect(mocks.updatePrivateDeliveryAction).toHaveBeenCalledWith('outbox_gate_1', 'wait'),
    );
  });

  it('shows an error when the action fails and keeps the post listed', async () => {
    mocks.fetchWormholeState.mockResolvedValue(stateWith([approvalRequiredItem]));
    mocks.updatePrivateDeliveryAction.mockRejectedValue(new Error('private_delivery_item_not_found'));

    render(<QueuedGatePostsPanel />);
    fireEvent.click(await screen.findByRole('button', { name: 'Send with weaker privacy' }));

    expect(await screen.findByText('private_delivery_item_not_found')).toBeInTheDocument();
    expect(screen.getByTestId('queued-gate-posts')).toBeInTheDocument();
  });

  it('polls while a post is waiting and stops once it is released', async () => {
    vi.useFakeTimers();
    mocks.fetchWormholeState
      .mockResolvedValueOnce(stateWith([gateItem()]))
      .mockResolvedValue(stateWith([]));

    render(<QueuedGatePostsPanel />);
    await act(async () => {
      await Promise.resolve();
    });
    expect(mocks.fetchWormholeState).toHaveBeenCalledTimes(1);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(QUEUED_GATE_POLL_MS);
    });
    expect(mocks.fetchWormholeState).toHaveBeenCalledTimes(2);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(QUEUED_GATE_POLL_MS * 3);
    });
    expect(mocks.fetchWormholeState).toHaveBeenCalledTimes(2);
  });

  it('re-reads the outbox with a forced refresh after a post', async () => {
    mocks.fetchWormholeState.mockResolvedValue(stateWith([]));
    const { rerender } = render(<QueuedGatePostsPanel refreshSignal={0} />);
    await waitFor(() => expect(mocks.fetchWormholeState).toHaveBeenCalledWith(false));

    mocks.fetchWormholeState.mockResolvedValue(stateWith([gateItem()]));
    rerender(<QueuedGatePostsPanel refreshSignal={1} />);

    await waitFor(() => expect(mocks.fetchWormholeState).toHaveBeenLastCalledWith(true));
    expect(await screen.findByText('Queued for private delivery')).toBeInTheDocument();
  });
});

describe('QueuedGatePostsPanel when Tor is down', () => {
  const torDownItem = gateItem({
    approval: {
      required: true,
      reason_code: 'gate_release_waiting_tor_down',
      status_label: 'Tor is down',
      detail: 'Tor is down. Reticulum can send this now, but without Tor the Shadowbroker hub can see your IP address.',
      actions: [
        { code: 'wait', label: 'Wait for Tor', emphasis: 'primary' },
        { code: 'relay', label: 'Send over Reticulum', emphasis: 'secondary' },
        {
          code: 'relay_always',
          label: "Don't ask me again",
          emphasis: '',
          confirm: 'Are you sure? From now on, whenever Tor is down, everything you send will go over Reticulum.',
        },
      ],
    },
  });

  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it("asks Are you sure? before don't ask me again, and sends nothing on cancel", async () => {
    mocks.fetchWormholeState.mockResolvedValue(stateWith([torDownItem]));
    mocks.updatePrivateDeliveryAction.mockResolvedValue({ ok: true, action: 'relay_always' });
    render(<QueuedGatePostsPanel />);

    fireEvent.click(await screen.findByRole('button', { name: "Don't ask me again" }));
    expect(screen.getByRole('alertdialog', { name: 'Are you sure?' })).toBeInTheDocument();
    expect(mocks.updatePrivateDeliveryAction).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(mocks.updatePrivateDeliveryAction).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Send over Reticulum' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: "Don't ask me again" }));
    fireEvent.click(screen.getByRole('button', { name: "Yes, don't ask again" }));
    await waitFor(() =>
      expect(mocks.updatePrivateDeliveryAction).toHaveBeenCalledWith('outbox_gate_1', 'relay_always'),
    );
  });

  it('sends this one over Reticulum without a second question', async () => {
    mocks.fetchWormholeState.mockResolvedValue(stateWith([torDownItem]));
    mocks.updatePrivateDeliveryAction.mockResolvedValue({ ok: true, action: 'relay' });
    render(<QueuedGatePostsPanel />);
    fireEvent.click(await screen.findByRole('button', { name: 'Send over Reticulum' }));
    await waitFor(() => expect(mocks.updatePrivateDeliveryAction).toHaveBeenCalledWith('outbox_gate_1', 'relay'));
  });
});
