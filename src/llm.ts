/** OpenRouter is the only external model provider. Configuration stays in the Worker. */
import type { Usage } from './understand.ts';

export interface ModelConfig {
  OPENROUTER_API_KEY?: string;
  OPENROUTER_MODEL?: string;
  OPENROUTER_BASE_URL?: string;
}

interface Completion {
  choices?: { message?: { content?: string } }[];
  usage?: { prompt_tokens?: number; completion_tokens?: number; cost?: number };
}

export async function askModel(env: ModelConfig, system: string, user: string, maxTokens = 400, seconds = 10): Promise<{ text: string; usage: Usage }> {
  if (!env.OPENROUTER_API_KEY || !env.OPENROUTER_MODEL || !env.OPENROUTER_BASE_URL) {
    throw new Error('OpenRouter is not configured');
  }
  const base = new URL(env.OPENROUTER_BASE_URL);
  if (base.protocol !== 'https:' || base.username || base.password || base.search || base.hash) {
    throw new Error('OpenRouter requires an HTTPS base URL');
  }
  const response = await fetch(base.href.replace(/\/+$/, '') + '/chat/completions', {
    method: 'POST',
    headers: { Authorization: `Bearer ${env.OPENROUTER_API_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: env.OPENROUTER_MODEL,
      messages: [{ role: 'system', content: system }, { role: 'user', content: user }],
      max_tokens: maxTokens, temperature: 0,
    }),
    signal: AbortSignal.timeout(seconds * 1000),
  });
  // Never include upstream response bodies in errors or logs.
  if (!response.ok) throw new Error(`OpenRouter returned HTTP ${response.status}`);
  const result = await response.json() as Completion;
  const text = result.choices?.[0]?.message?.content;
  if (typeof text !== 'string' || !text.trim()) throw new Error('OpenRouter returned no text');
  const cost = result.usage?.cost;
  return { text, usage: { inputTokens: result.usage?.prompt_tokens ?? 0, outputTokens: result.usage?.completion_tokens ?? 0,
    ...(typeof cost === 'number' && Number.isFinite(cost) && cost >= 0 ? { costUsd: cost } : {}) } };
}
