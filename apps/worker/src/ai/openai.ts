import {
  AIAnalysisResultSchema,
  EMBEDDING_DIM,
  l2Normalize,
} from '@pulsebox/shared';
import type { AIProvider, AnalyzeParams } from './types.js';
import { LocalSemanticProvider } from './local.js';

export class OpenAIProvider implements AIProvider {
  readonly name = 'openai';
  private readonly fallback = new LocalSemanticProvider();

  constructor(
    private readonly apiKey: string,
    private readonly model: string,
  ) {}

  async analyzeFeedback(params: AnalyzeParams) {
    try {
      const res = await fetch('https://api.openai.com/v1/chat/completions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${this.apiKey}`,
        },
        body: JSON.stringify({
          model: this.model,
          temperature: 0.1,
          response_format: { type: 'json_object' },
          messages: [
            {
              role: 'system',
              content:
                'Return strict JSON: {"category":"bug|feature|ux|performance|pricing|praise","urgency":"low|medium|high|critical","sentimentScore":number(-1..1),"summary":string,"suggestedTitle":string,"tags":string[]}',
            },
            {
              role: 'user',
              content: `Rating: ${params.rating ?? 'none'}\nHint: ${params.hintCategory ?? 'none'}\nErrors: ${JSON.stringify(params.context?.consoleErrors ?? [])}\nFeedback: ${params.text}`,
            },
          ],
        }),
        signal: AbortSignal.timeout(12_000),
      });
      if (!res.ok) throw new Error(`OpenAI HTTP ${res.status}`);
      const json = (await res.json()) as {
        choices?: Array<{ message?: { content?: string } }>;
      };
      const raw = json.choices?.[0]?.message?.content;
      if (!raw) throw new Error('Empty OpenAI response');
      return AIAnalysisResultSchema.parse(JSON.parse(raw));
    } catch (err) {
      console.warn('[pulsebox-worker] OpenAI classify failed, falling back to local:', err);
      return this.fallback.analyzeFeedback(params);
    }
  }

  async embedText(text: string): Promise<number[]> {
    try {
      const res = await fetch('https://api.openai.com/v1/embeddings', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${this.apiKey}`,
        },
        body: JSON.stringify({
          model: 'text-embedding-3-small',
          input: text,
          dimensions: EMBEDDING_DIM,
        }),
        signal: AbortSignal.timeout(10_000),
      });
      if (!res.ok) throw new Error(`OpenAI embed HTTP ${res.status}`);
      const json = (await res.json()) as {
        data?: Array<{ embedding?: number[] }>;
      };
      const values = json.data?.[0]?.embedding;
      if (!values || values.length !== EMBEDDING_DIM) {
        throw new Error('Unexpected OpenAI embedding shape');
      }
      return l2Normalize(values);
    } catch (err) {
      console.warn('[pulsebox-worker] OpenAI embed failed, falling back to local:', err);
      return this.fallback.embedText(text);
    }
  }
}
