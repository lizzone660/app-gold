import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import type { Analysis200Evaluation, MacroCrossMarketContext, SmcEvaluation } from '../src/shared/analysisTypes.ts';
import type { FullIndicatorEvaluation } from '../src/shared/indicatorTypes.ts';
import type { ConnectionHealth, NormalizedTick } from '../src/shared/marketTypes.ts';
import type { GeminiAnalystBriefing, GoldNewsIntelligencePayload } from '../src/shared/newsTypes.ts';
import type { SignalDecisionSnapshot } from '../src/shared/signalTypes.ts';

const GEMINI_MODEL = 'gemini-4-hydrogen';

export interface AnalystContextInput {
  question?: string;
  tick: NormalizedTick | null;
  health: ConnectionHealth;
  indicators: FullIndicatorEvaluation;
  smc: SmcEvaluation;
  analysis200: Analysis200Evaluation;
  signalSnapshot: SignalDecisionSnapshot;
  macro: MacroCrossMarketContext;
  news: GoldNewsIntelligencePayload;
}

const BRIEFING_RESPONSE_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    headlineSummary: {
      type: Type.STRING,
      description: 'Concise 1-2 sentence institutional summary of the current XAUUSD market state and verdict.',
    },
    observedFacts: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
      description: 'Strictly verified, timestamped facts from the provided JSON snapshot (prices, spread, quote age, indicator readings, calendar releases, news timestamps).',
    },
    technicalInterpretations: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
      description: 'Analytical interpretation of SMC structure, Market Power, MTF confluence, and volatility regime.',
    },
    conditionalScenarios: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          condition: { type: Type.STRING },
          bias: { type: Type.STRING },
          invalidation: { type: Type.STRING },
        },
        required: ['condition', 'bias', 'invalidation'],
      },
      description: 'If/then market scenarios with explicit invalidation levels. Never promise profits or certainty.',
    },
    newsAndMacroContext: {
      type: Type.STRING,
      description: 'Grounded synthesis of XAGUSD, DXY, scheduled USD economic events, blackout state, and live news headlines.',
    },
    unavailableDataNotice: {
      type: Type.STRING,
      description: 'Explicit mention of missing institutional feeds (e.g., OTC volume=0, no COMEX OI/COT/US10Y) so users understand blind spots.',
    },
    answer: {
      type: Type.STRING,
      description: 'Direct explanation of the current BUY/SELL/WAIT/NO TRADE decision and answer to any specific user question.',
    },
  },
  required: [
    'headlineSummary',
    'observedFacts',
    'technicalInterpretations',
    'conditionalScenarios',
    'newsAndMacroContext',
    'unavailableDataNotice',
    'answer',
  ],
};

export async function generateGoldAnalystBriefing(
  ctx: AnalystContextInput
): Promise<GeminiAnalystBriefing> {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    throw new Error(
      'GEMINI_API_KEY is not configured in server secrets. Set it in Settings > Secrets to enable the AI Gold Analyst.'
    );
  }

  const ai = new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });

  // Compact grounded telemetry snapshot so prompt stays crisp, accurate, and deterministic
  const compactPayload = {
    evaluatedAt: new Date().toISOString(),
    userQuestion: ctx.question?.trim() || 'Provide a complete live XAUUSD M1 scalping & macro intelligence briefing explaining the current signal decision.',
    marketData: {
      symbol: 'XAUUSD',
      source: ctx.health.source ?? 'ScoreCM.com',
      exchange: ctx.health.exchange ?? 'OTC',
      feedStatus: ctx.health.status,
      quoteAgeMs: ctx.health.quoteAgeMs,
      signalGate: ctx.health.signalGate,
      bid: ctx.tick?.bid ?? null,
      ask: ctx.tick?.ask ?? null,
      mid: ctx.tick?.mid ?? null,
      spreadUsd: ctx.tick?.spread ?? null,
      dayDiffPercent: ctx.tick?.dayDiffPercent ?? null,
      providerTimestamp: ctx.tick?.providerTimestamp ?? null,
    },
    signalEngineDecision: {
      id: ctx.signalSnapshot.id,
      decision: ctx.signalSnapshot.decision,
      timeframe: ctx.signalSnapshot.timeframe,
      barOpenTime: ctx.signalSnapshot.barOpenTime,
      entryPrice: ctx.signalSnapshot.entryPrice,
      stopLoss: ctx.signalSnapshot.stopLoss,
      tp1: ctx.signalSnapshot.tp1,
      tp2: ctx.signalSnapshot.tp2,
      tp3: ctx.signalSnapshot.tp3,
      recommendedLots: ctx.signalSnapshot.recommendedLots,
      riskUsd: ctx.signalSnapshot.riskUsd,
      buyPowerPct: ctx.signalSnapshot.marketPower.buyPowerPct,
      sellPowerPct: ctx.signalSnapshot.marketPower.sellPowerPct,
      advantageLabel: ctx.signalSnapshot.marketPower.advantageLabel,
      confluenceScore: ctx.signalSnapshot.marketPower.confluenceScore,
      adaptiveThreshold: ctx.signalSnapshot.marketPower.adaptiveThreshold,
      regime: ctx.signalSnapshot.marketPower.regime,
      mtfScore: ctx.signalSnapshot.marketPower.mtfScore,
      rationale: ctx.signalSnapshot.rationale,
      invalidationCondition: ctx.signalSnapshot.invalidationCondition,
      blockedReasons: ctx.signalSnapshot.blockedReasons,
    },
    smcSummary: {
      internalTrend: ctx.smc.internalTrend,
      externalTrend: ctx.smc.externalTrend,
      recentBreaks: ctx.smc.structureBreaks.slice(-3).map((b) => ({
        kind: b.kind,
        direction: b.direction,
        price: b.brokenSwingPrice,
        time: b.breakOpenTime,
      })),
      activeOrderBlocks: ctx.smc.orderBlocks.filter((o) => o.status === 'ACTIVE').slice(-3),
      activeFvgs: ctx.smc.fvgs.filter((f) => f.status === 'ACTIVE').slice(-3),
      keyLevels: ctx.smc.keyLevels.slice(0, 6).map((k) => ({ label: k.label, price: k.price, kind: k.kind })),
      premiumDiscount: ctx.smc.premiumDiscount,
    },
    analysis200Summary: {
      activeMethods: ctx.analysis200.activeMethods,
      unavailableMethods: ctx.analysis200.unavailableMethods,
      bias: ctx.analysis200.correlationAdjustedBias,
      score: ctx.analysis200.correlationAdjustedScore,
      keyIndicators: ctx.indicators.snapshots
        .filter((s) => ['ema20', 'ema50', 'supertrend', 'rsi', 'macd', 'adx', 'atr', 'choppiness'].includes(s.id))
        .map((s) => ({ id: s.id, value: s.valueDisplay, bias: s.bias })),
    },
    crossMarketAndCalendar: {
      xagusd: ctx.macro.xagusd.available
        ? { mid: ctx.macro.xagusd.mid, dayDiffPct: ctx.macro.xagusd.dayDiffPercent, timestamp: ctx.macro.xagusd.timestamp }
        : 'UNAVAILABLE',
      dxy: ctx.macro.dxy.available
        ? { mid: ctx.macro.dxy.mid, dayDiffPct: ctx.macro.dxy.dayDiffPercent, timestamp: ctx.macro.dxy.timestamp }
        : 'UNAVAILABLE',
      us10yAndTips: 'UNAVAILABLE (not carried on BiQuote)',
      comexOpenInterestAndCot: 'UNAVAILABLE (OTC CFD feed, volume=0)',
      blackoutStatus: ctx.news.blackoutStatus,
      upcomingOrRecentUsdEvents: ctx.macro.calendarEvents.slice(-8).map((e) => ({
        name: e.name,
        time: e.time,
        importance: e.importance,
        actual: e.actual,
        forecast: e.forecast,
        previous: e.previous,
      })),
    },
    liveNewsHeadlines: ctx.news.articles.slice(0, 8).map((a) => ({
      title: a.title,
      publisher: a.publisher,
      publishedAt: a.publishedAt,
      relevance: a.relevance,
      url: a.url,
    })),
  };

  const systemInstruction = [
    'You are the Senior Institutional XAUUSD Quantitative & Macro Analyst inside GOLD INTELLIGENCE PRO.',
    'STRICT EVIDENCE RULES:',
    '1. Only cite numbers, timestamps, prices, indicator values, calendar readings, and news headlines that appear verbatim in the JSON context.',
    '2. Explicitly separate OBSERVED FACTS (verified timestamped data) from TECHNICAL INTERPRETATIONS and CONDITIONAL SCENARIOS.',
    '3. Explain the engine verdict (BUY, SELL, WAIT, or NO TRADE). If blocked by stale data, wide spread, or news blackout, clearly support why no trade should be taken.',
    '4. Never invent COMEX volume, open interest, institutional COT positions, US10Y yields, or unverified news.',
    '5. Never promise guaranteed profits or unrealistic win rates.',
  ].join('\n');

  const response = await ai.models.generateContent({
    model: GEMINI_MODEL,
    contents: `Analyze this timestamped XAUUSD market intelligence payload and respond in the required structured schema:\n${JSON.stringify(compactPayload)}`,
    config: {
      systemInstruction,
      responseMimeType: 'application/json',
      responseSchema: BRIEFING_RESPONSE_SCHEMA,
      thinkingConfig: { thinkingLevel: ThinkingLevel.MEDIUM },
    },
  });

  const rawText = (response.text ?? '').trim();
  if (!rawText) {
    throw new Error('Gemini returned an empty response payload.');
  }

  let parsed: {
    headlineSummary: string;
    observedFacts: string[];
    technicalInterpretations: string[];
    conditionalScenarios: Array<{ condition: string; bias: string; invalidation: string }>;
    newsAndMacroContext: string;
    unavailableDataNotice: string;
    answer: string;
  };
  try {
    parsed = JSON.parse(rawText);
  } catch {
    throw new Error('Failed to parse structured JSON response from Gemini AI Analyst.');
  }

  return {
    generatedAt: new Date().toISOString(),
    model: GEMINI_MODEL,
    dataTimestamp: ctx.tick?.providerTimestamp ?? ctx.signalSnapshot.timestamp,
    decisionExplained: ctx.signalSnapshot.decision,
    headlineSummary: parsed.headlineSummary,
    observedFacts: Array.isArray(parsed.observedFacts) ? parsed.observedFacts : [],
    technicalInterpretations: Array.isArray(parsed.technicalInterpretations)
      ? parsed.technicalInterpretations
      : [],
    conditionalScenarios: Array.isArray(parsed.conditionalScenarios)
      ? parsed.conditionalScenarios
      : [],
    newsAndMacroContext: parsed.newsAndMacroContext ?? '',
    unavailableDataNotice: parsed.unavailableDataNotice ?? '',
    answer: parsed.answer ?? '',
  };
}
