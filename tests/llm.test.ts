import { afterEach, describe, expect, it, vi } from 'vitest';
import { askModel } from '../src/llm.ts';

const config = { OPENROUTER_API_KEY: 'test-only', OPENROUTER_MODEL: 'test/model', OPENROUTER_BASE_URL: 'https://openrouter.ai/api/v1' };
afterEach(() => vi.unstubAllGlobals());

describe('OpenRouter', () => {
  it('sends the configured model and reports usage', async () => {
    const fetch = vi.fn(async () => Response.json({ choices: [{ message: { content: 'hello' } }], usage: { prompt_tokens: 12, completion_tokens: 3 } }));
    vi.stubGlobal('fetch', fetch);
    expect(await askModel(config, 'system', 'user', 200)).toEqual({ text: 'hello', usage: { inputTokens: 12, outputTokens: 3 } });
    const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://openrouter.ai/api/v1/chat/completions');
    expect(new Headers(init.headers).get('Authorization')).toBe('Bearer test-only');
    expect(JSON.parse(init.body as string)).toMatchObject({ model: 'test/model', max_tokens: 200 });
  });
  it('fails closed without configuration or HTTPS', async () => {
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    await expect(askModel({}, '', '')).rejects.toThrow('not configured');
    await expect(askModel({ ...config, OPENROUTER_BASE_URL: 'http://example.com' }, '', '')).rejects.toThrow('HTTPS');
    expect(fetch).not.toHaveBeenCalled();
  });
  it('does not switch providers on errors or accept empty replies', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(new Response('secret', { status: 429 })).mockResolvedValueOnce(Response.json({ choices: [] })));
    await expect(askModel(config, '', '')).rejects.toThrow('HTTP 429');
    await expect(askModel(config, '', '')).rejects.toThrow('no text');
  });
});
