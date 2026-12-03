import type { TimeframeKey } from './marketTypes.ts';

export type AnalysisCategoryCode = 'A' | 'B' | 'C' | 'D' | 'E' | 'F' | 'G' | 'H' | 'I' | 'J';

export const ANALYSIS_CATEGORY_NAMES: Record<AnalysisCategoryCode, string> = {
  A: 'Price Action & Candlestick Intelligence',
  B: 'Smart Money Concepts (SMC)',
  C: 'Liquidity & Stop-Hunt Analysis',
  D: 'Trend & Momentum Intelligence',
  E: 'Volatility & Statistical Analysis',
  F: 'Gold-Specific Market Intelligence',
  G: 'Institutional & Order-Flow Analysis',
  H: 'Fibonacci, Support & Resistance',
  I: 'News & Macroeconomic Intelligence',
  J: 'Scalping, Execution & Decision Intelligence',
};

export type AnalysisBias = 'BULLISH' | 'BEARISH' | 'NEUTRAL' | 'UNAVAILABLE';
export type AnalysisStatus = 'ACTIVE' | 'UNAVAILABLE' | 'INSUFFICIENT_BARS';

export interface SwingPoint {
  index: number;
  time: number;
  openTime: string;
  price: number;
  type: 'HIGH' | 'LOW';
}

export interface StructureBreakEvent {
  id: string;
  kind: 'BOS' | 'CHoCH' | 'MSS';
  direction: 'BULLISH' | 'BEARISH';
  timeframe: TimeframeKey;
  brokenSwingTime: number;
  brokenSwingPrice: number;
  breakTime: number;
  breakOpenTime: string;
  breakClosePrice: number;
  hasDisplacement: boolean;
  invalidationCondition: string;
}

export interface SmcZoneBox {
  id: string;
  kind:
    | 'ORDER_BLOCK'
    | 'BREAKER_BLOCK'
    | 'MITIGATION_BLOCK'
    | 'FVG'
    | 'INVERSE_FVG'
    | 'SUPPLY_ZONE'
    | 'DEMAND_ZONE';
  direction: 'BULLISH' | 'BEARISH';
  timeframe: TimeframeKey;
  startTime: number;
  formationTime: string;
  endTime: number;
  high: number;
  low: number;
  status: 'ACTIVE' | 'MITIGATED' | 'INVALIDATED';
  invalidationCondition: string;
}

export interface LiquidityEvent {
  id: string;
  kind: 'SWEEP' | 'EQH' | 'EQL' | 'BSL' | 'SSL' | 'INDUCEMENT';
  direction: 'BULLISH' | 'BEARISH' | 'NEUTRAL';
  timeframe: TimeframeKey;
  time: number;
  formationTime: string;
  price: number;
  sweptLevel?: number;
  status: 'ACTIVE' | 'SWEPT';
  invalidationCondition: string;
}

export interface KeyPriceLevel {
  id: string;
  label: string;
  kind: 'RESISTANCE' | 'SUPPORT' | 'PDH' | 'PDL' | 'PWH' | 'PWL' | 'EQUILIBRIUM' | 'FIB';
  price: number;
  touches: number;
  timeframe: TimeframeKey;
  formationTime: string;
  invalidationCondition: string;
}

export interface PremiumDiscountZone {
  timeframe: TimeframeKey;
  rangeHigh: number;
  rangeLow: number;
  equilibrium: number;
  oteLow: number;
  oteHigh: number;
  currentPositionPct: number;
  zone: 'PREMIUM' | 'DISCOUNT' | 'EQUILIBRIUM';
  formationTime: string;
}

export interface SmcEvaluation {
  timeframe: TimeframeKey;
  evaluatedAt: string;
  disclosure: string;
  internalTrend: 'BULLISH' | 'BEARISH' | 'NEUTRAL';
  externalTrend: 'BULLISH' | 'BEARISH' | 'NEUTRAL';
  swings: SwingPoint[];
  structureBreaks: StructureBreakEvent[];
  orderBlocks: SmcZoneBox[];
  fvgs: SmcZoneBox[];
  liquidityEvents: LiquidityEvent[];
  keyLevels: KeyPriceLevel[];
  premiumDiscount: PremiumDiscountZone | null;
  fibLevels: Array<{ ratio: string; price: number }>;
  displacementDetected: boolean;
  lastDisplacementDirection: 'BULLISH' | 'BEARISH' | 'NONE';
}

export interface EconomicCalendarEvent {
  id: string;
  eventId: string;
  time: string;
  countryCode: string;
  currency: string;
  name: string;
  importance: 'low' | 'medium' | 'high';
  type: string;
  actual: number | null;
  forecast: number | null;
  previous: number | null;
  unit: string;
  multiplier: string;
  timeMode: string;
  sourceUrl?: string | null;
  source: string;
}

export interface ExternalAssetSummary {
  symbol: string;
  available: boolean;
  mid: number | null;
  dayDiffPercent: number | null;
  timestamp: string | null;
  source: string | null;
  closes: number[];
  barsTimestamp: string | null;
}

export interface MacroCrossMarketContext {
  fetchedAt: string;
  xagusd: ExternalAssetSummary;
  dxy: ExternalAssetSummary;
  xauusdD1Bars: Array<{
    time: number;
    openTime: string;
    open: number;
    high: number;
    low: number;
    close: number;
  }>;
  calendarEvents: EconomicCalendarEvent[];
  calendarAvailable: boolean;
  calendarError: string | null;
}

export interface AnalysisMethodResult {
  id: string;
  name: string;
  category: AnalysisCategoryCode;
  categoryName: string;
  dataRequirement: string;
  status: AnalysisStatus;
  result: AnalysisBias;
  confidence: number;
  score: number;
  valueDisplay: string;
  timestamp: string;
  reason: string;
  missingDependency?: string;
}

export interface AnalysisCategoryRollup {
  category: AnalysisCategoryCode;
  name: string;
  total: number;
  active: number;
  unavailable: number;
  insufficient: number;
  bullish: number;
  bearish: number;
  neutral: number;
  avgConfidence: number;
  netBias: AnalysisBias;
}

export interface Analysis200Evaluation {
  timeframe: TimeframeKey;
  evaluatedAt: string;
  dataTimestamp: string;
  totalMethods: number;
  activeMethods: number;
  unavailableMethods: number;
  insufficientMethods: number;
  bullishMethods: number;
  bearishMethods: number;
  neutralMethods: number;
  correlationAdjustedScore: number;
  correlationAdjustedBias: AnalysisBias;
  categories: AnalysisCategoryRollup[];
  methods: AnalysisMethodResult[];
}

export interface ChartAnnotationVisibility {
  structure: boolean;
  fvg: boolean;
  orderBlocks: boolean;
  liquidity: boolean;
  supportResistance: boolean;
  pdhPdlEquilibrium: boolean;
  signals: boolean;
}
