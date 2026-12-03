import type { TimeframeKey } from './marketTypes.ts';

export type IndicatorCategory = 'TREND' | 'MOMENTUM' | 'VOLATILITY' | 'VOLUME';

export type IndicatorBias = 'BULLISH' | 'BEARISH' | 'NEUTRAL' | 'UNAVAILABLE';

export type IndicatorStatus = 'ACTIVE' | 'INSUFFICIENT_BARS' | 'UNAVAILABLE';

export type OverlayIndicatorId =
  | 'ema9'
  | 'ema20'
  | 'ema50'
  | 'ema100'
  | 'ema200'
  | 'sma20'
  | 'sma50'
  | 'wma20'
  | 'twap'
  | 'supertrend'
  | 'bollinger'
  | 'keltner'
  | 'donchian'
  | 'ichimoku'
  | 'psar';

export type OscillatorPanelId = 'rsi' | 'macd' | 'stochastic' | 'adx' | 'atr' | 'choppiness';

export interface IndicatorParams {
  ema1: number;
  ema2: number;
  ema3: number;
  ema4: number;
  ema5: number;
  sma1: number;
  sma2: number;
  sma3: number;
  wmaPeriod: number;
  hmaPeriod: number;
  supertrendPeriod: number;
  supertrendMultiplier: number;
  ichimokuTenkan: number;
  ichimokuKijun: number;
  ichimokuSenkouB: number;
  psarStep: number;
  psarMax: number;
  linRegPeriod: number;
  rsiPeriod: number;
  rsiOverbought: number;
  rsiOversold: number;
  macdFast: number;
  macdSlow: number;
  macdSignal: number;
  stochK: number;
  stochD: number;
  stochSmooth: number;
  cciPeriod: number;
  rocPeriod: number;
  williamsRPeriod: number;
  momentumPeriod: number;
  adxPeriod: number;
  trixPeriod: number;
  atrPeriod: number;
  bbPeriod: number;
  bbStdDev: number;
  keltnerEmaPeriod: number;
  keltnerAtrPeriod: number;
  keltnerMultiplier: number;
  donchianPeriod: number;
  hvPeriod: number;
  rvPeriod: number;
  stdDevPeriod: number;
  choppinessPeriod: number;
  ulcerPeriod: number;
  mfiPeriod: number;
}

export const DEFAULT_INDICATOR_PARAMS: IndicatorParams = {
  ema1: 9,
  ema2: 20,
  ema3: 50,
  ema4: 100,
  ema5: 200,
  sma1: 20,
  sma2: 50,
  sma3: 200,
  wmaPeriod: 20,
  hmaPeriod: 20,
  supertrendPeriod: 10,
  supertrendMultiplier: 3,
  ichimokuTenkan: 9,
  ichimokuKijun: 26,
  ichimokuSenkouB: 52,
  psarStep: 0.02,
  psarMax: 0.2,
  linRegPeriod: 20,
  rsiPeriod: 14,
  rsiOverbought: 70,
  rsiOversold: 30,
  macdFast: 12,
  macdSlow: 26,
  macdSignal: 9,
  stochK: 14,
  stochD: 3,
  stochSmooth: 3,
  cciPeriod: 20,
  rocPeriod: 12,
  williamsRPeriod: 14,
  momentumPeriod: 10,
  adxPeriod: 14,
  trixPeriod: 15,
  atrPeriod: 14,
  bbPeriod: 20,
  bbStdDev: 2,
  keltnerEmaPeriod: 20,
  keltnerAtrPeriod: 10,
  keltnerMultiplier: 2,
  donchianPeriod: 20,
  hvPeriod: 20,
  rvPeriod: 20,
  stdDevPeriod: 20,
  choppinessPeriod: 14,
  ulcerPeriod: 14,
  mfiPeriod: 14,
};

export interface IndicatorBarInput {
  time: number;
  openTime: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume?: number;
  tickVolume: number;
  buyVolume?: number;
  sellVolume?: number;
  footprintLevels?: number;
  isOpen?: boolean;
}

export interface TimeValuePoint {
  time: number;
  value: number;
}

export interface ColoredValuePoint {
  time: number;
  value: number;
  color: string;
}

export interface IndicatorSnapshot {
  id: string;
  name: string;
  category: IndicatorCategory;
  status: IndicatorStatus;
  bias: IndicatorBias;
  numericValue: number | null;
  valueDisplay: string;
  secondaryDisplay?: string;
  paramsSummary: string;
  reason: string;
  missingDependency?: string;
  family:
    | 'MA_TREND'
    | 'DIRECTIONAL_TREND'
    | 'OSCILLATOR_MEAN_REV'
    | 'MOMENTUM_ACCEL'
    | 'VOLATILITY_REGIME'
    | 'VOLUME_FLOW';
}

export interface CategorySummary {
  category: IndicatorCategory;
  activeCount: number;
  unavailableCount: number;
  insufficientCount: number;
  bullish: number;
  bearish: number;
  neutral: number;
}

export interface FamilyConsensus {
  family: IndicatorSnapshot['family'];
  label: string;
  bias: IndicatorBias;
  bullish: number;
  bearish: number;
  neutral: number;
}

export interface IndicatorConflict {
  title: string;
  severity: 'INFO' | 'CAUTION';
  detail: string;
}

export interface AgreementAnalysis {
  totalRegistered: number;
  activeCount: number;
  unavailableCount: number;
  insufficientCount: number;
  bullishCount: number;
  bearishCount: number;
  neutralCount: number;
  rawAgreementScore: number;
  correlationAdjustedBias: IndicatorBias;
  correlationAdjustedScore: number;
  volatilityRegime: 'TRENDING_EXPANSION' | 'NORMAL' | 'CHOPPY_COMPRESSION' | 'UNKNOWN';
  categories: CategorySummary[];
  families: FamilyConsensus[];
  conflicts: IndicatorConflict[];
}

export interface IndicatorSeriesBundle {
  ema9: TimeValuePoint[];
  ema20: TimeValuePoint[];
  ema50: TimeValuePoint[];
  ema100: TimeValuePoint[];
  ema200: TimeValuePoint[];
  sma20: TimeValuePoint[];
  sma50: TimeValuePoint[];
  wma20: TimeValuePoint[];
  twap: TimeValuePoint[];
  supertrend: ColoredValuePoint[];
  bbUpper: TimeValuePoint[];
  bbMiddle: TimeValuePoint[];
  bbLower: TimeValuePoint[];
  keltnerUpper: TimeValuePoint[];
  keltnerMiddle: TimeValuePoint[];
  keltnerLower: TimeValuePoint[];
  donchianUpper: TimeValuePoint[];
  donchianMiddle: TimeValuePoint[];
  donchianLower: TimeValuePoint[];
  ichimokuTenkan: TimeValuePoint[];
  ichimokuKijun: TimeValuePoint[];
  ichimokuSpanA: TimeValuePoint[];
  ichimokuSpanB: TimeValuePoint[];
  psar: TimeValuePoint[];
  rsi: TimeValuePoint[];
  macdLine: TimeValuePoint[];
  macdSignal: TimeValuePoint[];
  macdHist: ColoredValuePoint[];
  stochK: TimeValuePoint[];
  stochD: TimeValuePoint[];
  adx: TimeValuePoint[];
  plusDi: TimeValuePoint[];
  minusDi: TimeValuePoint[];
  atr: TimeValuePoint[];
  choppiness: TimeValuePoint[];
}

export interface FullIndicatorEvaluation {
  calculatedAt: string;
  barCount: number;
  latestClose: number | null;
  snapshots: IndicatorSnapshot[];
  agreement: AgreementAnalysis;
  series: IndicatorSeriesBundle;
}

export interface MultiTimeframeIndicatorRow {
  timeframe: TimeframeKey;
  barCount: number;
  latestClose: number | null;
  lastBarTime: string | null;
  ema20Bias: IndicatorBias;
  ema50Bias: IndicatorBias;
  supertrendBias: IndicatorBias;
  rsiValue: number | null;
  rsiBias: IndicatorBias;
  macdBias: IndicatorBias;
  stochBias: IndicatorBias;
  adxValue: number | null;
  dmiBias: IndicatorBias;
  atrValue: number | null;
  bbBias: IndicatorBias;
  chopValue: number | null;
  consensusBias: IndicatorBias;
  bullishCount: number;
  bearishCount: number;
  neutralCount: number;
}
