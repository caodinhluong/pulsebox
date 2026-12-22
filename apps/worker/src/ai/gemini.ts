import {
  AIAnalysisResultSchema,
  EMBEDDING_DIM,
  l2Normalize,
} from '@pulsebox/shared';
import type { AIProvider, AnalyzeParams } from './types.js';
import { LocalSemanticProvider } from './local.js';

export class GeminiAIProvider implements AIProvider {
  readonly name = 'gemini';
  private readonly fallback = new LocalSemanticProvider();

  constructor(
    private readonly apiKey: string,
    private readonly model: string,
  ) {}

  async analyzeFeedback(params: AnalyzeParams) {
    try {
      const prompt = `Classify this product user feedback and return STRICT JSON matching:
{"category":"bug|feature|ux|performance|pricing|praise","urgency":"low|medium|high|critical","sentimentScore":-1.0 to 1.0,"summary":"<=160 chars","suggestedTitle":"short cluster title <=80 chars","tags":["up to 4 short tags"]}
Rating: ${params.rating ?? 'none'}
Hint: ${params.hintCategory ?? 'none'}
Captured runtime errors: ${JSON.stringify(params.context?.consoleErrors ?? [])}
Feedback text: ${params.text}`;

      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${this.model}:generateContent?key=${this.apiKey}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents: [{ parts: [{ text: prompt }] }],
            generationConfig: {
              responseMimeType: 'application/json',
              temperature: 0.1,
            },
          }),
          signal: AbortSignal.timeout(12_000),
        },
      );
      if (!res.ok) throw new Error(`Gemini HTTP ${res.status}`);
      const json = (await res.json()) as {
        candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
      };
      const raw = json.candidates?.[0]?.content?.parts?.[0]?.text;
      if (!raw) throw new Error('Empty Gemini output');
      return AIAnalysisResultSchema.parse(JSON.parse(raw));
    } catch (err) {
      console.warn('[pulsebox-worker] Gemini classify failed, falling back to local:', err);
      return this.fallback.analyzeFeedback(params);
    }
  }

  async embedText(text: string): Promise<number[]> {
    try {
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/text-embedding-004:embedContent?key=${this.apiKey}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            model: 'models/text-embedding-004',
            content: { parts: [{ text }] },
            outputDimensionality: EMBEDDING_DIM,
          }),
          signal: AbortSignal.timeout(10_000),
        },
      );
      if (!res.ok) throw new Error(`Gemini embed HTTP ${res.status}`);
      const json = (await res.json()) as { embedding?: { values?: number[] } };
      const values = json.embedding?.values;
      if (!values || values.length !== EMBEDDING_DIM) {
        throw new Error('Unexpected Gemini embedding shape');
      }
      return l2Normalize(values);
    } catch (err) {
      console.warn('[pulsebox-worker] Gemini embed failed, falling back to local:', err);
      return this.fallback.embedText(text);
    }
  }
}
