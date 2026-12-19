import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError, customFetch, setUnauthorizedHandler } from '../api/mutator';

describe('api mutator (customFetch)', () => {
  afterEach(() => {
    setUnauthorizedHandler(null);
    vi.restoreAllMocks();
  });

  it('preserves X-Requested-With and Content-Type alongside custom headers', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );

    const res = await customFetch<{ ok: boolean }>('/api/polls', {
      method: 'POST',
      headers: { 'X-Custom-Header': 'demo' },
      body: JSON.stringify({ pollUrl: 'https://timeful.app/e/abc' }),
    });

    expect(res).toEqual({ ok: true });
    const [, init] = fetchMock.mock.calls[0]!;
    const headers = init?.headers as Headers;
    expect(headers.get('X-Requested-With')).toBe('XMLHttpRequest');
    expect(headers.get('Content-Type')).toBe('application/json');
    expect(headers.get('X-Custom-Header')).toBe('demo');
    expect(init?.credentials).toBe('include');
  });

  it('parses RFC 7807 ProblemDetails detail/title on errors', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({
          title: 'Bad Request',
          detail: 'Buffer minutes must be between 0 and 180.',
        }),
        {
          status: 400,
          headers: { 'Content-Type': 'application/problem+json' },
        },
      ),
    );

    await expect(customFetch('/api/settings', { method: 'PUT' })).rejects.toThrowError(
      new ApiError('Buffer minutes must be between 0 and 180.', 400),
    );
  });

  it('invokes unauthorized handler on HTTP 401 for workspace endpoints', async () => {
    const onUnauth = vi.fn();
    setUnauthorizedHandler(onUnauth);

    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ error: 'Session expired' }), {
        status: 401,
        headers: { 'Content-Type': 'application/json' },
      }),
    );

    await expect(customFetch('/api/polls')).rejects.toMatchObject({ status: 401 });
    expect(onUnauth).toHaveBeenCalledTimes(1);
  });

  it('preserves server error message and skips unauthorized handler on /api/auth/login 401', async () => {
    const onUnauth = vi.fn();
    setUnauthorizedHandler(onUnauth);

    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ error: 'Invalid email or password.' }), {
        status: 401,
        headers: { 'Content-Type': 'application/json' },
      }),
    );

    await expect(
      customFetch('/api/auth/login', { method: 'POST', body: JSON.stringify({}) }),
    ).rejects.toThrowError(new ApiError('Invalid email or password.', 401));
    expect(onUnauth).not.toHaveBeenCalled();
  });
});
