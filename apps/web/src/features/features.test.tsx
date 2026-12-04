import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ChatPanel } from './chat/ChatPanel';
import { DiscardModal, ResultsModal } from './game/dialogs';
import { emptyTokens } from '../lib/protocol';

// jsdom has no scrollIntoView
Element.prototype.scrollIntoView = vi.fn();

const msg = (id: number, uid: string, body: string) => ({ id, room_id: 'r', user_id: uid, username: uid, display_name: uid, body, client_msg_id: null, created_at: '2026-01-01T10:00:00Z' });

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
