import { describe, expect, it } from 'vitest';
import {
  detectProvider,
  isSafeHttpUrl,
  supportsBufferOverlapAsMaybe,
} from '../utils/pollUrl';

describe('pollUrl utilities', () => {
  it('detects supported poll providers strictly by hostname', () => {
    expect(detectProvider('https://lettucemeet.com/l/abc123')).toBe('LettuceMeet');
    expect(detectProvider('https://www.lettucemeet.com/event/xyz')).toBe('LettuceMeet');
    expect(detectProvider('https://datumprikker.nl/p/xyz')).toBe('Datumprikker');
    expect(detectProvider('https://www.datumprikker.com/afspraak/dinner')).toBe('Datumprikker');
    expect(detectProvider('https://timeful.app/e/12345')).toBe('Timeful');
    expect(detectProvider('https://schej.it/e/legacy')).toBe('Timeful');
  });

  it('rejects lookalike hostnames and non-HTTP schemes', () => {
    expect(detectProvider('https://evil-lettucemeet.com/l/abc')).toBeNull();
    expect(detectProvider('https://lettucemeet.com.evil.example/l/abc')).toBeNull();
    expect(detectProvider('https://example.com/?ref=timeful.app')).toBeNull();
    expect(detectProvider('javascript:alert(1)//lettucemeet.com')).toBeNull();
    expect(detectProvider('')).toBeNull();
  });

  it('validates safe HTTP(S) URLs and rejects javascript/data URLs', () => {
    expect(isSafeHttpUrl('https://timeful.app/e/abc')).toBe(true);
    expect(isSafeHttpUrl('http://localhost:8080/feed.ics')).toBe(true);
    expect(isSafeHttpUrl('javascript:alert(1)')).toBe(false);
    expect(isSafeHttpUrl('data:text/html,<script>alert(1)</script>')).toBe(false);
    expect(isSafeHttpUrl('not a url')).toBe(false);
  });

  it('identifies buffer-overlap-as-maybe support by provider', () => {
    expect(supportsBufferOverlapAsMaybe('Datumprikker')).toBe(true);
    expect(supportsBufferOverlapAsMaybe('Timeful')).toBe(true);
    expect(supportsBufferOverlapAsMaybe('LettuceMeet')).toBe(false);
    expect(supportsBufferOverlapAsMaybe(null)).toBe(false);
  });
});
