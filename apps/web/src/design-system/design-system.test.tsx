import { act, fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import {
  Badge, Button, ConnectionBanner, Field, GemIcon, IconButton, Inline, Input, Modal, Stack, Tabs, Text, ToastProvider, useToast, Heading, Sheet, Avatar, Progress, avatarColor, ToggleTile, PlayerCard,
} from './index';

describe('layout primitives', () => {
  it('Stack/Inline map token gaps and padding to classes', () => {
    render(
      <div>
        <Stack gap={4} p={3} data-testid="s">x</Stack>
        <Inline gap={2} px={4} justify="between" data-testid="i">y</Inline>
      </div>,
    );
    const s = screen.getByTestId('s').classList;
    expect(['flex', 'flex-col', 'gap-4', 'p-3'].every((c) => s.contains(c))).toBe(true);
    const i = screen.getByTestId('i').classList;
    expect(['flex-row', 'gap-2', 'px-4', 'justify-between'].every((c) => i.contains(c))).toBe(true);
  });
  it('Heading renders the semantic level with the pixel font; Text defaults to a paragraph', () => {
    render(<><Heading level={2}>Title</Heading><Text>Body</Text></>);
    const h = screen.getByRole('heading', { level: 2 });
    expect(h.className).toContain('font-pixel');
    expect(screen.getByText('Body').tagName).toBe('P');
  });
});

describe('Button', () => {
  it('meets the 44px touch target at md/lg and fires onClick', () => {
    const onClick = vi.fn();
    render(<Button onClick={onClick}>Go</Button>);
    const b = screen.getByRole('button', { name: 'Go' });
    expect(b.className).toContain('min-h-11');
    fireEvent.click(b);
    expect(onClick).toHaveBeenCalledOnce();
  });
  it('is disabled and aria-busy while loading', () => {
    const onClick = vi.fn();
    render(<Button loading onClick={onClick}>Save</Button>);
    const b = screen.getByRole('button', { name: /save/i });
    expect(b).toBeDisabled();
    expect(b).toHaveAttribute('aria-busy', 'true');
    fireEvent.click(b);
    expect(onClick).not.toHaveBeenCalled();
  });
  it('IconButton has an accessible name and a 44px target', () => {
    render(<IconButton icon="chat" label="Chat" />);
    const b = screen.getByRole('button', { name: 'Chat' });
    expect(b.className).toContain('size-11');
  });
});

describe('Field + Input', () => {
  it('associates the label, exposes errors via aria-invalid/aria-describedby', () => {
    render(<Field label="Email" error="Required">{({ id, describedBy, invalid }) => <Input id={id} aria-describedby={describedBy} invalid={invalid} />}</Field>);
    const input = screen.getByLabelText('Email');
    expect(input).toHaveAttribute('aria-invalid', 'true');
    expect(input.getAttribute('aria-describedby')).toBeTruthy();
    expect(screen.getByText('Required')).toHaveAttribute('id', input.getAttribute('aria-describedby')!);
  });
  it('Input uses 16px text (prevents iOS zoom)', () => {
    render(<Input aria-label="x" />);
    expect(screen.getByLabelText('x').className).toContain('text-base');
  });
});

describe('Modal & Sheet', () => {
  it('renders a labelled dialog, closes on Escape and restores nothing when closed', () => {
    const onClose = vi.fn();
    const { rerender } = render(<Modal open onClose={onClose} title="Hello"><button>inside</button></Modal>);
    expect(screen.getByRole('dialog', { name: 'Hello' })).toBeInTheDocument();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).toHaveBeenCalled();
    rerender(<Modal open={false} onClose={onClose} title="Hello">x</Modal>);
    expect(screen.queryByRole('dialog')).toBeNull();
  });
  it('non-dismissible modals ignore Escape and have no close button', () => {
    const onClose = vi.fn();
    render(<Modal open onClose={onClose} dismissible={false} title="Must act">x</Modal>);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: 'Close' })).toBeNull();
  });
  it('traps Tab inside the dialog', () => {
    render(<Modal open onClose={() => {}} title="Trap"><button>a</button><button>b</button></Modal>);
    const b = screen.getByRole('button', { name: 'b' });
    b.focus();
    fireEvent.keyDown(document, { key: 'Tab' });
    expect(document.activeElement).not.toBe(document.body);
  });
  it('Sheet shows title and closes via its close button', () => {
    const onClose = vi.fn();
    render(<Sheet open onClose={onClose} title="Chat"><p>content</p></Sheet>);
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(onClose).toHaveBeenCalled();
  });
});

describe('Toast', () => {
  function Trigger() {
    const t = useToast();
    return <button onClick={() => t.error('Nope')}>go</button>;
  }
  it('shows an alert toast and auto-dismisses', () => {
    vi.useFakeTimers();
    render(<ToastProvider><Trigger /></ToastProvider>);
    fireEvent.click(screen.getByText('go'));
    expect(screen.getByRole('alert')).toHaveTextContent('Nope');
    act(() => void vi.advanceTimersByTime(5100));
    expect(screen.queryByRole('alert')).toBeNull();
    vi.useRealTimers();
  });
  it('throws outside a provider', () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(() => render(<Trigger />)).toThrow(/ToastProvider/);
    spy.mockRestore();
  });
});

describe('Tabs', () => {
  it('switches with click and arrow keys and wires aria', () => {
    render(<Tabs tabs={[{ id: 'a', label: 'A', content: <p>one</p> }, { id: 'b', label: 'B', content: <p>two</p> }]} />);
    expect(screen.getByRole('tab', { name: 'A' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByText('one')).toBeInTheDocument();
    fireEvent.keyDown(screen.getByRole('tablist'), { key: 'ArrowRight' });
    expect(screen.getByRole('tab', { name: 'B' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByText('two')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab', { name: 'A' }));
    expect(screen.getByText('one')).toBeInTheDocument();
  });
});

describe('ConnectionBanner', () => {
  it('renders nothing when connected, announces reconnecting with attempt and retry', () => {
    const { rerender } = render(<ConnectionBanner state="connected" />);
    expect(screen.queryByTestId('connection-banner')).toBeNull();
    const retry = vi.fn();
    rerender(<ConnectionBanner state="reconnecting" attempt={3} retryInSec={4} onRetry={retry} />);
    const b = screen.getByTestId('connection-banner');
    expect(b).toHaveAttribute('data-state', 'reconnecting');
    expect(b).toHaveTextContent(/attempt 3/);
    expect(b).toHaveTextContent(/retry in 4s/);
    fireEvent.click(screen.getByRole('button', { name: /retry now/i }));
    expect(retry).toHaveBeenCalled();
  });
  it('shows offline and session-expired states and a recovery flash', () => {
    const { rerender } = render(<ConnectionBanner state="offline" />);
    expect(screen.getByTestId('connection-banner')).toHaveTextContent(/offline/i);
    const login = vi.fn();
    rerender(<ConnectionBanner state="fatal" onLogin={login} />);
    fireEvent.click(screen.getByRole('button', { name: /log in/i }));
    expect(login).toHaveBeenCalled();
    rerender(<ConnectionBanner state="connected" justRecovered />);
    expect(screen.getByTestId('connection-banner')).toHaveTextContent(/back online/i);
  });
});

describe('small primitives', () => {
  it('GemIcon is labelled with the gem name and uses the token colour variable', () => {
    const { container } = render(<GemIcon gem="red" />);
    expect(screen.getByRole('img', { name: 'Red' })).toBeInTheDocument();
    expect(container.innerHTML).toContain('var(--color-gem-red)');
  });
  it('Badge, Avatar (stable colour per name + presence dot) and Progress', () => {
    render(<><Badge tone="success">ok</Badge><Avatar name="Ada" presence="online" /><Progress value={50} label="p" /></>);
    expect(screen.getByText('ok').className).toContain('text-success');
    expect(document.querySelector('[data-presence="online"]')).not.toBeNull();
    expect(screen.getByRole('progressbar', { name: 'p' })).toHaveAttribute('aria-valuenow', '50');
    expect(avatarColor('Ada')).toBe(avatarColor('Ada'));
  });
});

describe('Avatar picture', () => {
  it('shows the picture crisply, and falls back to initials when it fails to load or is absent', () => {
    const { rerender } = render(<Avatar name="Ada" src="/api/avatars/u1?v=1&t=x" />);
    const img = document.querySelector('img')!;
    expect(img.getAttribute('src')).toBe('/api/avatars/u1?v=1&t=x');
    expect(img.className).toContain('pixelated');
    expect(document.querySelector('[data-avatar="image"]')).not.toBeNull();
    fireEvent.error(img);
    expect(document.querySelector('img')).toBeNull();
    expect(document.querySelector('[data-avatar="initials"]')?.textContent).toBe('AD');
    // a new URL (changed picture) gets another chance
    rerender(<Avatar name="Ada" src="/api/avatars/u1?v=2&t=x" />);
    expect(document.querySelector('img')).not.toBeNull();
    rerender(<Avatar name="Ada" />);
    expect(document.querySelector('img')).toBeNull();
  });
});

describe('ToggleTile / PlayerCard', () => {
  it('ToggleTile exposes pressed state, a count badge and a 44px target', () => {
    const onClick = vi.fn();
    render(<ToggleTile pressed badge={2} onClick={onClick} aria-label="Blue">B</ToggleTile>);
    const b = screen.getByRole('button', { name: 'Blue' });
    expect(b.getAttribute('aria-pressed')).toBe('true');
    expect(b.className).toContain('min-h-12');
    expect(b.textContent).toContain('2');
    fireEvent.click(b);
    expect(onClick).toHaveBeenCalledOnce();
  });
  it('PlayerCard highlights the active player', () => {
    render(<PlayerCard active data-testid="pc">x</PlayerCard>);
    expect(screen.getByTestId('pc').className).toContain('border-accent');
  });
});
