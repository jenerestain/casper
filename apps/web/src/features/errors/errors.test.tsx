import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ErrorState } from '../../design-system';
import { ApiError } from '../../lib/api';
import { ERROR_CATALOG, errorSpec, STATIC_PAGES } from '../../lib/errorCatalog';
import { safeReturn, sameOriginPath } from '../../lib/kratos';
import { keyForApiError, kratosErrorView, KRATOS_ERRORS, viewForError } from '../../lib/errorMap';
import { ghostRects, ghostSvg } from '../../lib/ghostArt';
import { ErrorBoundary } from './ErrorBoundary';
import ErrorRoute, { ErrorPage, ErrorView } from './ErrorScreen';

describe('ErrorState', () => {
  it('renders code, a level-1 heading, message and both actions', () => {
    render(<ErrorState code="404" title="Lost" message="Nothing here." primary={{ label: 'Back to lobby', href: '/lobby' }} secondary={{ label: 'Home', href: '/' }} headingLevel={1} />);
    expect(screen.getByTestId('error-code')).toHaveTextContent('404');
    expect(screen.getByRole('heading', { level: 1, name: 'Lost' })).toBeInTheDocument();
    expect(screen.getByText('Nothing here.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Back to lobby' })).toHaveAttribute('href', '/lobby');
    expect(screen.getByRole('link', { name: 'Home' })).toHaveAttribute('href', '/');
    expect(screen.getByTestId('error-ghost')).toHaveAttribute('aria-hidden', 'true');
  });
  it('keeps details and reference collapsed behind a <details>', () => {
    render(<ErrorState code="500" title="x" message="y" details="boom" reference="abc-123" />);
    const d = screen.getByTestId('error-details') as HTMLDetailsElement;
    expect(d.open).toBe(false);
    expect(screen.getByTestId('error-reference')).toHaveTextContent('abc-123');
  });
  it('omits Details when there is nothing technical to show', () => {
    render(<ErrorState code="404" title="x" message="y" />);
    expect(screen.queryByTestId('error-details')).toBeNull();
  });
  it('runs onClick actions', () => {
    const onClick = vi.fn();
    render(<ErrorState code="500" title="x" message="y" primary={{ label: 'Try again', onClick }} />);
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(onClick).toHaveBeenCalledOnce();
  });
});

describe('auto retry countdown', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());
  it('counts down and fires onAutoRetry once', () => {
    const retry = vi.fn();
    render(<ErrorState code="502" title="x" message="y" autoRetry={3} onAutoRetry={retry} />);
    expect(screen.getByTestId('error-countdown')).toHaveTextContent('Trying again in 3s');
    act(() => void vi.advanceTimersByTime(2000));
    expect(screen.getByTestId('error-countdown')).toHaveTextContent('Trying again in 1s');
    expect(retry).not.toHaveBeenCalled();
    act(() => void vi.advanceTimersByTime(1000));
    expect(retry).toHaveBeenCalledOnce();
    act(() => void vi.advanceTimersByTime(5000));
    expect(retry).toHaveBeenCalledOnce();
  });
  it('announces once (per-second text is aria-hidden) and can be stopped', () => {
    const retry = vi.fn();
    render(<ErrorState code="502" title="x" message="y" autoRetry={3} onAutoRetry={retry} />);
    expect(screen.getByTestId('error-countdown')).toHaveAttribute('aria-hidden', 'true');
    expect(screen.getByTestId('error-countdown-announce')).toHaveTextContent('in 3 seconds');
    act(() => void vi.advanceTimersByTime(1000));
    expect(screen.getByTestId('error-countdown-announce')).toHaveTextContent('in 3 seconds');
    fireEvent.click(screen.getByRole('button', { name: 'Stop retrying' }));
    act(() => void vi.advanceTimersByTime(10_000));
    expect(retry).not.toHaveBeenCalled();
    expect(screen.getByTestId('error-countdown')).toHaveTextContent('Automatic retry stopped');
  });
  it('static /error/<code> routes never auto-retry', () => {
    render(<ErrorRoute code="503" />);
    expect(screen.queryByTestId('error-countdown')).toBeNull();
  });
});

describe('safeReturn / sameOriginPath', () => {
  it.each(['/\t/x.com', '/\n/x.com', '/\r/x.com', '/\\x.com', '//x.com', '/ /x.com', '\\\\x.com', 'x.com', 'https://x.com/', 'javascript:alert(1)', decodeURIComponent('/%09/x.com'), decodeURIComponent('/%0a/x.com'), '/\u0000x'])('rejects %j', (raw) => {
    expect(safeReturn(raw)).toBe('/lobby');
    expect(sameOriginPath(raw, { allowAbsolute: true })).toBeNull();
  });
  it('keeps same-origin relative paths with query and hash', () => {
    expect(safeReturn('/room?id=1#a')).toBe('/room?id=1#a');
    expect(safeReturn('/%09/x.com')).toBe('/%09/x.com'); // literal percent-escape: a path, not a stripped control char
    expect(safeReturn(null, '/x')).toBe('/x');
  });
  it('absolute URLs: other origin rejected, same origin accepted only when allowed', () => {
    expect(sameOriginPath('https://evil.test/a', { allowAbsolute: true })).toBeNull();
    expect(sameOriginPath(`${location.origin}/auth/login?flow=1#x`, { allowAbsolute: true })).toBe('/auth/login?flow=1#x');
    expect(safeReturn(`${location.origin}/lobby`)).toBe('/lobby');
    expect(sameOriginPath(`${location.origin}.evil.test/a`, { allowAbsolute: true })).toBeNull();
  });
});

describe('catalog and ghost art', () => {
  it('has a complete spec for every static page', () => {
    for (const k of STATIC_PAGES) {
      const s = ERROR_CATALOG[k];
      expect(s.title.length).toBeGreaterThan(3);
      expect(s.message.length).toBeGreaterThan(10);
      expect(s.primary.label).toBeTruthy();
    }
    expect(errorSpec('nope').key).toBe('unknown');
    for (const k of ['502', '503', '504', 'offline', 'maintenance'] as const) expect(ERROR_CATALOG[k].autoRetry).toBeGreaterThan(0);
  });
  it('draws every mood without overlapping the viewBox and as a string', () => {
    for (const mood of ['lost', 'sad', 'sleepy', 'shock', 'blocked'] as const) {
      const rects = ghostRects(mood);
      expect(rects.length).toBeGreaterThan(10);
      for (const r of rects) {
        expect(r.x).toBeGreaterThanOrEqual(0);
        expect(r.x + r.w).toBeLessThanOrEqual(20);
        expect(r.y + r.h).toBeLessThanOrEqual(16);
      }
      expect(ghostSvg(mood)).toContain('<svg');
    }
  });
});

describe('keyForApiError / viewForError', () => {
  const e = (status: number, code: string) => new ApiError(status, code, 'msg');
  it('maps API errors to the right screen', () => {
    expect(keyForApiError(e(404, 'room_not_found'))).toBe('room_not_found');
    expect(keyForApiError(e(404, 'game_not_found'))).toBe('game_not_found');
    expect(keyForApiError(e(403, 'not_a_member'))).toBe('not_a_member');
    expect(keyForApiError(e(403, 'something'))).toBe('403');
    expect(keyForApiError(e(403, 'kicked_from_room'))).toBe('kicked');
    expect(keyForApiError(e(401, 'not_authenticated'))).toBe('401');
    expect(keyForApiError(e(409, 'room_full'))).toBe('room_full');
    expect(keyForApiError(e(429, 'rate_limited'))).toBe('429');
    expect(keyForApiError(e(502, 'upstream_unavailable'))).toBe('502');
    expect(keyForApiError(e(500, 'internal'))).toBe('500');
    expect(keyForApiError(e(0, 'network'), true)).toBe('503');
    expect(keyForApiError(e(0, 'network'), false)).toBe('offline');
  });
  it('puts technical text in details and falls back for non-API errors', () => {
    expect(viewForError(e(404, 'room_not_found')).details).toContain('room_not_found');
    const v = viewForError(new Error('kaboom'));
    expect(v.key).toBe('unknown');
    expect(v.details).toContain('kaboom');
  });
});

describe('kratosErrorView', () => {
  const body = (id: string, extra = {}) => ({ id: 'c1', error: { id, code: 403, reason: 'because', ...extra } });
  it.each([
    ['security_csrf_violation', 'Security check failed', '/auth/login'],
    ['session_expired', 'Session expired', '/auth/login'],
    ['self_service_flow_expired', 'That form timed out', '/auth/login'],
    ['browser_location_change_required', 'One more step', '/auth/login'],
    ['session_already_available', "You're already logged in", '/lobby'],
  ])('%s -> %s', (id, title, href) => {
    const v = kratosErrorView(body(id), 'cont-1');
    expect(v.title).toBe(title);
    expect(v.primary.href).toBe(href);
    expect(v.reference).toBe('cont-1');
    expect(v.details).toContain(id);
  });
  it('has a friendly entry for every mapped id', () => {
    for (const v of Object.values(KRATOS_ERRORS)) expect(v.message.length).toBeGreaterThan(20);
  });
  it('follows same-origin redirect_browser_to only', () => {
    expect(kratosErrorView(body('browser_location_change_required', { details: { redirect_browser_to: '/auth/login?flow=1' } }), 'x').primary.href).toBe('/auth/login?flow=1');
    expect(kratosErrorView(body('browser_location_change_required', { details: { redirect_browser_to: 'https://evil.test/' } }), 'x').primary.href).toBe('/auth/login');
    expect(kratosErrorView(body('browser_location_change_required', { details: { redirect_browser_to: '//evil.test/' } }), 'x').primary.href).toBe('/auth/login');
    expect(kratosErrorView(body('browser_location_change_required', { details: { redirect_browser_to: '/\t/evil.test/' } }), 'x').primary.href).toBe('/auth/login');
    expect(kratosErrorView(body('browser_location_change_required', { details: { redirect_browser_to: `${location.origin}/auth/login?flow=2` } }), 'x').primary.href).toBe('/auth/login?flow=2');
  });
  it('uses the generic message for unknown ids and an expiry message for a missing container', () => {
    expect(kratosErrorView(body('totally_new_id'), 'x').title).toBe('Sign-in problem');
    expect(kratosErrorView(null, 'gone').title).toBe('This link has expired');
    expect(kratosErrorView(null, 'x', true).title).toBe('Sign-in problem');
  });
});

describe('ErrorView / ErrorPage', () => {
  it('maps the retry action to the retry handler', () => {
    const onRetry = vi.fn();
    render(<ErrorView view={ERROR_CATALOG['500']} onRetry={onRetry} />);
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(onRetry).toHaveBeenCalledOnce();
  });
  it('page wrapper has a main landmark and the logo', () => {
    render(<ErrorPage errorKey="403" />);
    expect(screen.getByRole('main')).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1, name: 'Not your table' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Casper home' })).toBeInTheDocument();
  });
});

describe('ErrorBoundary', () => {
  let spy: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    spy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  });
  afterEach(() => spy.mockRestore());
  function Bomb({ explode }: { explode: boolean }) {
    if (explode) throw new Error('render exploded');
    return <p>fine</p>;
  }
  it('renders children when nothing throws', () => {
    render(
      <ErrorBoundary name="t">
        <Bomb explode={false} />
      </ErrorBoundary>,
    );
    expect(screen.getByText('fine')).toBeInTheDocument();
  });
  it('shows the shared error screen (not a blank page) with details when a child throws', () => {
    const onError = vi.fn();
    render(
      <ErrorBoundary name="game" onError={onError}>
        <Bomb explode />
      </ErrorBoundary>,
    );
    expect(screen.getByTestId('error-state')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Something went wrong' })).toBeInTheDocument();
    expect(screen.getByTestId('error-details')).toHaveTextContent('render exploded');
    expect(screen.getByTestId('error-details')).toHaveTextContent('screen: game');
    expect(onError).toHaveBeenCalledOnce();
  });
  it('"Try again" remounts the children once the problem is gone', () => {
    let explode = true;
    function Flaky() {
      return <Bomb explode={explode} />;
    }
    render(
      <ErrorBoundary name="t">
        <Flaky />
      </ErrorBoundary>,
    );
    explode = false;
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(screen.getByText('fine')).toBeInTheDocument();
  });
});
