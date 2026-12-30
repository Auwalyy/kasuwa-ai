import type { AgentOptionsDto, AiProviderName } from '@kasuwa/shared-types';
import type { Env } from '../config/env.js';
import { AnthropicProvider } from './anthropic.js';
import { MODELS } from './catalogue.js';
import { GeminiProvider } from './gemini.js';
import { OpenAiProvider } from './openai.js';
import type { AiProvider } from './provider.js';

/** Providers that have a key. */
export type AiProviders = Partial<Record<AiProviderName, AiProvider>>;

export function createAiProviders(env: Env): AiProviders {
  return {
    ...(env.GEMINI_API_KEY && { gemini: new GeminiProvider(env.GEMINI_API_KEY) }),
    ...(env.ANTHROPIC_API_KEY && { anthropic: new AnthropicProvider(env.ANTHROPIC_API_KEY) }),
    ...(env.OPENAI_API_KEY && { openai: new OpenAiProvider(env.OPENAI_API_KEY) }),
  };
}

export function providerFor(providers: AiProviders, model: string): AiProvider | undefined {
  const info = MODELS[model];
  return info && providers[info.provider];
}

export function agentOptions(
  providers: AiProviders,
  preferred?: string,
  disabled: string[] = [],
): AgentOptionsDto {
  const models = Object.entries(MODELS)
    .filter(([id, { provider }]) => providers[provider] && !disabled.includes(id))
    .map(([id, { label, provider }]) => ({ id, label, provider }));
  const chosen = models.find((m) => m.id === preferred) ?? models[0];
  return { models, defaultModel: chosen?.id ?? null };
}
