import type { PollProvider } from '../types';

const LETTUCEMEET_HOSTS = new Set(['lettucemeet.com', 'www.lettucemeet.com']);
const DATUMPRIKKER_HOSTS = new Set([
  'datumprikker.nl',
  'www.datumprikker.nl',
  'datumprikker.com',
  'www.datumprikker.com',
]);
const TIMEFUL_HOSTS = new Set(['timeful.app', 'www.timeful.app', 'schej.it', 'www.schej.it']);

/**
 * Strictly parses a poll URL using the WHATWG URL parser and matches exact hostnames
 * (aligning with backend PollUrlParser.cs).
 */
export function detectProvider(rawUrl: string): PollProvider | null {
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;

  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return null;
    }

    const host = parsed.hostname.toLowerCase();
    if (LETTUCEMEET_HOSTS.has(host)) return 'LettuceMeet';
    if (DATUMPRIKKER_HOSTS.has(host)) return 'Datumprikker';
    if (TIMEFUL_HOSTS.has(host)) return 'Timeful';
    return null;
  } catch {
    return null;
  }
}

export function supportsBufferOverlapAsMaybe(provider: PollProvider | null): boolean {
  return provider === 'Datumprikker' || provider === 'Timeful';
}

export function isSafeHttpUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}
