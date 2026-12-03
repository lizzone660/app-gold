import type { EconomicCalendarEvent } from './analysisTypes.ts';
import type { NewsBlackoutConfig, NewsBlackoutStatus, SignalDecisionSnapshot } from './signalTypes.ts';

export type NewsRelevance = 'GOLD_DIRECT' | 'FED_MACRO' | 'BROADER_MARKET';

export interface GoldNewsArticle {
  id: string;
  title: string;
  summary: string;
  url: string;
  publisher: string;
  sourceFeed: 'BIQUOTE_NEWS' | 'GOOGLE_NEWS_RSS' | 'FEDERAL_RESERVE_RSS';
  publishedAt: string;
  relevance: NewsRelevance;
  tags: string[];
}

export interface NewsSourceDiagnostic {
  source: string;
  ok: boolean;
  articleCount: number;
  fetchedAt: string;
  error: string | null;
}

export interface GoldNewsIntelligencePayload {
  fetchedAt: string;
  articles: GoldNewsArticle[];
  calendarEvents: EconomicCalendarEvent[];
  calendarAvailable: boolean;
  calendarError: string | null;
  blackoutConfig: NewsBlackoutConfig;
  blackoutStatus: NewsBlackoutStatus;
  sourceDiagnostics: NewsSourceDiagnostic[];
}

export interface GeminiAnalystScenario {
  condition: string;
  bias: string;
  invalidation: string;
}

export interface GeminiAnalystBriefing {
  generatedAt: string;
  model: string;
  dataTimestamp: string;
  decisionExplained: SignalDecisionSnapshot['decision'];
  headlineSummary: string;
  observedFacts: string[];
  technicalInterpretations: string[];
  conditionalScenarios: GeminiAnalystScenario[];
  newsAndMacroContext: string;
  unavailableDataNotice: string;
  answer: string;
}
