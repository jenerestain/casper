import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiClient, ApiError } from './api';

afterEach(() => vi.restoreAllMocks());

describe('wsTicket timeout', () => {
  it('passes a 10 s abort signal and reports a hung request as a network error (status 0)', async () => {
    const ctl = new AbortController();
    const timeout = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(ctl.signal);
    const fetchImpl = vi.fn((_url: string, init?: RequestInit) =>
      new Promise<Response>((_res, rej) => {
        init?.signal?.addEventListener('abort', () => rej(new DOMException('timed out', 'TimeoutError')));
      }),
    );
    const api = new ApiClient({ fetchImpl: fetchImpl as unknown as typeof fetch, apiBase: '/api', apiKey: () => 'k' });
    const p = api.wsTicket();
    ctl.abort();
    const err = (await p.catch((e: unknown) => e)) as ApiError;
    expect(timeout).toHaveBeenCalledWith(10_000);
    expect(err).toBeInstanceOf(ApiError);
    expect(err.status).toBe(0);
    expect(err.code).toBe('network');
  });

  it('other calls are not time-limited', async () => {
    const timeout = vi.spyOn(AbortSignal, 'timeout');
    const fetchImpl = vi.fn(async () => new Response('{"profile":{}}', { status: 200 }));
    const api = new ApiClient({ fetchImpl: fetchImpl as unknown as typeof fetch, apiBase: '/api', apiKey: () => 'k' });
    await api.me();
    expect(timeout).not.toHaveBeenCalled();
  });
});
