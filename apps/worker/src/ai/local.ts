import { localAnalyzeFeedback, localEmbedText } from '@pulsebox/shared';
import type { AIProvider, AnalyzeParams } from './types.js';

export class LocalSemanticProvider implements AIProvider {
  readonly name = 'local';

  async analyzeFeedback(params: AnalyzeParams) {
    return localAnalyzeFeedback({
      text: params.text,
      rating: params.rating ?? undefined,
      hintCategory: params.hintCategory ?? undefined,
      context: params.context ?? undefined,
    });
  }

  async embedText(text: string): Promise<number[]> {
    return localEmbedText(text);
  }
}
