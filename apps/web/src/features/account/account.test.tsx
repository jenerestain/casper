import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '../../lib/api';
import { avatarSrc, checkAvatarFile, memberAvatar, presetSrc, setAvatarToken } from '../../lib/avatar';
import { submitFlow, type Flow, type UiNode } from '../../lib/kratos';
import type { Profile } from '../../lib/protocol';
import * as nav from '../../lib/nav';
import AuthFlow, { titleFor } from '../auth/AuthFlow';
import { ToastProvider } from '../../design-system';
import { AvatarSection } from './AvatarSection';
import { FlowSection } from './FlowSection';
import SettingsApp from './SettingsApp';
import { outcomeOf } from './settingsFlow';

const node = (group: string, name: string, type: string, extra: Partial<UiNode['attributes']> = {}, label?: string): UiNode => ({
  type: 'input',
  group,
  attributes: { node_type: 'input', name, type, ...extra },
  messages: [],
  meta: label ? { label: { id: 1, text: label, type: 'info' } } : {},
});

const settingsFlow = (state = 'show_form', over: Partial<Flow> = {}): Flow => ({
  id: 'f1',
  type: 'browser',
  state,
  ui: {
    action: 'http://localhost:8088/.ory/self-service/settings?flow=f1',
    method: 'POST',
    nodes: [
      node('default', 'csrf_token', 'hidden', { value: 'tok' }),
      node('profile', 'traits.email', 'email', { value: 'a@x.test', required: true }, 'E-mail'),
      node('profile', 'traits.username', 'text', { value: 'ana' }, 'Username'),
      node('profile', 'method', 'submit', { value: 'profile' }, 'Save'),
      node('password', 'password', 'password', { autocomplete: 'new-password' }, 'New password'),
      node('password', 'method', 'submit', { value: 'password' }, 'Save password'),
    ],
  },
  ...over,
});

const me = (over: Partial<Profile> = {}): Profile => ({ id: 'u1', username: 'ana', display_name: 'Ana', avatar_v: 0, created_at: '', ...over });

const withToasts = (ui: React.ReactNode) => <ToastProvider>{ui}</ToastProvider>;

const jsonRes = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

const setMail = (on: boolean | undefined) => {
  window.__CASPER__ = { apiBase: '/api', wsPath: '/api/ws', kratosBase: '/.ory', apiKey: 'k', mailEnabled: on };
};

beforeEach(() => {
  setAvatarToken('tok123');
  setMail(true);
});
afterEach(() => {
  vi.restoreAllMocks();
  delete window.__CASPER__;
});

describe('mail-optional deployments', () => {
  const loginFlow: Flow = {
    id: 'l1',
    type: 'browser',
    state: 'choose_method',
    ui: { action: 'http://localhost:8088/.ory/self-service/login?flow=l1', method: 'POST', nodes: [node('default', 'csrf_token', 'hidden', { value: 't' }), node('password', 'identifier', 'text', { required: true }, 'ID'), node('password', 'method', 'submit', { value: 'password' }, 'Log in')] },
  };
  const stubLogin = () => vi.stubGlobal('fetch', vi.fn(async () => jsonRes(200, loginFlow)));
  afterEach(() => vi.unstubAllGlobals());

  it('without SMTP: no "Forgot it?" link, and /auth/recovery explains instead of starting a flow', async () => {
    setMail(false);
    stubLogin();
    render(<AuthFlow kind="login" />);
    await screen.findByLabelText('ID');
    expect(screen.queryByText('Recover account')).toBeNull();
    expect(screen.getByText('Create an account')).toBeInTheDocument();
    vi.unstubAllGlobals();
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    render(<AuthFlow kind="recovery" />);
    expect(screen.getByTestId('mail-unavailable')).toBeInTheDocument();
    render(<AuthFlow kind="verification" />);
    expect(screen.getAllByTestId('mail-unavailable')).toHaveLength(2);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('with SMTP: the recovery link is shown', async () => {
    stubLogin();
    render(<AuthFlow kind="login" />);
    await screen.findByLabelText('ID');
    expect(screen.getByText('Recover account')).toBeInTheDocument();
  });
});

describe('avatar helpers', () => {
  it('builds immutable image URLs only when a picture exists and the token is known', () => {
    expect(avatarSrc('u1', 0)).toBeUndefined();
    expect(avatarSrc(undefined, 3)).toBeUndefined();
    expect(avatarSrc('u1', 3)).toBe('/api/avatars/u1?v=3&t=tok123');
    expect(presetSrc(2)).toBe('/api/avatars/presets/2?t=tok123');
    expect(memberAvatar([{ user_id: 'u2', avatar_v: 5 }], 'u2')).toBe('/api/avatars/u2?v=5&t=tok123');
    expect(memberAvatar([{ user_id: 'u2', avatar_v: 0 }], 'u2')).toBeUndefined();
    expect(memberAvatar([], 'nobody')).toBeUndefined();
  });
  it('mirrors the server limits before uploading', () => {
    expect(checkAvatarFile({ type: 'image/png', size: 1000 })).toBeNull();
    expect(checkAvatarFile({ type: 'image/webp', size: 2 * 1024 * 1024 })).toBeNull();
    expect(checkAvatarFile({ type: 'image/gif', size: 10 })).toMatch(/PNG, JPEG or WebP/);
    expect(checkAvatarFile({ type: 'image/png', size: 2 * 1024 * 1024 + 1 })).toMatch(/2 MB/);
    expect(checkAvatarFile({ type: 'image/png', size: 0 })).toMatch(/empty/);
  });
});

describe('submitFlow result handling', () => {
  const flow = settingsFlow();
  const post = (status: number, body: unknown) => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(jsonRes(status, body));
    return submitFlow(flow, { method: 'profile' });
  };
  it('renders the returned flow on 200 (recovery sent_email, settings success) instead of restarting', async () => {
    const next = settingsFlow('sent_email', { id: 'f2' });
    expect(await post(200, next)).toEqual({ kind: 'flow', flow: next });
  });
  it('treats a 200 without a flow (login session) as done', async () => {
    expect((await post(200, { session: { id: 's' } })).kind).toBe('done');
  });
  it('maps 400 flow, 422 redirect, privileged-session 403 and other 403/410', async () => {
    expect((await post(400, settingsFlow())).kind).toBe('flow');
    expect(await post(422, { redirect_browser_to: 'http://h/settings?flow=x' })).toEqual({ kind: 'redirect', to: 'http://h/settings?flow=x' });
    expect(await post(403, { error: { id: 'session_refresh_required' }, redirect_browser_to: 'http://h/x' })).toEqual({ kind: 'reauth' });
    expect(await post(403, { error: { id: 'security_csrf_violation' } })).toEqual({ kind: 'restart' });
    expect(await post(410, { error: { id: 'self_service_flow_expired' } })).toEqual({ kind: 'restart' });
  });
  it('posts nested traits with the csrf token to the same-origin action', async () => {
    const f = vi.spyOn(globalThis, 'fetch').mockResolvedValue(jsonRes(200, settingsFlow('success')));
    await submitFlow(flow, { csrf_token: 't', method: 'profile', 'traits.email': 'b@x.test', 'traits.username': 'bo' });
    const [url, init] = f.mock.calls[0]!;
    expect(url).toBe('/.ory/self-service/settings?flow=f1');
    expect(JSON.parse(String((init as RequestInit).body))).toEqual({ csrf_token: 't', method: 'profile', traits: { email: 'b@x.test', username: 'bo' } });
  });
});

describe('outcomeOf', () => {
  it('distinguishes saved from invalid by the flow state', () => {
    expect(outcomeOf({ kind: 'flow', flow: settingsFlow('success') }).kind).toBe('saved');
    expect(outcomeOf({ kind: 'flow', flow: settingsFlow('show_form') }).kind).toBe('invalid');
    expect(outcomeOf({ kind: 'reauth' }).kind).toBe('reauth');
    expect(outcomeOf({ kind: 'redirect', to: '/x' })).toEqual({ kind: 'goto', to: '/x' });
  });
});

describe('FlowSection', () => {
  it('shows only its own group and submits method + nested traits; surfaces re-auth', async () => {
    const f = vi.spyOn(globalThis, 'fetch').mockResolvedValue(jsonRes(403, { error: { id: 'session_refresh_required' } }));
    const onOutcome = vi.fn();
    render(<FlowSection flow={settingsFlow()} section="profile" onOutcome={onOutcome} testId="pf" />);
    expect(screen.getByLabelText('E-mail')).toHaveValue('a@x.test');
    expect(screen.queryByLabelText('New password')).toBeNull();
    fireEvent.change(screen.getByLabelText('E-mail'), { target: { value: 'new@x.test' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save details' }));
    await waitFor(() => expect(onOutcome).toHaveBeenCalled());
    expect(onOutcome.mock.calls[0]![0]).toEqual({ kind: 'reauth' });
    expect(JSON.parse(String((f.mock.calls[0]![1] as RequestInit).body))).toEqual({ csrf_token: 'tok', method: 'profile', traits: { email: 'new@x.test', username: 'ana' } });
  });
  it('renders field and flow-level errors from a returned flow', () => {
    const flow = settingsFlow('show_form');
    flow.ui.nodes[1]!.messages = [{ id: 2, text: 'This email is taken', type: 'error' }];
    flow.ui.messages = [{ id: 3, text: 'Something is off', type: 'error' }];
    render(<FlowSection flow={flow} section="profile" onOutcome={() => {}} testId="pf" />);
    expect(screen.getByText('This email is taken')).toBeInTheDocument();
    expect(screen.getByText('Something is off')).toBeInTheDocument();
  });
});

describe('AvatarSection', () => {
  const file = (type: string, size = 100) => new File([new Uint8Array(size)], 'a.png', { type });
  it('rejects bad files locally and never calls the API', () => {
    const up = vi.spyOn(api, 'uploadAvatar');
    render(withToasts(<AvatarSection me={me()} onProfile={() => {}} />));
    fireEvent.change(screen.getByTestId('avatar-file'), { target: { files: [file('image/gif')] } });
    expect(screen.getByTestId('avatar-error')).toHaveTextContent('PNG, JPEG or WebP');
    fireEvent.change(screen.getByTestId('avatar-file'), { target: { files: [file('image/png', 3 * 1024 * 1024)] } });
    expect(screen.getByTestId('avatar-error')).toHaveTextContent('2 MB');
    expect(up).not.toHaveBeenCalled();
  });
  it('uploads a valid file and reports the new profile', async () => {
    const updated = me({ avatar_v: 4 });
    const up = vi.spyOn(api, 'uploadAvatar').mockResolvedValue(updated);
    const onProfile = vi.fn();
    render(withToasts(<AvatarSection me={me()} onProfile={onProfile} />));
    fireEvent.change(screen.getByTestId('avatar-file'), { target: { files: [file('image/png')] } });
    await waitFor(() => expect(onProfile).toHaveBeenCalledWith(updated));
    expect(up).toHaveBeenCalledTimes(1);
  });
  it('shows server errors, picks presets and removes the picture', async () => {
    vi.spyOn(api, 'uploadAvatar').mockRejectedValue(Object.assign(new Error('x'), {}));
    const preset = vi.spyOn(api, 'chooseAvatarPreset').mockResolvedValue(me({ avatar_v: 9, avatar_preset: 3 }));
    const remove = vi.spyOn(api, 'removeAvatar').mockResolvedValue(me({ avatar_v: 0 }));
    const onProfile = vi.fn();
    const { rerender } = render(withToasts(<AvatarSection me={me({ avatar_v: 9 })} onProfile={onProfile} />));
    fireEvent.click(screen.getByTestId('avatar-preset-3'));
    await waitFor(() => expect(preset).toHaveBeenCalledWith(3));
    // the highlight comes from the profile (so it survives a reload), not from local state
    expect(screen.getByTestId('avatar-preset-3')).toHaveAttribute('aria-pressed', 'false');
    rerender(withToasts(<AvatarSection me={me({ avatar_v: 9, avatar_preset: 3 })} onProfile={onProfile} />));
    expect(screen.getByTestId('avatar-preset-3')).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(screen.getByTestId('avatar-remove'));
    await waitFor(() => expect(remove).toHaveBeenCalled());
    rerender(withToasts(<AvatarSection me={me({ avatar_v: 0 })} onProfile={onProfile} />));
    expect(screen.getByTestId('avatar-remove')).toBeDisabled();
  });
});

describe('recovery flow (QA bug: the returned flow must be rendered, not replaced by a new one)', () => {
  const choose: Flow = {
    id: 'r1',
    type: 'browser',
    state: 'choose_method',
    ui: { action: 'http://localhost:8088/.ory/self-service/recovery?flow=r1', method: 'POST', nodes: [node('default', 'csrf_token', 'hidden', { value: 't' }), node('code', 'email', 'email', { required: true }, 'Email'), node('code', 'method', 'submit', { value: 'code' }, 'Submit')] },
  };
  const sent: Flow = {
    ...choose,
    state: 'sent_email',
    ui: { ...choose.ui, messages: [{ id: 1060003, type: 'info', text: 'An email containing a recovery code has been sent to the email address you provided.' }], nodes: [node('default', 'csrf_token', 'hidden', { value: 't2' }), node('code', 'code', 'text', { required: true }, 'Recovery code'), node('code', 'method', 'submit', { value: 'code' }, 'Submit'), node('code', 'email', 'submit', { value: 'a@x.test' }, 'Resend code')] },
  };

  it('moves from email entry to code entry using the flow Kratos returned', async () => {
    const bodies: Record<string, unknown>[] = [];
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.includes('/self-service/recovery/browser')) return jsonRes(200, choose);
      if (url.includes('/self-service/recovery?flow=r1') && init?.method === 'POST') {
        bodies.push(JSON.parse(String(init.body)));
        // 2nd POST = wrong code: Kratos answers 200 with the same state and an error message
        return jsonRes(200, bodies.length === 1 ? sent : { ...sent, ui: { ...sent.ui, messages: [{ id: 4060006, type: 'error', text: 'The recovery code is invalid or has already been used.' }] } });
      }
      throw new Error(`unexpected ${url}`);
    });
    render(<AuthFlow kind="recovery" />);
    fireEvent.change(await screen.findByLabelText('Email'), { target: { value: 'a@x.test' } });
    fireEvent.click(screen.getByRole('button', { name: 'Submit' }));
    expect(await screen.findByLabelText('Recovery code')).toBeInTheDocument();
    expect(screen.getByText(/recovery code has been sent/i)).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Check your email' })).toBeInTheDocument();
    expect(screen.getByTestId('recovery-form')).toHaveAttribute('data-flow-state', 'sent_email');
    // exactly one flow was created: the submit did not start a new one
    expect(fetchMock.mock.calls.filter(([u]) => String(u).includes('/recovery/browser'))).toHaveLength(1);
    // a wrong code shows Kratos' message, and the code step does not re-send the email field (that would resend instead of verify)
    fireEvent.change(screen.getByLabelText('Recovery code'), { target: { value: '000000' } });
    fireEvent.click(screen.getByRole('button', { name: 'Submit' }));
    expect(await screen.findByText(/code is invalid/i)).toBeInTheDocument();
    expect(bodies[0]).toMatchObject({ method: 'code', email: 'a@x.test' });
    expect(bodies[1]).toMatchObject({ method: 'code', code: '000000' });
    expect(bodies[1]).not.toHaveProperty('email');
  });

  it('sends the code with method=code and follows the redirect to settings', async () => {
    const go = vi.spyOn(nav, 'go').mockImplementation(() => {});
    history.replaceState(null, '', '/auth/recovery?flow=r1');
    const posts: unknown[] = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.includes('/self-service/recovery/flows')) return jsonRes(200, sent);
      if (init?.method === 'POST') {
        posts.push(JSON.parse(String(init.body)));
        return jsonRes(422, { error: { id: 'browser_location_change_required' }, redirect_browser_to: `${location.origin}/settings?flow=s9` });
      }
      throw new Error(`unexpected ${url}`);
    });
    render(<AuthFlow kind="recovery" />);
    fireEvent.change(await screen.findByLabelText('Recovery code'), { target: { value: '123456' } });
    fireEvent.click(screen.getByRole('button', { name: 'Submit' }));
    await waitFor(() => expect(go).toHaveBeenCalledWith('/settings?flow=s9'));
    expect(posts[0]).toMatchObject({ method: 'code', code: '123456', csrf_token: 't2' });
    expect(posts[0]).not.toHaveProperty('email'); // the earlier step's email must not leak into the code step (Kratos would resend)
    history.replaceState(null, '', '/');
  });

  it('titles follow the flow state', () => {
    expect(titleFor('recovery', choose).title).toBe('Recover account');
    expect(titleFor('recovery', sent).title).toBe('Check your email');
    expect(titleFor('login', { ...choose, refresh: true }).title).toMatch(/Confirm/);
  });
});

describe('SettingsApp', () => {
  const mockBackend = (settingsPost: () => Response) =>
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      if (url.endsWith('/api/me') && method === 'GET') return jsonRes(200, { profile: me({ avatar_v: 2 }), avatar_token: 'tok123' });
      if (url.includes('/self-service/settings/browser')) return jsonRes(200, settingsFlow());
      if (url.includes('/self-service/settings') && method === 'POST') return settingsPost();
      throw new Error(`unexpected ${method} ${url}`);
    });

  it('renders every section and the current picture', async () => {
    mockBackend(() => jsonRes(200, settingsFlow('success')));
    render(<SettingsApp />);
    expect(await screen.findByText('Profile picture')).toBeInTheDocument();
    expect(screen.getByText('Display name', { selector: 'h3, h2, h4, span, div' })).toBeInTheDocument();
    expect(screen.getByText('Username & email')).toBeInTheDocument();
    expect(screen.getByText('Password')).toBeInTheDocument();
    expect(screen.getAllByTestId('me-name')[0]).toHaveTextContent('Ana');
    const imgs = document.querySelectorAll('img[src^="/api/avatars/u1"]');
    expect(imgs.length).toBeGreaterThan(0);
  });

  it('guides the user through re-login when Kratos wants a recent login, then back to /settings', async () => {
    const go = vi.spyOn(nav, 'go').mockImplementation(() => {});
    mockBackend(() => jsonRes(403, { error: { id: 'session_refresh_required' } }));
    render(<SettingsApp />);
    fireEvent.change(await screen.findByLabelText('New password'), { target: { value: 'a-new-Password-1' } });
    fireEvent.click(screen.getByRole('button', { name: 'Change password' }));
    const modal = await screen.findByTestId('reauth-modal');
    expect(modal).toHaveTextContent(/log in again/i);
    fireEvent.click(screen.getByTestId('reauth-continue'));
    expect(go).toHaveBeenCalledWith('/auth/login?refresh=true&return=%2Fsettings');
  });

  it('after a successful change refreshes the profile and replaces the flow with a fresh one', async () => {
    const f = mockBackend(() => jsonRes(200, settingsFlow('success')));
    render(<SettingsApp />);
    fireEvent.change(await screen.findByLabelText('New password'), { target: { value: 'a-new-Password-1' } });
    fireEvent.click(screen.getByRole('button', { name: 'Change password' }));
    expect(await screen.findByText('Password changed')).toBeInTheDocument();
    await waitFor(() => expect(f.mock.calls.filter(([u]) => String(u).includes('/settings/browser'))).toHaveLength(2));
    expect(f.mock.calls.filter(([u, i]) => String(u).endsWith('/api/me') && (i?.method ?? 'GET') === 'GET').length).toBeGreaterThanOrEqual(2);
  });

  it('saves the display name through the API', async () => {
    mockBackend(() => jsonRes(200, settingsFlow('success')));
    const upd = vi.spyOn(api, 'updateMe').mockResolvedValue(me({ display_name: 'Ana B', avatar_v: 2 }));
    render(<SettingsApp />);
    fireEvent.change(await screen.findByTestId('display-name-input'), { target: { value: ' Ana B ' } });
    fireEvent.click(screen.getByTestId('display-name-save'));
    await waitFor(() => expect(upd).toHaveBeenCalledWith('Ana B'));
    expect(await screen.findByText('Display name saved')).toBeInTheDocument();
  });
});
