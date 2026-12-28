import type { AiProviderName } from '@kasuwa/shared-types';
import type { TokenUsage } from './provider.js';

/** US dollars per million tokens, which equals millionths of a dollar per token. */
interface Price {
  /** First day of this price. */
  from?: string;
  input: number;
  cachedInput: number;
  output: number;
}

export interface ModelInfo {
  provider: AiProviderName;
  label: string;
  /** Oldest first. */
  prices: [Price, ...Price[]];
}

/**
 * Models that agents can use, the preferred one of each provider first. Prices were read from the
 * providers' pages on 27 December 2026. To add a model, add it here with its price.
 */
export const MODELS: Record<string, ModelInfo> = {
  'gemini-3.5-flash-lite': {
    provider: 'gemini',
    label: 'Gemini 3.5 Flash-Lite',
    prices: [{ input: 0.3, cachedInput: 0.03, output: 2.5 }],
  },
  'gemini-3.8-flash': {
    provider: 'gemini',
    label: 'Gemini 3.8 Flash',
    prices: [
      { input: 0.75, cachedInput: 0.075, output: 3.75 },
      { from: '2027-01-01', input: 1.5, cachedInput: 0.15, output: 7.5 },
    ],
  },
  // Caching is not requested from Anthropic, so there are no cached tokens to price.
  'claude-opus-5-6': {
    provider: 'anthropic',
    label: 'Claude Opus 5.6',
    prices: [{ input: 4, cachedInput: 4, output: 20 }],
  },
  'claude-sonnet-5-6': {
    provider: 'anthropic',
    label: 'Claude Sonnet 5.6',
    prices: [{ input: 2, cachedInput: 2, output: 10 }],
  },
  'claude-haiku-5-5': {
    provider: 'anthropic',
    label: 'Claude Haiku 5.5',
    prices: [{ input: 0.1, cachedInput: 0.1, output: 0.5 }],
  },
  'gpt-6.2-sol': {
    provider: 'openai',
    label: 'GPT-6.2 Sol',
    prices: [{ input: 2, cachedInput: 0.1, output: 10 }],
  },
  'gpt-6.1-terra': {
    provider: 'openai',
    label: 'GPT-6.1 Terra',
    prices: [{ input: 1, cachedInput: 0.05, output: 5 }],
  },
  'gpt-6-luna': {
    provider: 'openai',
    label: 'GPT-6 Luna',
    prices: [{ input: 0.1, cachedInput: 0.01, output: 0.5 }],
  },
};

/** In millionths of a US dollar, rounded up. */
export function costMicros(model: string, usage: TokenUsage, at = new Date()): number {
  const info = MODELS[model];
  if (!info) throw new Error(`No price is known for the model ${model}`);
  const price = info.prices.findLast(({ from }) => !from || new Date(from) <= at) ?? info.prices[0];
  return Math.ceil(
    (usage.input - usage.cachedInput) * price.input +
      usage.cachedInput * price.cachedInput +
      usage.output * price.output,
  );
}
