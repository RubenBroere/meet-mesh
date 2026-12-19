const DEFAULT_TIMEOUT_MS = 20_000;

let unauthorizedHandler: (() => void) | null = null;

export function setUnauthorizedHandler(handler: (() => void) | null): void {
  unauthorizedHandler = handler;
}

export class ApiError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }
}

function buildHeaders(init?: RequestInit): Headers {
  const headers = new Headers(init?.headers);
  headers.set('X-Requested-With', 'XMLHttpRequest');
  if (init?.body !== undefined && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  return headers;
}

async function parseResponseBody(response: Response): Promise<unknown> {
  const contentType = (response.headers.get('content-type') ?? '').toLowerCase();
  const isJson =
    contentType.includes('application/json') ||
    contentType.includes('application/problem+json') ||
    contentType.includes('+json');

  const rawText = await response.text();
  if (!rawText) {
    return null;
  }

  if (isJson) {
    try {
      return JSON.parse(rawText) as unknown;
    } catch {
      return rawText;
    }
  }

  return rawText;
}

function extractErrorMessage(body: unknown, status: number): string {
  if (typeof body === 'object' && body !== null) {
    const record = body as Record<string, unknown>;
    if (typeof record.error === 'string' && record.error.trim().length > 0) {
      return record.error;
    }
    if (typeof record.detail === 'string' && record.detail.trim().length > 0) {
      return record.detail;
    }
    if (typeof record.title === 'string' && record.title.trim().length > 0) {
      return record.title;
    }
  }

  if (typeof body === 'string' && body.trim().length > 0) {
    return body;
  }

  return `Request failed with HTTP ${status}`;
}

const CREDENTIAL_AUTH_PATHS = [
  '/api/auth/login',
  '/api/auth/tokens/validate',
  '/api/auth/invite/accept',
  '/api/auth/reset-password/complete',
  '/api/auth/account/change-password',
];

function isCredentialAuthUrl(url: string): boolean {
  return CREDENTIAL_AUTH_PATHS.some((path) => url === path || url.endsWith(path));
}

export async function customFetch<T>(url: string, init?: RequestInit): Promise<T> {
  const { headers: _ignoredHeaders, signal: externalSignal, ...rest } = init ?? {};
  void _ignoredHeaders;

  const controller = new AbortController();
  const timeoutId = globalThis.setTimeout(() => controller.abort(), DEFAULT_TIMEOUT_MS);

  const onExternalAbort = () => controller.abort();
  if (externalSignal) {
    if (externalSignal.aborted) {
      controller.abort();
    } else {
      externalSignal.addEventListener('abort', onExternalAbort, { once: true });
    }
  }

  try {
    const response = await fetch(url, {
      ...rest,
      credentials: 'include',
      headers: buildHeaders(init),
      signal: controller.signal,
    });

    if (response.status === 401 && !isCredentialAuthUrl(url)) {
      unauthorizedHandler?.();
      throw new ApiError('Your session has expired. Please sign in again.', 401);
    }

    if (response.status === 204) {
      return undefined as T;
    }

    const body = await parseResponseBody(response);

    if (!response.ok) {
      throw new ApiError(extractErrorMessage(body, response.status), response.status);
    }

    return body as T;
  } finally {
    globalThis.clearTimeout(timeoutId);
    externalSignal?.removeEventListener('abort', onExternalAbort);
  }
}

export default customFetch;
