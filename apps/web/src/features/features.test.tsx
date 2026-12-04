import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ChatPanel } from './chat/ChatPanel';
import { DiscardModal, ResultsModal } from './game/dialogs';
import { emptyTokens, type GameState } from '../lib/protocol';
import { OpponentStrip } from './game/OpponentStrip';
import { initialState } from '../lib/store';

// jsdom has no scrollIntoView
Element.prototype.scrollIntoView = vi.fn();

const msg = (id: number, uid: string, body: string) => ({ id, room_id: 'r', user_id: uid, username: uid, display_name: uid, avatar_v: 0, body, client_msg_id: null, created_at: '2026-01-01T10:00:00Z' });

describe('ChatPanel', () => {
  it('lists messages, sends trimmed text and clears the input', () => {
    const onSend = vi.fn().mockResolvedValue(undefined);
    render(<ChatPanel messages={[msg(1, 'u2', 'hello')]} pending={[]} meId="u1" onSend={onSend} />);
    expect(screen.getByTestId('chat-message')).toHaveTextContent('hello');
    const input = screen.getByTestId('chat-input') as HTMLInputElement;
    fireEvent.change(input, { target: { value: '  hi there  ' } });
    fireEvent.submit(input.closest('form')!);
    expect(onSend).toHaveBeenCalledWith('hi there');
    expect(input.value).toBe('');
  });
  it('shows queued messages as "Sending…" and failed ones with retry', () => {
    const onRetry = vi.fn();
    render(<ChatPanel messages={[]} pending={[{ client_msg_id: 'a', body: 'queued' }, { client_msg_id: 'b', body: 'broken', failed: true }]} meId="u1" onSend={() => {}} onRetry={onRetry} />);
    expect(screen.getByText('Sending…')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(onRetry).toHaveBeenCalledWith({ client_msg_id: 'b', body: 'broken', failed: true });
  });
  it('does not send empty messages', () => {
    const onSend = vi.fn();
    render(<ChatPanel messages={[]} pending={[]} meId="u1" onSend={onSend} />);
    expect(screen.getByTestId('chat-send')).toBeDisabled();
  });
});

describe('DiscardModal', () => {
  it('requires exactly the excess before enabling confirm', () => {
    const onConfirm = vi.fn();
    render(<DiscardModal open busy={false} tokens={{ ...emptyTokens(), white: 5, red: 5, gold: 1 }} onConfirm={onConfirm} />);
    const confirm = screen.getByRole('button', { name: 'Discard 1' });
    expect(confirm).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'More red' }));
    expect(confirm).toBeEnabled();
    // cannot exceed the required amount
    expect(screen.getByRole('button', { name: 'More white' })).toBeDisabled();
    fireEvent.click(confirm);
    expect(onConfirm).toHaveBeenCalledWith({ ...emptyTokens(), red: 1 });
  });

  it('starts with no gems selected on the next discard', () => {
    const onConfirm = vi.fn();
    const firstHand = { ...emptyTokens(), white: 5, red: 5, gold: 2 };
    const { rerender } = render(<DiscardModal open busy={false} tokens={firstHand} onConfirm={onConfirm} />);
    fireEvent.click(screen.getByRole('button', { name: 'More gold' }));
    fireEvent.click(screen.getByRole('button', { name: 'More gold' }));
    fireEvent.click(screen.getByRole('button', { name: 'Discard 2' }));
    rerender(<DiscardModal open={false} busy={false} tokens={firstHand} onConfirm={onConfirm} />);

    const nextHand = { ...emptyTokens(), white: 5, red: 5, green: 1 };
    rerender(<DiscardModal open busy={false} tokens={nextHand} onConfirm={onConfirm} />);
    const confirm = screen.getByRole('button', { name: 'Discard 1' });
    expect(confirm).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'More green' }));
    expect(confirm).toBeEnabled();
    fireEvent.click(confirm);
    expect(onConfirm).toHaveBeenLastCalledWith({ ...emptyTokens(), green: 1 });
  });
});

describe('ResultsModal', () => {
  const rows = [
    { seat: 0, name: 'Ann', prestige: 15, cards: 9, nobles: 1, winner: true, you: false },
    { seat: 1, name: 'Ben', prestige: 12, cards: 8, nobles: 0, winner: false, you: true },
  ];
  it('announces the winner and sorts by prestige', () => {
    render(<ResultsModal open rows={rows} abandoned={false} onClose={() => {}} onLobby={() => {}} />);
    expect(screen.getByRole('dialog', { name: 'Game over' })).toBeInTheDocument();
    expect(screen.getByText(/Winner: Ann/)).toBeInTheDocument();
    expect(screen.getByTestId('results-table').textContent).toMatch(/Ann.*15 pts.*Ben.*12 pts/);
  });
  it('says Victory when you won, and handles abandoned games', () => {
    const { rerender } = render(<ResultsModal open rows={rows.map((r) => ({ ...r, winner: r.you }))} abandoned={false} onClose={() => {}} onLobby={() => {}} />);
    expect(screen.getByRole('dialog', { name: 'Victory!' })).toBeInTheDocument();
    rerender(<ResultsModal open rows={rows} abandoned onClose={() => {}} onLobby={() => {}} />);
    expect(screen.getByRole('dialog', { name: 'Game abandoned' })).toBeInTheDocument();
  });
});

describe('OpponentStrip', () => {
  const card = { id: 7, tier: 2 as const, bonus: 'blue' as const, points: 2, cost: [0, 0, 3, 0, 0] as [number, number, number, number, number] };
  const player = (over = {}) => ({ id: 0, tokens: emptyTokens(), purchased: [], reserved: [], nobles: [], prestige: 0, ...over });
  const game = {
    game_id: 'g', version: 3, status: 'playing', reason: 'action', you_seat: 0, turn_seat: 0, seats: ['u1', 'u2', 'u3'], events: [], actor_seat: null, action_id: null, winners: null,
    view: {
      players: [player(), player({ id: 1, tokens: { ...emptyTokens(), red: 2, gold: 1 }, reserved: [{ tier: 2, card }, { tier: 3, card: null }] }), player({ id: 2 })],
    },
  } as unknown as GameState;
  const state = { ...initialState, presence: { u3: 'forfeited' as const } };

  it("shows opponents' token colours and reserved cards (face-down ones as backs), greys out forfeited seats", () => {
    render(<OpponentStrip game={game} state={state} nameOfSeat={(s) => `P${s}`} />);
    const tokens = screen.getByTestId('tokens-1');
    expect(tokens.querySelector('[data-testid="gem-count-red"]')).toHaveTextContent('2');
    expect(tokens.querySelector('[data-testid="gem-count-gold"]')).toHaveTextContent('1');
    expect(tokens.querySelector('[data-testid="gem-count-blue"]')).toBeNull();
    const reserved = screen.getByTestId('reserved-1');
    expect(reserved.children).toHaveLength(2);
    expect(screen.getByLabelText('Hidden tier 3 reserved card')).toBeInTheDocument();
    expect(screen.queryByTestId('tokens-0')).toBeNull();
    expect(screen.getByTestId('player-2')).toHaveAttribute('data-forfeited', 'true');
    expect(screen.getByTestId('player-2')).toHaveTextContent('forfeited');
  });
});
