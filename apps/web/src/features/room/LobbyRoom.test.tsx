import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { initialState, type ClientState } from '../../lib/store';
import type { RoomDetail } from '../../lib/protocol';
import { LobbyRoom } from './LobbyRoom';

const member = (id: string, name: string) => ({ user_id: id, username: name, display_name: name, avatar_v: 0, seat: null, presence: 'present' as const, joined_at: '' });
const room = (over: Partial<RoomDetail> = {}): RoomDetail => ({
  id: 'r1', code: 'ABCDEFGH23', name: 'Secret', host_id: 'u1', max_players: 3, is_private: true, status: 'lobby', game_id: null, created_at: '', updated_at: '',
  members: [member('u1', 'Alice'), member('u2', 'Bob')], ...over,
});
const stateFor = (meId: string, r = room()): ClientState => ({ ...initialState, room: r, me: { id: meId, username: meId, display_name: meId, avatar_v: 0, created_at: '' } });

describe('LobbyRoom host controls', () => {
  it('host sees a kick button for others only; kicking needs a confirmation', () => {
    const onKick = vi.fn();
    render(<LobbyRoom state={stateFor('u1')} isHost canStart busy={false} onStart={() => {}} onLeave={() => {}} onKick={onKick} />);
    const buttons = screen.getAllByTestId('kick-member');
    expect(buttons).toHaveLength(1);
    expect(buttons[0]).toHaveAccessibleName('Kick Bob');
    fireEvent.click(buttons[0]!);
    expect(onKick).not.toHaveBeenCalled();
    const dlg = screen.getByRole('dialog');
    expect(dlg).toHaveTextContent("Kick Bob? They can't rejoin this table.");
    expect(screen.getByTestId('kick-cancel')).toHaveFocus(); // safe default
    fireEvent.click(screen.getByTestId('kick-confirm-button'));
    expect(onKick).toHaveBeenCalledWith('u2');
    expect(screen.queryByRole('dialog')).toBeNull();
  });
  it('Cancel and Esc never kick', () => {
    const onKick = vi.fn();
    render(<LobbyRoom state={stateFor('u1')} isHost canStart busy={false} onStart={() => {}} onLeave={() => {}} onKick={onKick} />);
    fireEvent.click(screen.getByTestId('kick-member'));
    fireEvent.click(screen.getByTestId('kick-cancel'));
    expect(screen.queryByRole('dialog')).toBeNull();
    fireEvent.click(screen.getByTestId('kick-member'));
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(onKick).not.toHaveBeenCalled();
  });
  it('invite link carries the room code; failed copy shows a selectable field, never "copied"', async () => {
    Object.assign(navigator, { clipboard: { writeText: vi.fn().mockRejectedValue(new Error('denied')) } });
    render(<LobbyRoom state={stateFor('u2')} isHost={false} canStart busy={false} onStart={() => {}} onLeave={() => {}} />);
    fireEvent.click(screen.getByTestId('copy-invite'));
    const input = (await screen.findByTestId('invite-url')) as HTMLInputElement;
    expect(input.readOnly).toBe(true);
    expect(input.value).toContain('/room?code=ABCDEFGH23');
    expect(screen.getByTestId('copy-invite')).toHaveTextContent('Copy invite link');
    expect(screen.getByTestId('copy-status')).toHaveTextContent(/could not copy/i);
  });
  it('announces a successful copy politely', async () => {
    Object.assign(navigator, { clipboard: { writeText: vi.fn().mockResolvedValue(undefined) } });
    render(<LobbyRoom state={stateFor('u2')} isHost={false} canStart busy={false} onStart={() => {}} onLeave={() => {}} />);
    fireEvent.click(screen.getByTestId('room-code'));
    expect(await screen.findByText('Room code copied')).toBeInTheDocument();
    expect(screen.getByTestId('copy-status')).toHaveAttribute('aria-live', 'polite');
  });
  it('non-hosts never get kick buttons', () => {
    render(<LobbyRoom state={stateFor('u2')} isHost={false} canStart busy={false} onStart={() => {}} onLeave={() => {}} onKick={() => {}} />);
    expect(screen.queryByTestId('kick-member')).toBeNull();
  });
  it('marks private rooms and offers an invite link', () => {
    render(<LobbyRoom state={stateFor('u2')} isHost={false} canStart busy={false} onStart={() => {}} onLeave={() => {}} />);
    expect(screen.getByTestId('private-badge')).toHaveTextContent('Private');
    expect(screen.getByTestId('copy-invite')).toBeInTheDocument();
  });
  it('public rooms have no private badge', () => {
    render(<LobbyRoom state={stateFor('u2', room({ is_private: false }))} isHost={false} canStart busy={false} onStart={() => {}} onLeave={() => {}} />);
    expect(screen.queryByTestId('private-badge')).toBeNull();
  });
});
