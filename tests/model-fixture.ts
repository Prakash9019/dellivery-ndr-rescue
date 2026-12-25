import { afterEach, vi } from 'vitest';

export const modelConfig = {
  OPENROUTER_API_KEY: 'test-only',
  OPENROUTER_MODEL: 'test/model',
  OPENROUTER_BASE_URL: 'https://openrouter.ai/api/v1',
};

export function mockModel(reply: (user: string) => string) {
  vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => {
    const body = JSON.parse(init.body as string) as { messages: { content: string }[] };
    return Response.json({ choices: [{ message: { content: reply(body.messages[1].content) } }] });
  });
  return modelConfig;
}
afterEach(() => vi.unstubAllGlobals());
