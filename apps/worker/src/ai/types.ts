import type {
  AIAnalysisResult,
  FeedbackCategory,
  FeedbackContext,
} from '@pulsebox/shared';

export interface AnalyzeParams {
  text: string;
  rating?: number | null;
  hintCategory?: FeedbackCategory | null;
  context?: FeedbackContext | null;
}

export interface AIProvider {
  readonly name: string;
  analyzeFeedback(params: AnalyzeParams): Promise<AIAnalysisResult>;
  embedText(text: string): Promise<number[]>;
}
