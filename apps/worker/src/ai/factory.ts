import type { WorkerConfig } from '../config.js';
import type { AIProvider } from './types.js';
import { LocalSemanticProvider } from './local.js';
import { GeminiAIProvider } from './gemini.js';
import { OpenAIProvider } from './openai.js';

export function createAIProvider(config: WorkerConfig): AIProvider {
  if (config.aiProvider === 'local') {
    return new LocalSemanticProvider();
  }
  if (
    (config.aiProvider === 'gemini' || config.aiProvider === 'auto') &&
    config.geminiApiKey
  ) {
    return new GeminiAIProvider(config.geminiApiKey, config.geminiModel);
  }
  if (
    (config.aiProvider === 'openai' || config.aiProvider === 'auto') &&
    config.openaiApiKey
  ) {
    return new OpenAIProvider(config.openaiApiKey, config.openaiModel);
  }
  return new LocalSemanticProvider();
}
