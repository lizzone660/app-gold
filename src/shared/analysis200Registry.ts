import {
  ANALYSIS_CATEGORY_NAMES,
  type Analysis200Evaluation,
  type AnalysisBias,
  type AnalysisCategoryCode,
  type AnalysisCategoryRollup,
  type AnalysisMethodResult,
  type MacroCrossMarketContext,
  type SmcEvaluation,
} from './analysisTypes.ts';
import type { FullIndicatorEvaluation, IndicatorBarInput } from './indicatorTypes.ts';
import type { ConnectionHealth, NormalizedTick, TimeframeKey } from './marketTypes.ts';

function pearsonCorrelation(a: number[], b: number[]): number | null {
  const len = Math.min(a.length, b.length);
  if (len < 12) return null;
  const xa = a.slice(a.length - len);
  const xb = b.slice(b.length - len);
  const meanA = xa.reduce((s, v) => s + v, 0) / len;
  const meanB = xb.reduce((s, v) => s + v, 0) / len;
  let num = 0;
  let denA = 0;
  let denB = 0;
  for (let i = 0; i < len; i++) {
    const da = xa[i] - meanA;
    const db = xb[i] - meanB;
    num += da * db;
    denA += da * da;
    denB += db * db;
  }
  const den = Math.sqrt(denA * denB);
  return den === 0 ? 0 : num / den;
}

function logReturns(closes: number[]): number[] {
  const out: number[] = [];
  for (let i = 1; i < closes.length; i++) {
    if (closes[i - 1] > 0 && closes[i] > 0) {
      out.push(Math.log(closes[i] / closes[i - 1]));
    }
  }
  return out;
}

function computeSkewnessAndKurtosis(returns: number[]): { skew: number; kurtosis: number } | null {
  if (returns.length < 20) return null;
  const n = returns.length;
  const mean = returns.reduce((a, b) => a + b, 0) / n;
  let m2 = 0;
  let m3 = 0;
  let m4 = 0;
  for (const r of returns) {
    const d = r - mean;
    m2 += d * d;
    m3 += d * d * d;
    m4 += d * d * d * d;
  }
  m2 /= n;
  m3 /= n;
  m4 /= n;
  if (m2 === 0) return { skew: 0, kurtosis: 0 };
  const sd = Math.sqrt(m2);
  return {
    skew: m3 / (sd * sd * sd),
    kurtosis: m4 / (m2 * m2) - 3,
  };
}

function computeHurstEstimate(returns: number[]): number | null {
  if (returns.length < 32) return null;
  const mean = returns.reduce((a, b) => a + b, 0) / returns.length;
  let cum = 0;
  let minCum = 0;
  let maxCum = 0;
  let sqSum = 0;
  for (const r of returns) {
    const dev = r - mean;
    cum += dev;
    if (cum < minCum) minCum = cum;
    if (cum > maxCum) maxCum = cum;
    sqSum += dev * dev;
  }
  const sd = Math.sqrt(sqSum / returns.length);
  if (sd === 0) return 0.5;
  const rs = (maxCum - minCum) / sd;
  if (rs <= 0) return 0.5;
  return Math.max(0.1, Math.min(0.95, Math.log(rs) / Math.log(returns.length)));
}

export interface Analysis200Input {
  bars: IndicatorBarInput[];
  timeframe: TimeframeKey;
  tick: NormalizedTick | null;
  indicators: FullIndicatorEvaluation;
  smc: SmcEvaluation;
  macro: MacroCrossMarketContext | null;
  health: ConnectionHealth | null;
}

export function evaluate200Methods(input: Analysis200Input): Analysis200Evaluation {
  const { bars, timeframe, tick, indicators, smc, macro, health } = input;
  const evaluatedAt = new Date().toISOString();
  const dataTimestamp =
    tick?.providerTimestamp ?? bars[bars.length - 1]?.openTime ?? evaluatedAt;

  const methods: AnalysisMethodResult[] = [];
  const last = bars[bars.length - 1];
  const prev = bars[bars.length - 2];
  const prev2 = bars[bars.length - 3];

  const indMap = new Map(indicators.snapshots.map((s) => [s.id, s]));
  const atrVal = indMap.get('atr')?.numericValue ?? (last ? Math.max(0.5, last.high - last.low) : 1);
  const close = last?.close ?? tick?.mid ?? 0;

  const pushMethod = (
    id: string,
    name: string,
    category: AnalysisCategoryCode,
    dataRequirement: string,
    opts: {
      status?: AnalysisMethodResult['status'];
      result: AnalysisBias;
      confidence: number;
      valueDisplay: string;
      reason: string;
      missingDependency?: string;
      timestamp?: string;
    }
  ) => {
    const status = opts.status ?? 'ACTIVE';
    const result: AnalysisBias = status === 'UNAVAILABLE' ? 'UNAVAILABLE' : opts.result;
    const confidence = status === 'ACTIVE' ? Number(Math.max(0, Math.min(1, opts.confidence)).toFixed(2)) : 0;
    const score =
      status !== 'ACTIVE'
        ? 0
        : result === 'BULLISH'
          ? confidence
          : result === 'BEARISH'
            ? -confidence
            : 0;

    methods.push({
      id,
      name,
      category,
      categoryName: ANALYSIS_CATEGORY_NAMES[category],
      dataRequirement,
      status,
      result,
      confidence,
      score: Number(score.toFixed(2)),
      valueDisplay: opts.valueDisplay,
      timestamp: opts.timestamp ?? dataTimestamp,
      reason: opts.reason,
      missingDependency: opts.missingDependency,
    });
  };

  const needBars = (id: string, name: string, cat: AnalysisCategoryCode, minBars: number) => {
    pushMethod(id, name, cat, `XAUUSD ${timeframe} OHLC (min ${minBars} bars)`, {
      status: 'INSUFFICIENT_BARS',
      result: 'NEUTRAL',
      confidence: 0,
      valueDisplay: 'NEED BARS',
      reason: `Requires ${minBars} bars on ${timeframe} (available: ${bars.length})`,
    });
  };

  const unavailable = (
    id: string,
    name: string,
    cat: AnalysisCategoryCode,
    req: string,
    missingDependency: string,
    reason: string
  ) => {
    pushMethod(id, name, cat, req, {
      status: 'UNAVAILABLE',
      result: 'UNAVAILABLE',
      confidence: 0,
      valueDisplay: 'UNAVAILABLE',
      reason,
      missingDependency,
    });
  };

  // =========================================================================
  // CATEGORY A: Price Action & Candlestick Intelligence (A01 - A20)
  // =========================================================================
  if (bars.length < 5 || !last || !prev || !prev2) {
    for (let i = 1; i <= 20; i++) {
      needBars(`A${String(i).padStart(2, '0')}`, `Price Action Module ${i}`, 'A', 5);
    }
  } else {
    const range = Math.max(0.0001, last.high - last.low);
    const body = Math.abs(last.close - last.open);
    const bodyRatio = body / range;
    const upperWick = last.high - Math.max(last.open, last.close);
    const lowerWick = Math.min(last.open, last.close) - last.low;
    const isBull = last.close >= last.open;

    pushMethod('A01', 'Candle Body Dominance Ratio', 'A', `${timeframe} OHLC`, {
      result: bodyRatio > 0.6 ? (isBull ? 'BULLISH' : 'BEARISH') : 'NEUTRAL',
      confidence: bodyRatio > 0.6 ? 0.72 : 0.45,
      valueDisplay: `${(bodyRatio * 100).toFixed(0)}%`,
      reason: `Body covers ${(bodyRatio * 100).toFixed(1)}% of latest ${timeframe} bar range`,
    });

    pushMethod('A02', 'Upper Wick Rejection Pressure', 'A', `${timeframe} OHLC`, {
      result: upperWick / range > 0.55 ? 'BEARISH' : 'NEUTRAL',
      confidence: upperWick / range > 0.55 ? 0.7 : 0.4,
      valueDisplay: `${((upperWick / range) * 100).toFixed(0)}%`,
      reason: `Upper wick is ${((upperWick / range) * 100).toFixed(1)}% of bar range`,
    });

    pushMethod('A03', 'Lower Wick Rejection Support', 'A', `${timeframe} OHLC`, {
      result: lowerWick / range > 0.55 ? 'BULLISH' : 'NEUTRAL',
      confidence: lowerWick / range > 0.55 ? 0.7 : 0.4,
      valueDisplay: `${((lowerWick / range) * 100).toFixed(0)}%`,
      reason: `Lower wick is ${((lowerWick / range) * 100).toFixed(1)}% of bar range`,
    });

    const bullPin = lowerWick > body * 2 && upperWick < body * 0.8;
    const bearPin = upperWick > body * 2 && lowerWick < body * 0.8;
    pushMethod('A04', 'Pin Bar Reversal Detection', 'A', `${timeframe} OHLC`, {
      result: bullPin ? 'BULLISH' : bearPin ? 'BEARISH' : 'NEUTRAL',
      confidence: bullPin || bearPin ? 0.76 : 0.35,
      valueDisplay: bullPin ? 'Bull Pin' : bearPin ? 'Bear Pin' : 'None',
      reason: bullPin
        ? 'Long lower rejection wick > 2x body'
        : bearPin
          ? 'Long upper rejection wick > 2x body'
          : 'No pin bar geometry on latest bar',
    });

    const bullEngulf =
      last.close > last.open &&
      prev.close < prev.open &&
      last.close >= prev.open &&
      last.open <= prev.close;
    const bearEngulf =
      last.close < last.open &&
      prev.close > prev.open &&
      last.close <= prev.open &&
      last.open >= prev.close;
    pushMethod('A05', 'Engulfing Candle Pattern', 'A', `${timeframe} OHLC`, {
      result: bullEngulf ? 'BULLISH' : bearEngulf ? 'BEARISH' : 'NEUTRAL',
      confidence: bullEngulf || bearEngulf ? 0.78 : 0.3,
      valueDisplay: bullEngulf ? 'Bull Engulf' : bearEngulf ? 'Bear Engulf' : 'None',
      reason: bullEngulf
        ? 'Bullish candle body engulfs prior bearish body'
        : bearEngulf
          ? 'Bearish candle body engulfs prior bullish body'
          : 'No engulfing pattern on latest closed/active pair',
    });

    const insideBar = last.high <= prev.high && last.low >= prev.low;
    pushMethod('A06', 'Inside Bar Compression', 'A', `${timeframe} OHLC`, {
      result: 'NEUTRAL',
      confidence: insideBar ? 0.65 : 0.35,
      valueDisplay: insideBar ? 'Inside Bar' : 'Uncontained',
      reason: insideBar
        ? 'Range contained within prior candle high/low (breakout watch)'
        : 'Current bar exceeds prior high or low',
    });

    const outsideBar = last.high > prev.high && last.low < prev.low;
    pushMethod('A07', 'Outside Key Reversal Bar', 'A', `${timeframe} OHLC`, {
      result: outsideBar ? (isBull ? 'BULLISH' : 'BEARISH') : 'NEUTRAL',
      confidence: outsideBar ? 0.72 : 0.35,
      valueDisplay: outsideBar ? (isBull ? 'Bull Outside' : 'Bear Outside') : 'None',
      reason: outsideBar
        ? `Outside bar broke both prior high & low, closing ${isBull ? 'bullish' : 'bearish'}`
        : 'No outside bar expansion',
    });

    const isDoji = bodyRatio < 0.14;
    pushMethod('A08', 'Doji Indecision Filter', 'A', `${timeframe} OHLC`, {
      result: 'NEUTRAL',
      confidence: isDoji ? 0.68 : 0.4,
      valueDisplay: isDoji ? 'Doji' : 'Directional',
      reason: isDoji
        ? `Small body (${(bodyRatio * 100).toFixed(1)}% of range) signals equilibrium`
        : 'Candle shows clear directional body',
    });

    const threeUp = last.close > prev.close && prev.close > prev2.close;
    const threeDown = last.close < prev.close && prev.close < prev2.close;
    pushMethod('A09', 'Three-Bar Momentum Sequence', 'A', `${timeframe} OHLC`, {
      result: threeUp ? 'BULLISH' : threeDown ? 'BEARISH' : 'NEUTRAL',
      confidence: threeUp || threeDown ? 0.74 : 0.4,
      valueDisplay: threeUp ? '3 Rising' : threeDown ? '3 Falling' : 'Mixed',
      reason: threeUp
        ? 'Three consecutive higher closes'
        : threeDown
          ? 'Three consecutive lower closes'
          : 'Alternating closes over last 3 bars',
    });

    const marubozu = bodyRatio > 0.82 && body >= atrVal * 0.8;
    pushMethod('A10', 'Marubozu Impulse Candle', 'A', `${timeframe} OHLC`, {
      result: marubozu ? (isBull ? 'BULLISH' : 'BEARISH') : 'NEUTRAL',
      confidence: marubozu ? 0.8 : 0.35,
      valueDisplay: marubozu ? (isBull ? 'Bull Marubozu' : 'Bear Marubozu') : 'Normal',
      reason: marubozu
        ? 'High-conviction full-body bar with minimal wicks'
        : 'Wicks exceed Marubozu threshold',
    });

    const morningStar =
      prev2.close < prev2.open &&
      Math.abs(prev.close - prev.open) < Math.abs(prev2.close - prev2.open) * 0.4 &&
      last.close > (prev2.open + prev2.close) / 2;
    const eveningStar =
      prev2.close > prev2.open &&
      Math.abs(prev.close - prev.open) < Math.abs(prev2.close - prev2.open) * 0.4 &&
      last.close < (prev2.open + prev2.close) / 2;
    pushMethod('A11', 'Morning / Evening Star Trio', 'A', `${timeframe} OHLC`, {
      result: morningStar ? 'BULLISH' : eveningStar ? 'BEARISH' : 'NEUTRAL',
      confidence: morningStar || eveningStar ? 0.77 : 0.3,
      valueDisplay: morningStar ? 'Morning Star' : eveningStar ? 'Evening Star' : 'None',
      reason: morningStar
        ? 'Three-candle bullish star reversal'
        : eveningStar
          ? 'Three-candle bearish star reversal'
          : 'No 3-bar star formation',
    });

    const recent6 = bars.slice(-6);
    const bullCount6 = recent6.filter((b) => b.close > b.open).length;
    pushMethod('A12', '6-Bar Directional Candle Bias', 'A', `${timeframe} OHLC`, {
      result: bullCount6 >= 4 ? 'BULLISH' : bullCount6 <= 2 ? 'BEARISH' : 'NEUTRAL',
      confidence: bullCount6 >= 5 || bullCount6 <= 1 ? 0.75 : 0.55,
      valueDisplay: `${bullCount6}/6 Bull`,
      reason: `${bullCount6} of last 6 candles closed bullish`,
    });

    const hhhl = last.high > prev.high && last.low >= prev.low;
    const lhll = last.low < prev.low && last.high <= prev.high;
    pushMethod('A13', 'Micro High/Low Step Progression', 'A', `${timeframe} OHLC`, {
      result: hhhl ? 'BULLISH' : lhll ? 'BEARISH' : 'NEUTRAL',
      confidence: hhhl || lhll ? 0.66 : 0.4,
      valueDisplay: hhhl ? 'HH+HL' : lhll ? 'LH+LL' : 'Inside/Out',
      reason: hhhl ? 'Stepping higher high & higher low' : lhll ? 'Stepping lower high & lower low' : 'No clean step',
    });

    const closePos = (last.close - last.low) / range;
    pushMethod('A14', 'Close Location Within Bar Range', 'A', `${timeframe} OHLC`, {
      result: closePos >= 0.75 ? 'BULLISH' : closePos <= 0.25 ? 'BEARISH' : 'NEUTRAL',
      confidence: closePos >= 0.75 || closePos <= 0.25 ? 0.68 : 0.45,
      valueDisplay: `${(closePos * 100).toFixed(0)}%`,
      reason: `Close sits at ${(closePos * 100).toFixed(0)}% of current candle range`,
    });

    const wickToAtr = (upperWick + lowerWick) / Math.max(0.01, atrVal);
    pushMethod('A15', 'Wick-to-ATR Exhaustion Ratio', 'A', `${timeframe} OHLC`, {
      result: wickToAtr > 1.2 ? (lowerWick > upperWick ? 'BULLISH' : 'BEARISH') : 'NEUTRAL',
      confidence: wickToAtr > 1.2 ? 0.65 : 0.4,
      valueDisplay: `${wickToAtr.toFixed(2)}x ATR`,
      reason: `Combined wicks measure ${wickToAtr.toFixed(2)}x ATR`,
    });

    const last10 = bars.slice(-10);
    const max10 = Math.max(...last10.slice(0, -1).map((b) => b.high));
    const min10 = Math.min(...last10.slice(0, -1).map((b) => b.low));
    pushMethod('A16', '10-Bar Micro Breakout Check', 'A', `${timeframe} OHLC`, {
      result: last.close > max10 ? 'BULLISH' : last.close < min10 ? 'BEARISH' : 'NEUTRAL',
      confidence: last.close > max10 || last.close < min10 ? 0.78 : 0.45,
      valueDisplay: last.close > max10 ? 'Above 10H' : last.close < min10 ? 'Below 10L' : 'In Range',
      reason: `Close ${last.close.toFixed(2)} vs 9-bar range ${min10.toFixed(2)}–${max10.toFixed(2)}`,
    });

    const tol = Math.max(0.1, atrVal * 0.15);
    const tweezerTop = Math.abs(last.high - prev.high) <= tol && prev.close > prev.open && last.close < last.open;
    const tweezerBot = Math.abs(last.low - prev.low) <= tol && prev.close < prev.open && last.close > last.open;
    pushMethod('A17', 'Tweezer Top / Bottom Matching', 'A', `${timeframe} OHLC`, {
      result: tweezerBot ? 'BULLISH' : tweezerTop ? 'BEARISH' : 'NEUTRAL',
      confidence: tweezerBot || tweezerTop ? 0.72 : 0.3,
      valueDisplay: tweezerBot ? 'Tweezer Bot' : tweezerTop ? 'Tweezer Top' : 'None',
      reason: tweezerBot
        ? 'Matching lows with bullish reversal close'
        : tweezerTop
          ? 'Matching highs with bearish reversal close'
          : 'No matching extreme pair',
    });

    const bodyToAtr = body / Math.max(0.01, atrVal);
    pushMethod('A18', 'Impulse Body Expansion vs ATR', 'A', `${timeframe} OHLC`, {
      result: bodyToAtr > 1.3 ? (isBull ? 'BULLISH' : 'BEARISH') : 'NEUTRAL',
      confidence: bodyToAtr > 1.3 ? 0.76 : 0.4,
      valueDisplay: `${bodyToAtr.toFixed(2)}x ATR`,
      reason: `Candle body is ${bodyToAtr.toFixed(2)}x ATR(14)`,
    });

    const gapOpen = Math.abs(last.open - prev.close);
    pushMethod('A19', 'Inter-Bar Open Slippage / Gap', 'A', `${timeframe} OHLC`, {
      result: gapOpen > atrVal * 0.25 ? (last.open > prev.close ? 'BULLISH' : 'BEARISH') : 'NEUTRAL',
      confidence: gapOpen > atrVal * 0.25 ? 0.6 : 0.4,
      valueDisplay: `$${gapOpen.toFixed(2)}`,
      reason: `Open-to-prior-close delta: $${gapOpen.toFixed(2)}`,
    });

    const avgRange5 = bars.slice(-5).reduce((s, b) => s + (b.high - b.low), 0) / 5;
    pushMethod('A20', '5-Bar Range Expansion Factor', 'A', `${timeframe} OHLC`, {
      result: range > avgRange5 * 1.4 ? (isBull ? 'BULLISH' : 'BEARISH') : 'NEUTRAL',
      confidence: range > avgRange5 * 1.4 ? 0.68 : 0.45,
      valueDisplay: `${(range / Math.max(0.01, avgRange5)).toFixed(2)}x`,
      reason: `Latest bar range is ${(range / Math.max(0.01, avgRange5)).toFixed(2)}x 5-bar mean`,
    });
  }

  // =========================================================================
  // CATEGORY B: Smart Money Concepts — SMC (B01 - B20)
  // =========================================================================
  const latestBosBull = [...smc.structureBreaks].reverse().find((s) => s.kind === 'BOS' && s.direction === 'BULLISH');
  const latestBosBear = [...smc.structureBreaks].reverse().find((s) => s.kind === 'BOS' && s.direction === 'BEARISH');
  const latestChoch = [...smc.structureBreaks].reverse().find((s) => s.kind === 'CHoCH');
  const latestMss = [...smc.structureBreaks].reverse().find((s) => s.kind === 'MSS');
  const lastSb = smc.structureBreaks[smc.structureBreaks.length - 1];

  pushMethod('B01', 'Break of Structure (BOS) Bullish', 'B', `${timeframe} Swing Structure`, {
    result: latestBosBull && lastSb?.id === latestBosBull.id ? 'BULLISH' : 'NEUTRAL',
    confidence: latestBosBull && lastSb?.id === latestBosBull.id ? 0.8 : 0.4,
    valueDisplay: latestBosBull ? `@ ${latestBosBull.brokenSwingPrice.toFixed(2)}` : 'None',
    timestamp: latestBosBull?.breakOpenTime ?? dataTimestamp,
    reason: latestBosBull
      ? `Bullish BOS confirmed above swing ${latestBosBull.brokenSwingPrice.toFixed(2)}`
      : 'No recent bullish BOS detected',
  });

  pushMethod('B02', 'Break of Structure (BOS) Bearish', 'B', `${timeframe} Swing Structure`, {
    result: latestBosBear && lastSb?.id === latestBosBear.id ? 'BEARISH' : 'NEUTRAL',
    confidence: latestBosBear && lastSb?.id === latestBosBear.id ? 0.8 : 0.4,
    valueDisplay: latestBosBear ? `@ ${latestBosBear.brokenSwingPrice.toFixed(2)}` : 'None',
    timestamp: latestBosBear?.breakOpenTime ?? dataTimestamp,
    reason: latestBosBear
      ? `Bearish BOS confirmed below swing ${latestBosBear.brokenSwingPrice.toFixed(2)}`
      : 'No recent bearish BOS detected',
  });

  pushMethod('B03', 'Change of Character (CHoCH) Bullish', 'B', `${timeframe} Swing Structure`, {
    result: latestChoch?.direction === 'BULLISH' && lastSb?.id === latestChoch.id ? 'BULLISH' : 'NEUTRAL',
    confidence: latestChoch?.direction === 'BULLISH' ? 0.78 : 0.35,
    valueDisplay: latestChoch?.direction === 'BULLISH' ? `@ ${latestChoch.brokenSwingPrice.toFixed(2)}` : 'None',
    timestamp: latestChoch?.breakOpenTime ?? dataTimestamp,
    reason:
      latestChoch?.direction === 'BULLISH'
        ? `Bullish CHoCH shifted structure above ${latestChoch.brokenSwingPrice.toFixed(2)}`
        : 'No active bullish CHoCH',
  });

  pushMethod('B04', 'Change of Character (CHoCH) Bearish', 'B', `${timeframe} Swing Structure`, {
    result: latestChoch?.direction === 'BEARISH' && lastSb?.id === latestChoch.id ? 'BEARISH' : 'NEUTRAL',
    confidence: latestChoch?.direction === 'BEARISH' ? 0.78 : 0.35,
    valueDisplay: latestChoch?.direction === 'BEARISH' ? `@ ${latestChoch.brokenSwingPrice.toFixed(2)}` : 'None',
    timestamp: latestChoch?.breakOpenTime ?? dataTimestamp,
    reason:
      latestChoch?.direction === 'BEARISH'
        ? `Bearish CHoCH shifted structure below ${latestChoch.brokenSwingPrice.toFixed(2)}`
        : 'No active bearish CHoCH',
  });

  pushMethod('B05', 'Market Structure Shift (MSS + Displacement)', 'B', `${timeframe} OHLC`, {
    result: latestMss && lastSb?.id === latestMss.id ? latestMss.direction : 'NEUTRAL',
    confidence: latestMss ? 0.84 : 0.35,
    valueDisplay: latestMss ? `${latestMss.direction} MSS` : 'None',
    timestamp: latestMss?.breakOpenTime ?? dataTimestamp,
    reason: latestMss
      ? `${latestMss.direction} MSS with displacement breaking ${latestMss.brokenSwingPrice.toFixed(2)}`
      : 'No displacement-backed MSS on active window',
  });

  const activeBullOb = [...smc.orderBlocks].reverse().find((o) => o.kind === 'ORDER_BLOCK' && o.direction === 'BULLISH' && o.status === 'ACTIVE');
  const activeBearOb = [...smc.orderBlocks].reverse().find((o) => o.kind === 'ORDER_BLOCK' && o.direction === 'BEARISH' && o.status === 'ACTIVE');
  const activeBreaker = [...smc.orderBlocks].reverse().find((o) => o.kind === 'BREAKER_BLOCK');
  const activeMitigation = [...smc.orderBlocks].reverse().find((o) => o.kind === 'MITIGATION_BLOCK');

  const nearBullOb = activeBullOb && close >= activeBullOb.low && close <= activeBullOb.high + atrVal * 0.6;
  const nearBearOb = activeBearOb && close <= activeBearOb.high && close >= activeBearOb.low - atrVal * 0.6;

  pushMethod('B06', 'Bullish Order Block Demand Test', 'B', `${timeframe} SMC Zones`, {
    result: nearBullOb ? 'BULLISH' : activeBullOb ? 'BULLISH' : 'NEUTRAL',
    confidence: nearBullOb ? 0.8 : activeBullOb ? 0.6 : 0.3,
    valueDisplay: activeBullOb ? `${activeBullOb.low.toFixed(2)}–${activeBullOb.high.toFixed(2)}` : 'None',
    reason: nearBullOb
      ? 'Price reacting inside/near unmitigated Bullish Order Block'
      : activeBullOb
        ? 'Unmitigated Bullish OB resting below price'
        : 'No active Bullish Order Block',
  });

  pushMethod('B07', 'Bearish Order Block Supply Test', 'B', `${timeframe} SMC Zones`, {
    result: nearBearOb ? 'BEARISH' : activeBearOb ? 'BEARISH' : 'NEUTRAL',
    confidence: nearBearOb ? 0.8 : activeBearOb ? 0.6 : 0.3,
    valueDisplay: activeBearOb ? `${activeBearOb.low.toFixed(2)}–${activeBearOb.high.toFixed(2)}` : 'None',
    reason: nearBearOb
      ? 'Price reacting inside/near unmitigated Bearish Order Block'
      : activeBearOb
        ? 'Unmitigated Bearish OB resting above price'
        : 'No active Bearish Order Block',
  });

  pushMethod('B08', 'Breaker Block Polarity Flip', 'B', `${timeframe} SMC Zones`, {
    result: activeBreaker ? activeBreaker.direction : 'NEUTRAL',
    confidence: activeBreaker ? 0.72 : 0.35,
    valueDisplay: activeBreaker ? `${activeBreaker.direction} Breaker` : 'None',
    reason: activeBreaker
      ? `Failed OB flipped to ${activeBreaker.direction} Breaker (${activeBreaker.low.toFixed(2)}–${activeBreaker.high.toFixed(2)})`
      : 'No active Breaker Block',
  });

  pushMethod('B09', 'Mitigation Block Re-Test', 'B', `${timeframe} SMC Zones`, {
    result: activeMitigation ? activeMitigation.direction : 'NEUTRAL',
    confidence: activeMitigation ? 0.64 : 0.35,
    valueDisplay: activeMitigation ? `${activeMitigation.direction} Mit.` : 'None',
    reason: activeMitigation
      ? `Partially mitigated ${activeMitigation.direction} block active`
      : 'No active Mitigation Block',
  });

  const bullFvg = [...smc.fvgs].reverse().find((f) => f.kind === 'FVG' && f.direction === 'BULLISH');
  const bearFvg = [...smc.fvgs].reverse().find((f) => f.kind === 'FVG' && f.direction === 'BEARISH');
  const ifvg = [...smc.fvgs].reverse().find((f) => f.kind === 'INVERSE_FVG');

  pushMethod('B10', 'Bullish Fair Value Gap (FVG)', 'B', `${timeframe} 3-Bar Imbalance`, {
    result: bullFvg ? 'BULLISH' : 'NEUTRAL',
    confidence: bullFvg ? (bullFvg.status === 'ACTIVE' ? 0.76 : 0.58) : 0.35,
    valueDisplay: bullFvg ? `${bullFvg.low.toFixed(2)}–${bullFvg.high.toFixed(2)}` : 'None',
    reason: bullFvg ? `Bullish FVG (${bullFvg.status}) below/near spot` : 'No open Bullish FVG',
  });

  pushMethod('B11', 'Bearish Fair Value Gap (FVG)', 'B', `${timeframe} 3-Bar Imbalance`, {
    result: bearFvg ? 'BEARISH' : 'NEUTRAL',
    confidence: bearFvg ? (bearFvg.status === 'ACTIVE' ? 0.76 : 0.58) : 0.35,
    valueDisplay: bearFvg ? `${bearFvg.low.toFixed(2)}–${bearFvg.high.toFixed(2)}` : 'None',
    reason: bearFvg ? `Bearish FVG (${bearFvg.status}) above/near spot` : 'No open Bearish FVG',
  });

  pushMethod('B12', 'Inverse Fair Value Gap (IFVG)', 'B', `${timeframe} Imbalance Flip`, {
    result: ifvg ? ifvg.direction : 'NEUTRAL',
    confidence: ifvg ? 0.74 : 0.3,
    valueDisplay: ifvg ? `${ifvg.direction} IFVG` : 'None',
    reason: ifvg ? `Violated FVG acting as ${ifvg.direction} IFVG` : 'No active Inverse FVG',
  });

  const pd = smc.premiumDiscount;
  pushMethod('B13', 'Premium / Discount Dealing Zone', 'B', `${timeframe} Range`, {
    result: pd ? (pd.zone === 'DISCOUNT' ? 'BULLISH' : pd.zone === 'PREMIUM' ? 'BEARISH' : 'NEUTRAL') : 'NEUTRAL',
    confidence: pd ? 0.68 : 0.3,
    valueDisplay: pd ? `${pd.zone} (${pd.currentPositionPct.toFixed(0)}%)` : '—',
    reason: pd
      ? `Spot at ${pd.currentPositionPct.toFixed(1)}% of dealing range (Eq: ${pd.equilibrium.toFixed(2)})`
      : 'Insufficient dealing range',
  });

  const deepZone =
    pd && pd.currentPositionPct <= 25
      ? 'BULLISH'
      : pd && pd.currentPositionPct >= 75
        ? 'BEARISH'
        : 'NEUTRAL';
  pushMethod('B14', 'Deep Discount / Deep Premium Extreme', 'B', `${timeframe} Range`, {
    result: deepZone,
    confidence: deepZone !== 'NEUTRAL' ? 0.74 : 0.4,
    valueDisplay: pd ? `${pd.currentPositionPct.toFixed(0)}%` : '—',
    reason:
      deepZone === 'BULLISH'
        ? 'Price in deep discount (<25%) favorable for longs'
        : deepZone === 'BEARISH'
          ? 'Price in deep premium (>75%) favorable for shorts'
          : 'Price inside middle 25%–75% band',
  });

  const inOte = pd && close >= pd.oteLow && close <= pd.oteHigh;
  pushMethod('B15', 'Optimal Trade Entry (OTE 61.8–78.6%)', 'B', `${timeframe} Fib Range`, {
    result: inOte ? smc.internalTrend : 'NEUTRAL',
    confidence: inOte ? 0.75 : 0.4,
    valueDisplay: inOte ? 'Inside OTE' : 'Outside OTE',
    reason: pd ? `OTE pocket: ${pd.oteLow.toFixed(2)}–${pd.oteHigh.toFixed(2)}` : 'Range unavailable',
  });

  pushMethod('B16', 'Institutional Displacement Impulse', 'B', `${timeframe} ATR Body`, {
    result: smc.lastDisplacementDirection === 'NONE' ? 'NEUTRAL' : smc.lastDisplacementDirection,
    confidence: smc.displacementDetected ? 0.82 : 0.4,
    valueDisplay: smc.displacementDetected ? smc.lastDisplacementDirection : 'None',
    reason: smc.displacementDetected
      ? `${smc.lastDisplacementDirection} displacement body >= 1.45x ATR`
      : 'Latest bar body below displacement threshold',
  });

  const latestSwing = smc.swings[smc.swings.length - 1];
  pushMethod('B17', 'Inducement (IDM) Internal Swing Trap', 'B', `${timeframe} Swings`, {
    result: latestSwing ? (latestSwing.type === 'LOW' ? 'BULLISH' : 'BEARISH') : 'NEUTRAL',
    confidence: latestSwing ? 0.58 : 0.3,
    valueDisplay: latestSwing ? `${latestSwing.type} @ ${latestSwing.price.toFixed(2)}` : 'None',
    reason: latestSwing
      ? `Nearest internal inducement swing ${latestSwing.type} at ${latestSwing.price.toFixed(2)}`
      : 'No recent internal swing detected',
  });

  pushMethod('B18', 'Internal Structure Trend State', 'B', `${timeframe} 3-Bar Swings`, {
    result: smc.internalTrend,
    confidence: smc.internalTrend !== 'NEUTRAL' ? 0.75 : 0.4,
    valueDisplay: smc.internalTrend,
    reason: `Internal ${timeframe} swing progression is ${smc.internalTrend}`,
  });

  pushMethod('B19', 'External Swing Structure Trend State', 'B', `${timeframe} 6-Bar Swings`, {
    result: smc.externalTrend,
    confidence: smc.externalTrend !== 'NEUTRAL' ? 0.8 : 0.45,
    valueDisplay: smc.externalTrend,
    reason: `External ${timeframe} macro swing structure is ${smc.externalTrend}`,
  });

  const pdh = smc.keyLevels.find((k) => k.kind === 'PDH');
  const pdl = smc.keyLevels.find((k) => k.kind === 'PDL');
  pushMethod('B20', 'PDH / PDL Structural Positioning', 'B', 'XAUUSD D1 + Active Spot', {
    status: pdh && pdl ? 'ACTIVE' : 'UNAVAILABLE',
    result:
      pdh && pdl
        ? close > pdh.price
          ? 'BULLISH'
          : close < pdl.price
            ? 'BEARISH'
            : 'NEUTRAL'
        : 'UNAVAILABLE',
    confidence: pdh && pdl ? 0.72 : 0,
    valueDisplay: pdh && pdl ? `${pdl.price.toFixed(2)}–${pdh.price.toFixed(2)}` : 'UNAVAILABLE',
    reason:
      pdh && pdl
        ? `Spot ${close.toFixed(2)} vs prior day range ${pdl.price.toFixed(2)}–${pdh.price.toFixed(2)}`
        : 'Requires D1 bars for PDH/PDL reference',
    missingDependency: pdh && pdl ? undefined : 'XAUUSD D1 OHLC bars',
  });

  // =========================================================================
  // CATEGORY C: Liquidity & Stop-Hunt Analysis (C01 - C20)
  // =========================================================================
  const bsl = smc.liquidityEvents.find((l) => l.kind === 'BSL');
  const ssl = smc.liquidityEvents.find((l) => l.kind === 'SSL');
  const eqh = [...smc.liquidityEvents].reverse().find((l) => l.kind === 'EQH');
  const eqhActive = eqh && eqh.status === 'ACTIVE';
  const eql = [...smc.liquidityEvents].reverse().find((l) => l.kind === 'EQL');
  const eqlActive = eql && eql.status === 'ACTIVE';
  const sweeps = smc.liquidityEvents.filter((l) => l.kind === 'SWEEP');
  const lastSweep = sweeps[sweeps.length - 1];

  pushMethod('C01', 'Buy-Side Liquidity (BSL) Pool Distance', 'C', `${timeframe} Swings`, {
    result: bsl ? 'BULLISH' : 'NEUTRAL',
    confidence: bsl ? 0.62 : 0.35,
    valueDisplay: bsl ? `@ ${bsl.price.toFixed(2)}` : 'Cleared',
    reason: bsl ? `Resting BSL above ${bsl.price.toFixed(2)} (${(bsl.price - close).toFixed(2)} away)` : 'No resting BSL in lookback',
  });

  pushMethod('C02', 'Sell-Side Liquidity (SSL) Pool Distance', 'C', `${timeframe} Swings`, {
    result: ssl ? 'BEARISH' : 'NEUTRAL',
    confidence: ssl ? 0.62 : 0.35,
    valueDisplay: ssl ? `@ ${ssl.price.toFixed(2)}` : 'Cleared',
    reason: ssl ? `Resting SSL below ${ssl.price.toFixed(2)} (${(close - ssl.price).toFixed(2)} away)` : 'No resting SSL in lookback',
  });

  pushMethod('C03', 'Equal Highs (EQH) Magnet Detection', 'C', `${timeframe} Swings`, {
    result: eqhActive ? 'BULLISH' : 'NEUTRAL',
    confidence: eqhActive ? 0.7 : 0.35,
    valueDisplay: eqh ? `${eqh.price.toFixed(2)} (${eqh.status})` : 'None',
    reason: eqh ? `Equal highs cluster at ${eqh.price.toFixed(2)} (${eqh.status})` : 'No equal highs cluster',
  });

  pushMethod('C04', 'Equal Lows (EQL) Magnet Detection', 'C', `${timeframe} Swings`, {
    result: eqlActive ? 'BEARISH' : 'NEUTRAL',
    confidence: eqlActive ? 0.7 : 0.35,
    valueDisplay: eql ? `${eql.price.toFixed(2)} (${eql.status})` : 'None',
    reason: eql ? `Equal lows cluster at ${eql.price.toFixed(2)} (${eql.status})` : 'No equal lows cluster',
  });

  pushMethod('C05', 'Bullish SSL Sweep & Reclaim', 'C', `${timeframe} OHLC`, {
    result: lastSweep?.direction === 'BULLISH' ? 'BULLISH' : 'NEUTRAL',
    confidence: lastSweep?.direction === 'BULLISH' ? 0.82 : 0.35,
    valueDisplay: lastSweep?.direction === 'BULLISH' ? `@ ${lastSweep.price.toFixed(2)}` : 'None',
    timestamp: lastSweep?.formationTime ?? dataTimestamp,
    reason:
      lastSweep?.direction === 'BULLISH'
        ? `SSL swept below ${lastSweep.sweptLevel?.toFixed(2)} and reclaimed`
        : 'No recent bullish SSL sweep',
  });

  pushMethod('C06', 'Bearish BSL Sweep & Rejection', 'C', `${timeframe} OHLC`, {
    result: lastSweep?.direction === 'BEARISH' ? 'BEARISH' : 'NEUTRAL',
    confidence: lastSweep?.direction === 'BEARISH' ? 0.82 : 0.35,
    valueDisplay: lastSweep?.direction === 'BEARISH' ? `@ ${lastSweep.price.toFixed(2)}` : 'None',
    timestamp: lastSweep?.formationTime ?? dataTimestamp,
    reason:
      lastSweep?.direction === 'BEARISH'
        ? `BSL swept above ${lastSweep.sweptLevel?.toFixed(2)} and rejected`
        : 'No recent bearish BSL sweep',
  });

  const turtleSoup = lastSweep && last && Math.abs(last.time - lastSweep.time) <= 300;
  pushMethod('C07', 'Turtle Soup False-Breakout Reversal', 'C', `${timeframe} OHLC`, {
    result: turtleSoup && lastSweep ? lastSweep.direction : 'NEUTRAL',
    confidence: turtleSoup ? 0.78 : 0.3,
    valueDisplay: turtleSoup && lastSweep ? lastSweep.direction : 'Inactive',
    reason: turtleSoup && lastSweep
      ? `Active false-breakout reclaim following ${lastSweep.direction} sweep`
      : 'No active Turtle Soup setup within 5 bars',
  });

  const pwh = smc.keyLevels.find((k) => k.kind === 'PWH');
  const pwl = smc.keyLevels.find((k) => k.kind === 'PWL');

  pushMethod('C08', 'PDH Liquidity Sweep / Proximity', 'C', 'D1 + Active Spot', {
    status: pdh ? 'ACTIVE' : 'UNAVAILABLE',
    result: pdh ? (last && last.high > pdh.price && close < pdh.price ? 'BEARISH' : close > pdh.price ? 'BULLISH' : 'NEUTRAL') : 'UNAVAILABLE',
    confidence: pdh ? 0.7 : 0,
    valueDisplay: pdh ? pdh.price.toFixed(2) : 'UNAVAILABLE',
    reason: pdh ? `PDH at ${pdh.price.toFixed(2)} (dist: ${(pdh.price - close).toFixed(2)})` : 'Missing D1 bars',
    missingDependency: pdh ? undefined : 'XAUUSD D1 OHLC bars',
  });

  pushMethod('C09', 'PDL Liquidity Sweep / Proximity', 'C', 'D1 + Active Spot', {
    status: pdl ? 'ACTIVE' : 'UNAVAILABLE',
    result: pdl ? (last && last.low < pdl.price && close > pdl.price ? 'BULLISH' : close < pdl.price ? 'BEARISH' : 'NEUTRAL') : 'UNAVAILABLE',
    confidence: pdl ? 0.7 : 0,
    valueDisplay: pdl ? pdl.price.toFixed(2) : 'UNAVAILABLE',
    reason: pdl ? `PDL at ${pdl.price.toFixed(2)} (dist: ${(close - pdl.price).toFixed(2)})` : 'Missing D1 bars',
    missingDependency: pdl ? undefined : 'XAUUSD D1 OHLC bars',
  });

  pushMethod('C10', 'PWH External Liquidity Proximity', 'C', 'D1 (8+ bars)', {
    status: pwh ? 'ACTIVE' : 'UNAVAILABLE',
    result: pwh ? (close > pwh.price ? 'BULLISH' : 'NEUTRAL') : 'UNAVAILABLE',
    confidence: pwh ? 0.65 : 0,
    valueDisplay: pwh ? pwh.price.toFixed(2) : 'UNAVAILABLE',
    reason: pwh ? `Previous week high: ${pwh.price.toFixed(2)}` : 'Missing 8+ D1 bars',
    missingDependency: pwh ? undefined : 'XAUUSD 8+ D1 bars',
  });

  pushMethod('C11', 'PWL External Liquidity Proximity', 'C', 'D1 (8+ bars)', {
    status: pwl ? 'ACTIVE' : 'UNAVAILABLE',
    result: pwl ? (close < pwl.price ? 'BEARISH' : 'NEUTRAL') : 'UNAVAILABLE',
    confidence: pwl ? 0.65 : 0,
    valueDisplay: pwl ? pwl.price.toFixed(2) : 'UNAVAILABLE',
    reason: pwl ? `Previous week low: ${pwl.price.toFixed(2)}` : 'Missing 8+ D1 bars',
    missingDependency: pwl ? undefined : 'XAUUSD 8+ D1 bars',
  });

  // Asian (00-09 UTC) & London (07-16 UTC) high/low from bars
  const asianBars = bars.filter((b) => {
    const hr = new Date(b.openTime).getUTCHours();
    return hr >= 0 && hr < 9;
  });
  const londonBars = bars.filter((b) => {
    const hr = new Date(b.openTime).getUTCHours();
    return hr >= 7 && hr < 16;
  });

  const asianHigh = asianBars.length > 0 ? Math.max(...asianBars.map((b) => b.high)) : null;
  const asianLow = asianBars.length > 0 ? Math.min(...asianBars.map((b) => b.low)) : null;
  const lonHigh = londonBars.length > 0 ? Math.max(...londonBars.map((b) => b.high)) : null;
  const lonLow = londonBars.length > 0 ? Math.min(...londonBars.map((b) => b.low)) : null;

  pushMethod('C12', 'Asian Session High/Low Liquidity', 'C', `${timeframe} UTC Session Bars`, {
    status: asianHigh !== null ? 'ACTIVE' : 'INSUFFICIENT_BARS',
    result:
      asianHigh !== null && asianLow !== null
        ? close > asianHigh
          ? 'BULLISH'
          : close < asianLow
            ? 'BEARISH'
            : 'NEUTRAL'
        : 'NEUTRAL',
    confidence: asianHigh !== null ? 0.66 : 0,
    valueDisplay: asianHigh !== null && asianLow !== null ? `${asianLow.toFixed(2)}–${asianHigh.toFixed(2)}` : 'No Bars',
    reason:
      asianHigh !== null && asianLow !== null
        ? `Asian range ${asianLow.toFixed(2)}–${asianHigh.toFixed(2)}`
        : 'Asian UTC window bars not present in current lookback',
  });

  pushMethod('C13', 'London Session High/Low Liquidity', 'C', `${timeframe} UTC Session Bars`, {
    status: lonHigh !== null ? 'ACTIVE' : 'INSUFFICIENT_BARS',
    result:
      lonHigh !== null && lonLow !== null
        ? close > lonHigh
          ? 'BULLISH'
          : close < lonLow
            ? 'BEARISH'
            : 'NEUTRAL'
        : 'NEUTRAL',
    confidence: lonHigh !== null ? 0.68 : 0,
    valueDisplay: lonHigh !== null && lonLow !== null ? `${lonLow.toFixed(2)}–${lonHigh.toFixed(2)}` : 'No Bars',
    reason:
      lonHigh !== null && lonLow !== null
        ? `London range ${lonLow.toFixed(2)}–${lonHigh.toFixed(2)}`
        : 'London UTC window bars not present in current lookback',
  });

  pushMethod('C14', 'Internal vs External Liquidity Draw', 'C', `${timeframe} Swings`, {
    result: pd ? (pd.zone === 'DISCOUNT' ? 'BULLISH' : pd.zone === 'PREMIUM' ? 'BEARISH' : 'NEUTRAL') : 'NEUTRAL',
    confidence: 0.6,
    valueDisplay: bsl && ssl ? `${ssl.price.toFixed(0)} ↔ ${bsl.price.toFixed(0)}` : 'Range',
    reason: 'Evaluates draw toward external range extremes vs internal pools',
  });

  const wickSpike = last && Math.max(last.high - Math.max(last.open, last.close), Math.min(last.open, last.close) - last.low) >= atrVal * 1.3;
  pushMethod('C15', 'Stop-Hunt Wick Spike Filter', 'C', `${timeframe} OHLC`, {
    result: wickSpike && last ? (last.low < prev?.low ? 'BULLISH' : 'BEARISH') : 'NEUTRAL',
    confidence: wickSpike ? 0.72 : 0.35,
    valueDisplay: wickSpike ? 'Spike Detected' : 'Normal',
    reason: wickSpike ? 'Abnormal wick spike >= 1.3x ATR detected' : 'No abnormal stop-hunt spike',
  });

  pushMethod('C16', 'Double-Top BSL Magnet Cluster', 'C', `${timeframe} Swings`, {
    result: eqhActive ? 'BULLISH' : 'NEUTRAL',
    confidence: eqhActive ? 0.64 : 0.3,
    valueDisplay: eqhActive ? eqh.price.toFixed(2) : 'None',
    reason: eqhActive ? 'Unconsumed double-top highs above spot' : 'No unconsumed double-top',
  });

  pushMethod('C17', 'Double-Bottom SSL Magnet Cluster', 'C', `${timeframe} Swings`, {
    result: eqlActive ? 'BEARISH' : 'NEUTRAL',
    confidence: eqlActive ? 0.64 : 0.3,
    valueDisplay: eqlActive ? eql.price.toFixed(2) : 'None',
    reason: eqlActive ? 'Unconsumed double-bottom lows below spot' : 'No unconsumed double-bottom',
  });

  const nearest10 = Math.round(close / 10) * 10;
  const dist10 = Math.abs(close - nearest10);
  pushMethod('C18', 'Round-Number ($10) Liquidity Clustering', 'C', 'Spot Price', {
    result: dist10 <= atrVal * 0.8 ? (close > nearest10 ? 'BULLISH' : 'BEARISH') : 'NEUTRAL',
    confidence: dist10 <= atrVal * 0.8 ? 0.6 : 0.35,
    valueDisplay: `$${nearest10} (±$${dist10.toFixed(2)})`,
    reason: `Spot within $${dist10.toFixed(2)} of $${nearest10} institutional round figure`,
  });

  pushMethod('C19', 'Unmitigated Wick Liquidity Count', 'C', `${timeframe} Liquidity`, {
    result: sweeps.length > 0 ? lastSweep.direction : 'NEUTRAL',
    confidence: sweeps.length > 0 ? 0.62 : 0.35,
    valueDisplay: `${sweeps.length} sweeps`,
    reason: `${sweeps.length} liquidity sweep events recorded in recent window`,
  });

  const sweepPlusMss = lastSweep && latestMss && Math.abs(latestMss.breakTime - lastSweep.time) <= 600 && latestMss.direction === lastSweep.direction;
  pushMethod('C20', 'Sweep-to-MSS Reversal Confluence', 'C', `${timeframe} SMC + Liq`, {
    result: sweepPlusMss && lastSweep ? lastSweep.direction : 'NEUTRAL',
    confidence: sweepPlusMss ? 0.88 : 0.3,
    valueDisplay: sweepPlusMss && lastSweep ? `${lastSweep.direction} Confirmed` : 'Waiting',
    reason: sweepPlusMss
      ? 'Liquidity sweep immediately followed by same-direction displacement MSS'
      : 'No recent Sweep + MSS pair',
  });

  // =========================================================================
  // CATEGORY D: Trend & Momentum Intelligence (D01 - D20)
  // =========================================================================
  const fromInd = (
    id: string,
    code: string,
    label: string,
    req: string
  ) => {
    const snap = indMap.get(code);
    if (!snap || snap.status !== 'ACTIVE') {
      needBars(id, label, 'D', 20);
      return;
    }
    pushMethod(id, label, 'D', req, {
      result: snap.bias === 'UNAVAILABLE' ? 'NEUTRAL' : snap.bias,
      confidence: snap.bias === 'NEUTRAL' ? 0.45 : 0.74,
      valueDisplay: snap.valueDisplay,
      reason: snap.reason,
    });
  };

  const e9 = indMap.get('ema9')?.numericValue ?? null;
  const e20 = indMap.get('ema20')?.numericValue ?? null;
  const e50 = indMap.get('ema50')?.numericValue ?? null;
  const e100 = indMap.get('ema100')?.numericValue ?? null;
  const e200 = indMap.get('ema200')?.numericValue ?? null;

  const ribbonBull = e9 && e20 && e50 && e9 > e20 && e20 > e50;
  const ribbonBear = e9 && e20 && e50 && e9 < e20 && e20 < e50;
  pushMethod('D01', 'EMA 9/20/50 Scalping Ribbon', 'D', `${timeframe} OHLC (50+ bars)`, {
    status: e50 ? 'ACTIVE' : 'INSUFFICIENT_BARS',
    result: ribbonBull ? 'BULLISH' : ribbonBear ? 'BEARISH' : 'NEUTRAL',
    confidence: ribbonBull || ribbonBear ? 0.82 : 0.45,
    valueDisplay: ribbonBull ? 'Bull Stack' : ribbonBear ? 'Bear Stack' : 'Tangled',
    reason: `EMA9 (${e9?.toFixed(2) ?? '—'}) / EMA20 (${e20?.toFixed(2) ?? '—'}) / EMA50 (${e50?.toFixed(2) ?? '—'})`,
  });

  fromInd('D02', 'ema200', 'EMA 200 Macro Trend Filter', `${timeframe} OHLC (200+ bars)`);

  pushMethod('D03', 'Golden / Death Cross (EMA 50 vs 200)', 'D', `${timeframe} OHLC (200+ bars)`, {
    status: e50 && e200 ? 'ACTIVE' : 'INSUFFICIENT_BARS',
    result: e50 && e200 ? (e50 > e200 ? 'BULLISH' : 'BEARISH') : 'NEUTRAL',
    confidence: e50 && e200 ? 0.78 : 0,
    valueDisplay: e50 && e200 ? (e50 > e200 ? 'Golden' : 'Death') : 'NEED BARS',
    reason: e50 && e200 ? `EMA50 ${e50.toFixed(2)} vs EMA200 ${e200.toFixed(2)}` : 'Requires 200 bars',
  });

  pushMethod('D04', 'EMA 9/20 Momentum Cross', 'D', `${timeframe} OHLC (20+ bars)`, {
    status: e9 && e20 ? 'ACTIVE' : 'INSUFFICIENT_BARS',
    result: e9 && e20 ? (e9 > e20 ? 'BULLISH' : 'BEARISH') : 'NEUTRAL',
    confidence: e9 && e20 ? 0.74 : 0,
    valueDisplay: e9 && e20 ? (e9 > e20 ? '9 > 20' : '9 < 20') : 'NEED BARS',
    reason: e9 && e20 ? `EMA9 (${e9.toFixed(2)}) vs EMA20 (${e20.toFixed(2)})` : 'Requires 20 bars',
  });

  fromInd('D05', 'supertrend', 'Supertrend Regime Direction', `${timeframe} OHLC`);
  fromInd('D06', 'ichimoku', 'Ichimoku Cloud & TK Alignment', `${timeframe} OHLC`);
  fromInd('D07', 'psar', 'Parabolic SAR Stop-and-Reverse', `${timeframe} OHLC`);
  fromInd('D08', 'linreg', 'OLS Linear Regression Slope', `${timeframe} OHLC`);
  fromInd('D09', 'adx', 'ADX Trend Strength Gate', `${timeframe} OHLC`);
  fromInd('D10', 'dmi', 'DMI (+DI / -DI) Dominance', `${timeframe} OHLC`);
  fromInd('D11', 'rsi', 'RSI(14) Momentum Regime', `${timeframe} OHLC`);

  // D12: Pivot-based RSI Divergence
  const rsiSeries = indicators.series.rsi;
  let divResult: AnalysisBias = 'NEUTRAL';
  let divReason = 'No recent price/RSI divergence detected';
  if (rsiSeries.length >= 25 && smc.swings.length >= 4) {
    const rsiByTime = new Map(rsiSeries.map((pt) => [pt.time, pt.value]));
    const highs = smc.swings.filter((s) => s.type === 'HIGH').slice(-2);
    const lows = smc.swings.filter((s) => s.type === 'LOW').slice(-2);
    if (highs.length === 2) {
      const r1 = rsiByTime.get(highs[0].time);
      const r2 = rsiByTime.get(highs[1].time);
      if (r1 !== undefined && r2 !== undefined && highs[1].price > highs[0].price && r2 < r1 - 2) {
        divResult = 'BEARISH';
        divReason = `Bearish RSI divergence: price HH (${highs[1].price.toFixed(2)}) vs lower RSI (${r2.toFixed(1)} < ${r1.toFixed(1)})`;
      }
    }
    if (divResult === 'NEUTRAL' && lows.length === 2) {
      const r1 = rsiByTime.get(lows[0].time);
      const r2 = rsiByTime.get(lows[1].time);
      if (r1 !== undefined && r2 !== undefined && lows[1].price < lows[0].price && r2 > r1 + 2) {
        divResult = 'BULLISH';
        divReason = `Bullish RSI divergence: price LL (${lows[1].price.toFixed(2)}) vs higher RSI (${r2.toFixed(1)} > ${r1.toFixed(1)})`;
      }
    }
  }
  pushMethod('D12', 'RSI Swing Pivot Divergence', 'D', `${timeframe} Price + RSI`, {
    result: divResult,
    confidence: divResult !== 'NEUTRAL' ? 0.8 : 0.35,
    valueDisplay: divResult === 'NEUTRAL' ? 'None' : `${divResult} Div`,
    reason: divReason,
  });

  const histPts = indicators.series.macdHist;
  const hLast = histPts[histPts.length - 1]?.value ?? null;
  const hPrev = histPts[histPts.length - 2]?.value ?? null;
  pushMethod('D13', 'MACD Histogram Acceleration', 'D', `${timeframe} OHLC`, {
    status: hLast !== null && hPrev !== null ? 'ACTIVE' : 'INSUFFICIENT_BARS',
    result: hLast !== null && hPrev !== null ? (hLast > hPrev ? 'BULLISH' : 'BEARISH') : 'NEUTRAL',
    confidence: hLast !== null && hPrev !== null ? 0.72 : 0,
    valueDisplay: hLast !== null ? `${hLast >= 0 ? '+' : ''}${hLast.toFixed(3)}` : 'NEED BARS',
    reason: hLast !== null && hPrev !== null ? `MACD hist ${hLast.toFixed(3)} vs prior ${hPrev.toFixed(3)}` : 'Requires MACD history',
  });

  fromInd('D14', 'macd', 'MACD Signal Crossover', `${timeframe} OHLC`);
  fromInd('D15', 'stochastic', 'Stochastic %K / %D Alignment', `${timeframe} OHLC`);
  fromInd('D16', 'cci', 'CCI (±100) Cyclical Breakout', `${timeframe} OHLC`);
  fromInd('D17', 'williams_r', 'Williams %R Exhaustion Zone', `${timeframe} OHLC`);
  fromInd('D18', 'roc', 'Rate of Change (ROC) Velocity', `${timeframe} OHLC`);
  fromInd('D19', 'trix', 'TRIX Triple-EMA Momentum', `${timeframe} OHLC`);
  fromInd('D20', 'hma20', 'Hull MA (HMA 20) Zero-Lag Trend', `${timeframe} OHLC`);

  // =========================================================================
  // CATEGORY E: Volatility & Statistical Analysis (E01 - E20)
  // =========================================================================
  const closes = bars.map((b) => b.close);
  const rets = logReturns(closes.slice(-60));
  const stats = computeSkewnessAndKurtosis(rets.slice(-30));
  const hurst = computeHurstEstimate(rets);

  const fromVol = (id: string, code: string, label: string) => {
    const snap = indMap.get(code);
    if (!snap || snap.status !== 'ACTIVE') {
      needBars(id, label, 'E', 20);
      return;
    }
    pushMethod(id, label, 'E', `${timeframe} OHLC`, {
      result: snap.bias === 'UNAVAILABLE' ? 'NEUTRAL' : snap.bias,
      confidence: 0.65,
      valueDisplay: snap.valueDisplay,
      reason: snap.reason,
    });
  };

  fromVol('E01', 'atr', 'ATR(14) Volatility Magnitude');
  fromVol('E02', 'natr', 'Normalized ATR (% of Spot)');
  fromVol('E03', 'bollinger', 'Bollinger Band %B Position');

  const bbU = indicators.series.bbUpper[indicators.series.bbUpper.length - 1]?.value;
  const bbL = indicators.series.bbLower[indicators.series.bbLower.length - 1]?.value;
  const kcU = indicators.series.keltnerUpper[indicators.series.keltnerUpper.length - 1]?.value;
  const kcL = indicators.series.keltnerLower[indicators.series.keltnerLower.length - 1]?.value;
  const ttmSqueeze = bbU !== undefined && bbL !== undefined && kcU !== undefined && kcL !== undefined && bbU < kcU && bbL > kcL;
  pushMethod('E04', 'TTM Bollinger-Keltner Squeeze', 'E', `${timeframe} BB + Keltner`, {
    status: bbU !== undefined && kcU !== undefined ? 'ACTIVE' : 'INSUFFICIENT_BARS',
    result: 'NEUTRAL',
    confidence: ttmSqueeze ? 0.78 : 0.45,
    valueDisplay: ttmSqueeze ? 'SQUEEZE ON' : 'Normal',
    reason: ttmSqueeze
      ? 'Bollinger Bands compressed inside Keltner Channels (impending expansion)'
      : 'Bands outside Keltner envelope',
  });

  fromVol('E05', 'donchian', 'Donchian 20-Bar Channel Breakout');
  fromVol('E06', 'choppiness', 'Choppiness Index Regime');
  fromVol('E07', 'hv', 'Historical Volatility (Log-Return)');
  fromVol('E08', 'rv', 'Realized Volatility (Parkinson)');
  fromVol('E09', 'stddev', '20-Bar Price Standard Deviation');
  fromVol('E10', 'ulcer', 'Ulcer Downside Stress Index');

  const sma20Val = indMap.get('sma20')?.numericValue ?? null;
  const sdVal = indMap.get('stddev')?.numericValue ?? null;
  const zScore = sma20Val && sdVal && sdVal > 0 ? (close - sma20Val) / sdVal : null;
  pushMethod('E11', 'Price Z-Score vs SMA(20)', 'E', `${timeframe} OHLC (20+ bars)`, {
    status: zScore !== null ? 'ACTIVE' : 'INSUFFICIENT_BARS',
    result: zScore !== null ? (zScore > 2 ? 'BEARISH' : zScore < -2 ? 'BULLISH' : zScore > 0.5 ? 'BULLISH' : zScore < -0.5 ? 'BEARISH' : 'NEUTRAL') : 'NEUTRAL',
    confidence: zScore !== null ? (Math.abs(zScore) > 2 ? 0.76 : 0.55) : 0,
    valueDisplay: zScore !== null ? `${zScore >= 0 ? '+' : ''}${zScore.toFixed(2)}σ` : 'NEED BARS',
    reason: zScore !== null ? `Spot is ${zScore.toFixed(2)} standard deviations from SMA(20)` : 'Requires 20 bars',
  });

  pushMethod('E12', 'Return Distribution Skewness (30-Bar)', 'E', `${timeframe} Returns`, {
    status: stats ? 'ACTIVE' : 'INSUFFICIENT_BARS',
    result: stats ? (stats.skew > 0.35 ? 'BULLISH' : stats.skew < -0.35 ? 'BEARISH' : 'NEUTRAL') : 'NEUTRAL',
    confidence: stats ? 0.6 : 0,
    valueDisplay: stats ? stats.skew.toFixed(2) : 'NEED BARS',
    reason: stats ? `Log-return skewness: ${stats.skew.toFixed(2)}` : 'Requires 30 bars',
  });

  pushMethod('E13', 'Excess Kurtosis Fat-Tail Risk', 'E', `${timeframe} Returns`, {
    status: stats ? 'ACTIVE' : 'INSUFFICIENT_BARS',
    result: 'NEUTRAL',
    confidence: stats && stats.kurtosis > 2 ? 0.7 : 0.45,
    valueDisplay: stats ? stats.kurtosis.toFixed(2) : 'NEED BARS',
    reason: stats ? `Excess kurtosis: ${stats.kurtosis.toFixed(2)} (${stats.kurtosis > 2 ? 'fat tails' : 'normal tails'})` : 'Requires 30 bars',
  });

  pushMethod('E14', 'Hurst Exponent Persistence Estimate', 'E', `${timeframe} Returns (32+ bars)`, {
    status: hurst !== null ? 'ACTIVE' : 'INSUFFICIENT_BARS',
    result: 'NEUTRAL',
    confidence: hurst !== null ? 0.65 : 0,
    valueDisplay: hurst !== null ? `H = ${hurst.toFixed(2)}` : 'NEED BARS',
    reason:
      hurst !== null
        ? `H=${hurst.toFixed(2)} (${hurst > 0.55 ? 'trending/persistent' : hurst < 0.45 ? 'mean-reverting' : 'random walk'})`
        : 'Requires 32+ bars',
  });

  // Variance ratio (2-bar vs 1-bar variance)
  let varRatio: number | null = null;
  if (rets.length >= 24) {
    const mean1 = rets.reduce((a, b) => a + b, 0) / rets.length;
    const var1 = rets.reduce((s, r) => s + (r - mean1) ** 2, 0) / rets.length;
    const rets2: number[] = [];
    for (let i = 1; i < rets.length; i += 2) rets2.push(rets[i - 1] + rets[i]);
    const mean2 = rets2.reduce((a, b) => a + b, 0) / rets2.length;
    const var2 = rets2.reduce((s, r) => s + (r - mean2) ** 2, 0) / rets2.length;
    varRatio = var1 > 0 ? var2 / (2 * var1) : 1;
  }
  pushMethod('E15', 'Lo-MacKinlay Variance Ratio', 'E', `${timeframe} Returns`, {
    status: varRatio !== null ? 'ACTIVE' : 'INSUFFICIENT_BARS',
    result: 'NEUTRAL',
    confidence: varRatio !== null ? 0.6 : 0,
    valueDisplay: varRatio !== null ? `VR = ${varRatio.toFixed(2)}` : 'NEED BARS',
    reason: varRatio !== null ? `Variance ratio ${varRatio.toFixed(2)} (>1 trend, <1 mean-reversion)` : 'Requires 24+ bars',
  });

  const ranges100 = bars.slice(-100).map((b) => b.high - b.low);
  const curRange = last ? last.high - last.low : 0;
  const rangePctRank =
    ranges100.length > 0
      ? (ranges100.filter((r) => r <= curRange).length / ranges100.length) * 100
      : 50;
  pushMethod('E16', 'Bar Range Percentile (100-Bar)', 'E', `${timeframe} OHLC`, {
    result: 'NEUTRAL',
    confidence: 0.62,
    valueDisplay: `${rangePctRank.toFixed(0)}th pct`,
    reason: `Latest candle range ranks at ${rangePctRank.toFixed(0)}th percentile of last ${ranges100.length} bars`,
  });

  const atrSeries = indicators.series.atr;
  const atrMean =
    atrSeries.length >= 20
      ? atrSeries.slice(-20).reduce((s, p) => s + p.value, 0) / 20
      : atrVal;
  pushMethod('E17', 'ATR Expansion vs 20-Bar Mean', 'E', `${timeframe} ATR`, {
    result: 'NEUTRAL',
    confidence: 0.64,
    valueDisplay: `${(atrVal / Math.max(0.01, atrMean)).toFixed(2)}x`,
    reason: `Current ATR ($${atrVal.toFixed(2)}) vs 20-bar mean ($${atrMean.toFixed(2)})`,
  });

  const atrShort =
    atrSeries.length >= 5 ? atrSeries.slice(-5).reduce((s, p) => s + p.value, 0) / 5 : atrVal;
  pushMethod('E18', 'Volatility Contraction Ratio (5/20)', 'E', `${timeframe} ATR`, {
    result: 'NEUTRAL',
    confidence: 0.62,
    valueDisplay: `${(atrShort / Math.max(0.01, atrMean)).toFixed(2)}`,
    reason: `Short-term ATR(5) / ATR(20) ratio = ${(atrShort / Math.max(0.01, atrMean)).toFixed(2)}`,
  });

  const upperTailAvg =
    bars.slice(-20).reduce((s, b) => s + (b.high - Math.max(b.open, b.close)), 0) /
    Math.max(1, Math.min(20, bars.length));
  const lowerTailAvg =
    bars.slice(-20).reduce((s, b) => s + (Math.min(b.open, b.close) - b.low), 0) /
    Math.max(1, Math.min(20, bars.length));
  pushMethod('E19', '20-Bar Wick Asymmetry Bias', 'E', `${timeframe} OHLC`, {
    result: lowerTailAvg > upperTailAvg * 1.2 ? 'BULLISH' : upperTailAvg > lowerTailAvg * 1.2 ? 'BEARISH' : 'NEUTRAL',
    confidence: 0.58,
    valueDisplay: `L:${lowerTailAvg.toFixed(2)} / U:${upperTailAvg.toFixed(2)}`,
    reason: `20-bar mean lower wick ($${lowerTailAvg.toFixed(2)}) vs upper wick ($${upperTailAvg.toFixed(2)})`,
  });

  const distEma20Atr = e20 ? (close - e20) / Math.max(0.01, atrVal) : null;
  pushMethod('E20', 'Mean-Extension Distance in ATRs', 'E', `${timeframe} EMA20 + ATR`, {
    status: distEma20Atr !== null ? 'ACTIVE' : 'INSUFFICIENT_BARS',
    result: distEma20Atr !== null ? (distEma20Atr > 2.2 ? 'BEARISH' : distEma20Atr < -2.2 ? 'BULLISH' : 'NEUTRAL') : 'NEUTRAL',
    confidence: distEma20Atr !== null ? 0.68 : 0,
    valueDisplay: distEma20Atr !== null ? `${distEma20Atr >= 0 ? '+' : ''}${distEma20Atr.toFixed(2)} ATR` : 'NEED BARS',
    reason: distEma20Atr !== null ? `Spot is ${distEma20Atr.toFixed(2)} ATR from EMA(20)` : 'Requires 20 bars',
  });

  // =========================================================================
  // CATEGORY F: Gold-Specific Market Intelligence (F01 - F20)
  // =========================================================================
  const vel5 = bars.length >= 6 ? close - bars[bars.length - 6].close : 0;
  pushMethod('F01', 'XAUUSD 5-Bar Price Velocity', 'F', `${timeframe} OHLC`, {
    result: vel5 > atrVal * 0.5 ? 'BULLISH' : vel5 < -atrVal * 0.5 ? 'BEARISH' : 'NEUTRAL',
    confidence: 0.72,
    valueDisplay: `${vel5 >= 0 ? '+' : ''}$${vel5.toFixed(2)}`,
    reason: `Net 5-bar price velocity: ${vel5 >= 0 ? '+' : ''}$${vel5.toFixed(2)}`,
  });

  const tvMean =
    bars.slice(-20).reduce((s, b) => s + b.tickVolume, 0) / Math.max(1, Math.min(20, bars.length));
  const tvRatio = last && tvMean > 0 ? last.tickVolume / tvMean : 1;
  pushMethod('F02', 'OTC Tick Acceleration Ratio', 'F', `${timeframe} Tick Count`, {
    result: 'NEUTRAL',
    confidence: tvRatio > 1.5 ? 0.7 : 0.45,
    valueDisplay: `${tvRatio.toFixed(2)}x`,
    reason: `Active bar tick count (${last?.tickVolume ?? 0}) vs 20-bar mean (${tvMean.toFixed(0)})`,
  });

  const spread = tick?.spread ?? 0;
  const spreadToAtr = spread / Math.max(0.01, atrVal);
  pushMethod('F03', 'XAUUSD Spread Expansion Monitor', 'F', 'Live Bid/Ask Tick', {
    status: tick ? 'ACTIVE' : 'UNAVAILABLE',
    result: 'NEUTRAL',
    confidence: tick ? 0.75 : 0,
    valueDisplay: tick ? `$${spread.toFixed(2)} (${(spreadToAtr * 100).toFixed(1)}% ATR)` : 'UNAVAILABLE',
    reason: tick ? `Live spread $${spread.toFixed(2)} (${(spreadToAtr * 100).toFixed(1)}% of ATR)` : 'No active quote',
    missingDependency: tick ? undefined : 'Live Bid/Ask quote',
  });

  const midSkew = tick ? ((tick.mid - tick.low) / Math.max(0.01, tick.high - tick.low)) * 100 : 50;
  pushMethod('F04', 'Intraday Spot Range Position', 'F', 'Live XAUUSD Quote', {
    status: tick ? 'ACTIVE' : 'UNAVAILABLE',
    result: tick ? (midSkew > 65 ? 'BULLISH' : midSkew < 35 ? 'BEARISH' : 'NEUTRAL') : 'UNAVAILABLE',
    confidence: tick ? 0.65 : 0,
    valueDisplay: tick ? `${midSkew.toFixed(1)}%` : 'UNAVAILABLE',
    reason: tick ? `Spot sits at ${midSkew.toFixed(1)}% of daily range (${tick.low.toFixed(2)}–${tick.high.toFixed(2)})` : 'No active quote',
  });

  const utcHour = new Date(dataTimestamp).getUTCHours();
  const inAsian = utcHour >= 0 && utcHour < 9;
  const inLondon = utcHour >= 7 && utcHour < 16;
  const inNy = utcHour >= 12 && utcHour < 21;
  const inOverlap = utcHour >= 12 && utcHour < 16;

  pushMethod('F05', 'Asian Session Gold Regime', 'F', 'UTC Clock + OHLC', {
    result: 'NEUTRAL',
    confidence: inAsian ? 0.65 : 0.4,
    valueDisplay: inAsian ? 'ACTIVE' : 'INACTIVE',
    reason: inAsian ? 'Asian session active (00:00–09:00 UTC)' : 'Outside Asian liquidity window',
  });

  pushMethod('F06', 'London Session Gold Impulse', 'F', 'UTC Clock + OHLC', {
    result: inLondon ? smc.internalTrend : 'NEUTRAL',
    confidence: inLondon ? 0.72 : 0.4,
    valueDisplay: inLondon ? 'ACTIVE' : 'INACTIVE',
    reason: inLondon ? 'London bullion window active (07:00–16:00 UTC)' : 'Outside London window',
  });

  pushMethod('F07', 'New York Session Gold Impulse', 'F', 'UTC Clock + OHLC', {
    result: inNy ? smc.internalTrend : 'NEUTRAL',
    confidence: inNy ? 0.72 : 0.4,
    valueDisplay: inNy ? 'ACTIVE' : 'INACTIVE',
    reason: inNy ? 'NY COMEX/spot hours active (12:00–21:00 UTC)' : 'Outside NY hours',
  });

  pushMethod('F08', 'London / NY Peak Overlap Window', 'F', 'UTC Clock', {
    result: inOverlap ? smc.internalTrend : 'NEUTRAL',
    confidence: inOverlap ? 0.8 : 0.4,
    valueDisplay: inOverlap ? 'PEAK OVERLAP' : 'Normal',
    reason: inOverlap ? 'Highest gold liquidity overlap (12:00–16:00 UTC)' : 'Outside 12:00–16:00 UTC overlap',
  });

  pushMethod('F09', 'Gold Volatility Regime Classifier', 'F', `${timeframe} CHOP + ADX`, {
    result: 'NEUTRAL',
    confidence: 0.7,
    valueDisplay: indicators.agreement.volatilityRegime.replace('_', ' '),
    reason: `Classified via Choppiness & ADX as ${indicators.agreement.volatilityRegime}`,
  });

  // F10–F14: Real BiQuote XAGUSD & DXY cross-market data!
  const xag = macro?.xagusd;
  const dxy = macro?.dxy;

  const goldSilverRatio = xag?.available && xag.mid && xag.mid > 0 ? close / xag.mid : null;
  pushMethod('F10', 'Gold / Silver Ratio (XAU/XAG)', 'F', 'BiQuote XAUUSD + XAGUSD', {
    status: goldSilverRatio !== null ? 'ACTIVE' : 'UNAVAILABLE',
    result:
      goldSilverRatio !== null && tick && xag?.dayDiffPercent !== null
        ? (tick.dayDiffPercent > (xag?.dayDiffPercent ?? 0) ? 'BULLISH' : 'BEARISH')
        : 'NEUTRAL',
    confidence: goldSilverRatio !== null ? 0.66 : 0,
    valueDisplay: goldSilverRatio !== null ? goldSilverRatio.toFixed(2) : 'UNAVAILABLE',
    timestamp: xag?.timestamp ?? dataTimestamp,
    reason:
      goldSilverRatio !== null
        ? `XAU/XAG ratio = ${goldSilverRatio.toFixed(2)} (Gold ${tick?.dayDiffPercent.toFixed(2)}% vs Silver ${xag?.dayDiffPercent?.toFixed(2)}%)`
        : 'Waiting for BiQuote XAGUSD feed',
    missingDependency: goldSilverRatio !== null ? undefined : 'BiQuote XAGUSD quote',
  });

  const xauRets = logReturns(bars.slice(-35).map((b) => b.close));
  const xagRets = xag?.available ? logReturns(xag.closes.slice(-35)) : [];
  const xagCorr = pearsonCorrelation(xauRets, xagRets);
  pushMethod('F11', 'XAUUSD–XAGUSD Rolling Correlation', 'F', 'BiQuote XAUUSD + XAGUSD OHLC', {
    status: xagCorr !== null ? 'ACTIVE' : 'UNAVAILABLE',
    result:
      xagCorr !== null && xag?.dayDiffPercent !== null
        ? xagCorr > 0.3 && (xag?.dayDiffPercent ?? 0) > 0.2
          ? 'BULLISH'
          : xagCorr > 0.3 && (xag?.dayDiffPercent ?? 0) < -0.2
            ? 'BEARISH'
            : 'NEUTRAL'
        : 'NEUTRAL',
    confidence: xagCorr !== null ? 0.72 : 0,
    valueDisplay: xagCorr !== null ? `r = ${xagCorr.toFixed(2)}` : 'UNAVAILABLE',
    timestamp: xag?.barsTimestamp ?? dataTimestamp,
    reason:
      xagCorr !== null
        ? `Rolling correlation r=${xagCorr.toFixed(2)} (${xagRets.length} bars) · Silver ${xag?.dayDiffPercent?.toFixed(2)}%`
        : 'Insufficient XAGUSD OHLC bars',
    missingDependency: xagCorr !== null ? undefined : 'BiQuote XAGUSD OHLC',
  });

  const dxyRets = dxy?.available ? logReturns(dxy.closes.slice(-35)) : [];
  const dxyCorr = pearsonCorrelation(xauRets, dxyRets);
  pushMethod('F12', 'XAUUSD–DXY Inverse Correlation', 'F', 'BiQuote XAUUSD + DXY OHLC', {
    status: dxyCorr !== null ? 'ACTIVE' : 'UNAVAILABLE',
    result:
      dxyCorr !== null && dxy?.dayDiffPercent !== null
        ? dxyCorr < -0.2 && (dxy?.dayDiffPercent ?? 0) < -0.05
          ? 'BULLISH'
          : dxyCorr < -0.2 && (dxy?.dayDiffPercent ?? 0) > 0.05
            ? 'BEARISH'
            : 'NEUTRAL'
        : 'NEUTRAL',
    confidence: dxyCorr !== null ? 0.76 : 0,
    valueDisplay: dxyCorr !== null ? `r = ${dxyCorr.toFixed(2)}` : 'UNAVAILABLE',
    timestamp: dxy?.barsTimestamp ?? dataTimestamp,
    reason:
      dxyCorr !== null
        ? `Gold-DXY rolling r=${dxyCorr.toFixed(2)} · DXY ${dxy?.mid?.toFixed(2)} (${dxy?.dayDiffPercent?.toFixed(2)}%)`
        : 'Insufficient DXY OHLC bars',
    missingDependency: dxyCorr !== null ? undefined : 'BiQuote DXY OHLC',
  });

  pushMethod('F13', 'DXY Intraday Directional Pressure', 'F', 'BiQuote DXY Quote', {
    status: dxy?.available && dxy.dayDiffPercent !== null ? 'ACTIVE' : 'UNAVAILABLE',
    result:
      dxy?.available && dxy.dayDiffPercent !== null
        ? dxy.dayDiffPercent < -0.1
          ? 'BULLISH'
          : dxy.dayDiffPercent > 0.1
            ? 'BEARISH'
            : 'NEUTRAL'
        : 'UNAVAILABLE',
    confidence: dxy?.available ? 0.72 : 0,
    valueDisplay: dxy?.available ? `DXY ${dxy.mid?.toFixed(2)} (${dxy.dayDiffPercent?.toFixed(2)}%)` : 'UNAVAILABLE',
    timestamp: dxy?.timestamp ?? dataTimestamp,
    reason:
      dxy?.available
        ? `USD Index ${dxy.dayDiffPercent && dxy.dayDiffPercent > 0 ? 'strengthening (+headwind for Gold)' : 'softening (+tailwind for Gold)'}`
        : 'BiQuote DXY quote unavailable',
    missingDependency: dxy?.available ? undefined : 'BiQuote DXY live quote',
  });

  const relStrength =
    tick && xag?.available && dxy?.available
      ? tick.dayDiffPercent - ((xag.dayDiffPercent ?? 0) - (dxy.dayDiffPercent ?? 0)) / 2
      : null;
  pushMethod('F14', 'Gold Cross-Asset Relative Strength', 'F', 'XAUUSD + XAGUSD + DXY', {
    status: relStrength !== null ? 'ACTIVE' : 'UNAVAILABLE',
    result: relStrength !== null ? (relStrength > 0.15 ? 'BULLISH' : relStrength < -0.15 ? 'BEARISH' : 'NEUTRAL') : 'UNAVAILABLE',
    confidence: relStrength !== null ? 0.68 : 0,
    valueDisplay: relStrength !== null ? `${relStrength >= 0 ? '+' : ''}${relStrength.toFixed(2)}%` : 'UNAVAILABLE',
    reason:
      relStrength !== null
        ? `Gold relative performance vs Silver/DXY basket: ${relStrength.toFixed(2)}%`
        : 'Requires simultaneous XAGUSD and DXY quotes',
    missingDependency: relStrength !== null ? undefined : 'BiQuote XAGUSD & DXY',
  });

  const nearest50 = Math.round(close / 50) * 50;
  const dist50 = Math.abs(close - nearest50);
  pushMethod('F15', 'Major $50 / $100 Psychological Magnet', 'F', 'XAUUSD Spot', {
    result: dist50 <= atrVal * 2 ? (close >= nearest50 ? 'BULLISH' : 'BEARISH') : 'NEUTRAL',
    confidence: dist50 <= atrVal * 2 ? 0.65 : 0.4,
    valueDisplay: `$${nearest50} (±$${dist50.toFixed(2)})`,
    reason: `Distance to nearest $50 increment ($${nearest50}): $${dist50.toFixed(2)}`,
  });

  const nearest25 = Math.round(close / 25) * 25;
  pushMethod('F16', 'Quarter-Figure ($25) Institutional Reaction', 'F', 'XAUUSD Spot', {
    result: Math.abs(close - nearest25) <= atrVal ? (close >= nearest25 ? 'BULLISH' : 'BEARISH') : 'NEUTRAL',
    confidence: 0.58,
    valueDisplay: `$${nearest25}`,
    reason: `Nearest $25 level is $${nearest25} (delta: $${(close - nearest25).toFixed(2)})`,
  });

  // Unavailable Gold Macro Feeds (F17 - F20)
  unavailable('F17', 'COMEX Gold Futures Basis (GC vs Spot)', 'F', 'CME COMEX Futures Feed', 'COMEX Gold Futures (GC) feed', 'Disabled: BiQuote does not carry centralized COMEX futures or settlement basis.');
  unavailable('F18', 'US 10-Year Treasury Yield Correlation', 'F', 'US10Y Sovereign Yield Feed', 'US10Y live yield feed', 'Disabled: US Treasury yield symbol is absent from BiQuote feed.');
  unavailable('F19', 'US TIPS Real Yield Gold Driver', 'F', '10Y TIPS Real Yield Feed', 'US 10Y Real Yield (DFII10)', 'Disabled: Inflation-indexed real yield data requires FRED/licensed bond feed.');
  unavailable('F20', 'Central Bank & Gold ETF Flow Tracker', 'F', 'WGC / SPDR GLD Holdings Feed', 'ETF / Central Bank reserve holdings', 'Disabled: No verified ETF or central-bank reserve holdings feed connected.');

  // =========================================================================
  // CATEGORY G: Institutional & Order-Flow Analysis (G01 - G20)
  // =========================================================================
  pushMethod('G01', 'OTC Bid/Ask Spread Regime', 'G', 'BiQuote Live Tick', {
    status: tick ? 'ACTIVE' : 'UNAVAILABLE',
    result: 'NEUTRAL',
    confidence: tick ? 0.78 : 0,
    valueDisplay: tick ? `$${tick.spread.toFixed(2)}` : 'UNAVAILABLE',
    reason: tick ? `OTC spread $${tick.spread.toFixed(2)} on ${tick.source} (${tick.exchange})` : 'No live quote',
  });

  pushMethod('G02', 'OTC Tick Burst Intensity', 'G', `${timeframe} Tick Count`, {
    result: 'NEUTRAL',
    confidence: 0.65,
    valueDisplay: `${tvRatio.toFixed(2)}x`,
    reason: `Broker tick updates (${last?.tickVolume ?? 0}) vs 20-bar avg (OTC proxy only, not exchange volume)`,
  });

  const tickEff = last && last.tickVolume > 0 ? Math.abs(last.close - last.open) / last.tickVolume : 0;
  pushMethod('G03', 'OTC Tick-to-Price Efficiency', 'G', `${timeframe} OHLC + Ticks`, {
    result: last ? (last.close > last.open && tvRatio > 1.1 ? 'BULLISH' : last.close < last.open && tvRatio > 1.1 ? 'BEARISH' : 'NEUTRAL') : 'NEUTRAL',
    confidence: 0.58,
    valueDisplay: `${(tickEff * 100).toFixed(2)} pts/tick`,
    reason: `Price displacement per broker tick update (OTC quote microstructure)`,
  });

  pushMethod('G04', 'Feed Continuity & Quote Freshness', 'G', 'SignalR / REST Telemetry', {
    status: health ? 'ACTIVE' : 'UNAVAILABLE',
    result: 'NEUTRAL',
    confidence: health?.status === 'LIVE' ? 0.9 : 0.4,
    valueDisplay: health ? `${health.status} (${health.quoteAgeMs ?? '—'}ms)` : 'UNAVAILABLE',
    reason: health ? `Transport ${health.transport}, ${health.duplicatesRejected} duplicates filtered` : 'Health unavailable',
  });

  // G05 - G20: Strictly gated centralized exchange & order-flow modules
  const gatedOrderFlow: Array<[string, string, string]> = [
    ['G05', 'Exchange On-Balance Volume (OBV)', 'Centralized volume > 0'],
    ['G06', 'Money Flow Index (MFI 14)', 'Centralized volume > 0'],
    ['G07', 'Exchange Session VWAP', 'Centralized volume > 0'],
    ['G08', 'Volume Profile (POC / VAH / VAL)', 'Centralized volume > 0'],
    ['G09', 'Bar Volume Delta (Ask - Bid)', 'Trade aggressor side feed'],
    ['G10', 'Cumulative Volume Delta (CVD)', 'Trade aggressor side feed'],
    ['G11', 'Footprint Bid/Ask Cluster Absorption', 'Level-2 price-level footprint'],
    ['G12', 'Footprint Diagonal Imbalance', 'Level-2 price-level footprint'],
    ['G13', 'Limit Order Book (DOM) Depth Ratio', 'Exchange Level-2 DOM'],
    ['G14', 'Iceberg / Hidden Liquidity Detection', 'Tick-level MBO / DOM feed'],
    ['G15', 'COMEX Gold Open Interest Delta', 'CME COMEX daily OI report'],
    ['G16', 'COT Commercial Hedger Positioning', 'CFTC weekly COT report'],
    ['G17', 'COT Managed Money Net Long/Short', 'CFTC weekly COT report'],
    ['G18', 'Institutional Block Trade Tape', 'CME block trade feed'],
    ['G19', 'Options Gamma / Put-Call Skew', 'COMEX Gold options chain'],
    ['G20', 'Futures Roll / Term Structure', 'COMEX front/back month curve'],
  ];

  for (const [id, name, dep] of gatedOrderFlow) {
    unavailable(
      id,
      name,
      'G',
      dep,
      dep,
      `Disabled: BiQuote OTC CFD feed does not provide ${dep.toLowerCase()}. Never fabricated.`
    );
  }

  // =========================================================================
  // CATEGORY H: Fibonacci, Support & Resistance (H01 - H20)
  // =========================================================================
  const fibs = smc.fibLevels;
  const fib236 = fibs.find((f) => f.ratio === '23.6%')?.price ?? close;
  const fib382 = fibs.find((f) => f.ratio === '38.2%')?.price ?? close;
  const fib500 = fibs.find((f) => f.ratio === '50.0%')?.price ?? close;
  const fib618 = fibs.find((f) => f.ratio === '61.8%')?.price ?? close;
  const fib786 = fibs.find((f) => f.ratio === '78.6%')?.price ?? close;
  const rHigh = smc.premiumDiscount?.rangeHigh ?? close;
  const rLow = smc.premiumDiscount?.rangeLow ?? close;
  const rSpan = Math.max(0.01, rHigh - rLow);

  const checkFibNear = (target: number, bullBiasWhenAbove: boolean): AnalysisBias => {
    if (Math.abs(close - target) <= atrVal * 0.6) {
      return bullBiasWhenAbove ? 'BULLISH' : 'BEARISH';
    }
    return 'NEUTRAL';
  };

  pushMethod('H01', 'Fibonacci 23.6% Retracement', 'H', `${timeframe} Swing Range`, {
    result: checkFibNear(fib236, smc.externalTrend === 'BULLISH'),
    confidence: 0.62,
    valueDisplay: fib236.toFixed(2),
    reason: `23.6% level at ${fib236.toFixed(2)}`,
  });
  pushMethod('H02', 'Fibonacci 38.2% Shallow Pullback', 'H', `${timeframe} Swing Range`, {
    result: checkFibNear(fib382, smc.externalTrend === 'BULLISH'),
    confidence: 0.68,
    valueDisplay: fib382.toFixed(2),
    reason: `38.2% level at ${fib382.toFixed(2)}`,
  });
  pushMethod('H03', 'Fibonacci 50.0% Equilibrium', 'H', `${timeframe} Swing Range`, {
    result: checkFibNear(fib500, close >= fib500),
    confidence: 0.7,
    valueDisplay: fib500.toFixed(2),
    reason: `50.0% midpoint at ${fib500.toFixed(2)}`,
  });
  pushMethod('H04', 'Fibonacci 61.8% Golden Ratio', 'H', `${timeframe} Swing Range`, {
    result: checkFibNear(fib618, smc.externalTrend === 'BULLISH'),
    confidence: 0.78,
    valueDisplay: fib618.toFixed(2),
    reason: `61.8% Golden Ratio at ${fib618.toFixed(2)}`,
  });
  pushMethod('H05', 'Fibonacci 78.6% Deep Retracement', 'H', `${timeframe} Swing Range`, {
    result: checkFibNear(fib786, smc.externalTrend === 'BULLISH'),
    confidence: 0.74,
    valueDisplay: fib786.toFixed(2),
    reason: `78.6% OTE boundary at ${fib786.toFixed(2)}`,
  });

  const ext127 = smc.externalTrend === 'BEARISH' ? rLow - rSpan * 0.272 : rHigh + rSpan * 0.272;
  const ext161 = smc.externalTrend === 'BEARISH' ? rLow - rSpan * 0.618 : rHigh + rSpan * 0.618;
  pushMethod('H06', 'Fibonacci 127.2% Extension Target', 'H', `${timeframe} Swing Range`, {
    result: smc.externalTrend,
    confidence: 0.64,
    valueDisplay: ext127.toFixed(2),
    reason: `Projected 127.2% extension target at ${ext127.toFixed(2)}`,
  });
  pushMethod('H07', 'Fibonacci 161.8% Golden Extension', 'H', `${timeframe} Swing Range`, {
    result: smc.externalTrend,
    confidence: 0.66,
    valueDisplay: ext161.toFixed(2),
    reason: `Projected 161.8% extension target at ${ext161.toFixed(2)}`,
  });

  // Classic & Camarilla Pivots from D1 prior day bar
  const d1Prev = macro && macro.xauusdD1Bars.length >= 2 ? macro.xauusdD1Bars[macro.xauusdD1Bars.length - 2] : null;
  if (d1Prev) {
    const pp = (d1Prev.high + d1Prev.low + d1Prev.close) / 3;
    const r1 = 2 * pp - d1Prev.low;
    const s1 = 2 * pp - d1Prev.high;
    const dRange = d1Prev.high - d1Prev.low;
    const camH3 = d1Prev.close + dRange * 1.1 / 4;
    const camL3 = d1Prev.close - dRange * 1.1 / 4;

    pushMethod('H08', 'Classic Daily Pivot Point (PP)', 'H', 'XAUUSD D1 Prior Bar', {
      result: close > pp ? 'BULLISH' : close < pp ? 'BEARISH' : 'NEUTRAL',
      confidence: 0.72,
      valueDisplay: `PP ${pp.toFixed(2)}`,
      reason: `Spot ${close.toFixed(2)} ${close >= pp ? 'above' : 'below'} daily PP ${pp.toFixed(2)} (S1 ${s1.toFixed(2)} / R1 ${r1.toFixed(2)})`,
    });
    pushMethod('H09', 'Camarilla H3 / L3 Intraday Pivots', 'H', 'XAUUSD D1 Prior Bar', {
      result: close > camH3 ? 'BULLISH' : close < camL3 ? 'BEARISH' : 'NEUTRAL',
      confidence: 0.7,
      valueDisplay: `${camL3.toFixed(2)}–${camH3.toFixed(2)}`,
      reason: `Camarilla L3 (${camL3.toFixed(2)}) / H3 (${camH3.toFixed(2)})`,
    });
  } else {
    unavailable('H08', 'Classic Daily Pivot Point (PP)', 'H', 'XAUUSD D1 Prior Bar', 'XAUUSD D1 OHLC', 'Requires D1 bars for daily pivot calculation.');
    unavailable('H09', 'Camarilla H3 / L3 Intraday Pivots', 'H', 'XAUUSD D1 Prior Bar', 'XAUUSD D1 OHLC', 'Requires D1 bars for Camarilla pivot calculation.');
  }

  const res1 = smc.keyLevels.find((k) => k.kind === 'RESISTANCE');
  const sup1 = smc.keyLevels.find((k) => k.kind === 'SUPPORT');
  pushMethod('H10', 'Clustered Swing Resistance Level', 'H', `${timeframe} Swings`, {
    result: res1 ? (close > res1.price ? 'BULLISH' : Math.abs(close - res1.price) <= atrVal * 0.6 ? 'BEARISH' : 'NEUTRAL') : 'NEUTRAL',
    confidence: res1 ? 0.74 : 0.35,
    valueDisplay: res1 ? `${res1.price.toFixed(2)} (${res1.touches}x)` : 'Clear',
    reason: res1 ? `Resistance cluster at ${res1.price.toFixed(2)} (${res1.touches} touches)` : 'No overhead swing resistance cluster',
  });

  pushMethod('H11', 'Clustered Swing Support Level', 'H', `${timeframe} Swings`, {
    result: sup1 ? (close < sup1.price ? 'BEARISH' : Math.abs(close - sup1.price) <= atrVal * 0.6 ? 'BULLISH' : 'NEUTRAL') : 'NEUTRAL',
    confidence: sup1 ? 0.74 : 0.35,
    valueDisplay: sup1 ? `${sup1.price.toFixed(2)} (${sup1.touches}x)` : 'Clear',
    reason: sup1 ? `Support cluster at ${sup1.price.toFixed(2)} (${sup1.touches} touches)` : 'No support cluster below spot',
  });

  const flippedSr = smc.structureBreaks[smc.structureBreaks.length - 1];
  pushMethod('H12', 'Support / Resistance Role Reversal', 'H', `${timeframe} Breaks`, {
    result: flippedSr ? flippedSr.direction : 'NEUTRAL',
    confidence: flippedSr ? 0.68 : 0.35,
    valueDisplay: flippedSr ? `${flippedSr.direction} @ ${flippedSr.brokenSwingPrice.toFixed(2)}` : 'None',
    reason: flippedSr ? `Broken level ${flippedSr.brokenSwingPrice.toFixed(2)} acting as flipped S/R` : 'No recent S/R flip',
  });

  pushMethod('H13', 'Intraday High Resistance Anchor', 'H', 'Live Quote High', {
    status: tick ? 'ACTIVE' : 'UNAVAILABLE',
    result: tick && Math.abs(tick.high - close) <= atrVal * 0.8 ? 'BEARISH' : 'NEUTRAL',
    confidence: tick ? 0.62 : 0,
    valueDisplay: tick ? tick.high.toFixed(2) : 'UNAVAILABLE',
    reason: tick ? `Intraday high ${tick.high.toFixed(2)} ($${(tick.high - close).toFixed(2)} overhead)` : 'No active quote',
  });

  pushMethod('H14', 'Intraday Low Support Anchor', 'H', 'Live Quote Low', {
    status: tick ? 'ACTIVE' : 'UNAVAILABLE',
    result: tick && Math.abs(close - tick.low) <= atrVal * 0.8 ? 'BULLISH' : 'NEUTRAL',
    confidence: tick ? 0.62 : 0,
    valueDisplay: tick ? tick.low.toFixed(2) : 'UNAVAILABLE',
    reason: tick ? `Intraday low ${tick.low.toFixed(2)} ($${(close - tick.low).toFixed(2)} below)` : 'No active quote',
  });

  pushMethod('H15', 'Previous Day High/Low Range Position', 'H', 'D1 OHLC', {
    status: pdh && pdl ? 'ACTIVE' : 'UNAVAILABLE',
    result: pdh && pdl ? (close > pdh.price ? 'BULLISH' : close < pdl.price ? 'BEARISH' : 'NEUTRAL') : 'UNAVAILABLE',
    confidence: pdh && pdl ? 0.7 : 0,
    valueDisplay: pdh && pdl ? `${pdl.price.toFixed(2)} / ${pdh.price.toFixed(2)}` : 'UNAVAILABLE',
    reason: pdh && pdl ? `Spot vs PDH ${pdh.price.toFixed(2)} & PDL ${pdl.price.toFixed(2)}` : 'Requires D1 bars',
  });

  pushMethod('H16', 'Previous Week High/Low Range Position', 'H', 'D1 (8+ bars)', {
    status: pwh && pwl ? 'ACTIVE' : 'UNAVAILABLE',
    result: pwh && pwl ? (close > pwh.price ? 'BULLISH' : close < pwl.price ? 'BEARISH' : 'NEUTRAL') : 'UNAVAILABLE',
    confidence: pwh && pwl ? 0.72 : 0,
    valueDisplay: pwh && pwl ? `${pwl.price.toFixed(2)} / ${pwh.price.toFixed(2)}` : 'UNAVAILABLE',
    reason: pwh && pwl ? `Spot vs PWH ${pwh.price.toFixed(2)} & PWL ${pwl.price.toFixed(2)}` : 'Requires 8+ D1 bars',
  });

  const twapSnap = indMap.get('twap');
  pushMethod('H17', 'Intraday TWAP Dynamic S/R', 'H', `${timeframe} OHLC`, {
    status: twapSnap?.status === 'ACTIVE' ? 'ACTIVE' : 'INSUFFICIENT_BARS',
    result: twapSnap?.bias === 'UNAVAILABLE' ? 'NEUTRAL' : (twapSnap?.bias ?? 'NEUTRAL'),
    confidence: 0.66,
    valueDisplay: twapSnap?.valueDisplay ?? '—',
    reason: twapSnap?.reason ?? 'Intraday TWAP anchor',
  });

  unavailable('H18', 'Volume-Weighted POC Support/Resistance', 'H', 'Centralized volume > 0', 'Exchange volume > 0', 'Disabled: Volume Profile POC unavailable on zero-volume OTC feed.');

  const openRangeBars = bars.slice(0, Math.min(15, bars.length));
  const orHigh = openRangeBars.length > 0 ? Math.max(...openRangeBars.map((b) => b.high)) : close;
  const orLow = openRangeBars.length > 0 ? Math.min(...openRangeBars.map((b) => b.low)) : close;
  pushMethod('H19', 'Window Opening Range Breakout', 'H', `${timeframe} OHLC`, {
    result: close > orHigh ? 'BULLISH' : close < orLow ? 'BEARISH' : 'NEUTRAL',
    confidence: 0.64,
    valueDisplay: `${orLow.toFixed(2)}–${orHigh.toFixed(2)}`,
    reason: `Spot vs first-15-bar opening range ${orLow.toFixed(2)}–${orHigh.toFixed(2)}`,
  });

  const nearestDistAtr = Math.min(
    res1 ? Math.abs(res1.price - close) / Math.max(0.01, atrVal) : 99,
    sup1 ? Math.abs(close - sup1.price) / Math.max(0.01, atrVal) : 99
  );
  pushMethod('H20', 'Distance to Nearest Key Level (ATR)', 'H', `${timeframe} S/R + ATR`, {
    result: 'NEUTRAL',
    confidence: 0.68,
    valueDisplay: nearestDistAtr < 90 ? `${nearestDistAtr.toFixed(2)} ATR` : 'Open Air',
    reason: nearestDistAtr < 90 ? `Nearest clustered S/R is ${nearestDistAtr.toFixed(2)} ATR away` : 'No nearby clustered S/R',
  });

  // =========================================================================
  // CATEGORY I: News & Macroeconomic Intelligence (I01 - I20)
  // =========================================================================
  const calEvents = macro?.calendarEvents ?? [];
  const calOk = Boolean(macro?.calendarAvailable);
  const nowMs = Date.now();
  const usdHighEvents = calEvents.filter(
    (e) => e.currency === 'USD' && e.importance === 'high' && e.timeMode === 'exact'
  );
  const upcomingUsdHigh = usdHighEvents
    .filter((e) => Date.parse(e.time) >= nowMs)
    .sort((a, b) => Date.parse(a.time) - Date.parse(b.time));
  const nextHigh = upcomingUsdHigh[0];
  const minsToNext = nextHigh ? Math.round((Date.parse(nextHigh.time) - nowMs) / 60_000) : null;

  const inBlackout = usdHighEvents.some((e) => {
    const dt = Math.abs(Date.parse(e.time) - nowMs);
    return dt <= 15 * 60_000;
  });

  const releasedSurprises = calEvents.filter(
    (e) => e.currency === 'USD' && e.actual !== null && e.forecast !== null
  );
  const latestSurprise = releasedSurprises[releasedSurprises.length - 1];

  const evalCalendarKeyword = (
    id: string,
    name: string,
    regex: RegExp
  ) => {
    if (!calOk) {
      unavailable(id, name, 'I', 'BiQuote Economic Calendar', 'BiQuote /api/calendar', macro?.calendarError ?? 'Calendar feed unavailable');
      return;
    }
    const matched = calEvents.filter((e) => e.currency === 'USD' && regex.test(e.name));
    const nextMatch = matched.find((e) => Date.parse(e.time) >= nowMs) ?? matched[matched.length - 1];
    pushMethod(id, name, 'I', 'BiQuote Economic Calendar', {
      result: 'NEUTRAL',
      confidence: nextMatch ? 0.72 : 0.45,
      valueDisplay: nextMatch ? `${nextMatch.name.slice(0, 22)}` : 'None Scheduled',
      timestamp: nextMatch?.time ?? dataTimestamp,
      reason: nextMatch
        ? `${nextMatch.name} (${nextMatch.importance}) at ${nextMatch.time}${nextMatch.actual !== null ? ` · Actual: ${nextMatch.actual}` : nextMatch.forecast !== null ? ` · Fcst: ${nextMatch.forecast}` : ''}`
        : 'No matching USD release in active calendar window',
    });
  };

  if (!calOk) {
    for (let i = 1; i <= 15; i++) {
      unavailable(`I${String(i).padStart(2, '0')}`, `Macro Calendar Module ${i}`, 'I', 'BiQuote Economic Calendar', 'BiQuote /api/calendar', macro?.calendarError ?? 'Calendar unreachable');
    }
  } else {
    pushMethod('I01', 'Next High-Impact USD Event Countdown', 'I', 'BiQuote Economic Calendar', {
      result: 'NEUTRAL',
      confidence: nextHigh ? 0.85 : 0.5,
      valueDisplay: minsToNext !== null ? `${minsToNext} min` : 'Clear (24h+)',
      timestamp: nextHigh?.time ?? dataTimestamp,
      reason: nextHigh ? `${nextHigh.name} in ${minsToNext}m (${nextHigh.time})` : 'No imminent high-impact USD release',
    });

    pushMethod('I02', 'High-Impact News Blackout (±15 min)', 'I', 'BiQuote Economic Calendar', {
      result: 'NEUTRAL',
      confidence: 0.9,
      valueDisplay: inBlackout ? 'BLACKOUT ACTIVE' : 'CLEAR',
      reason: inBlackout ? 'Within ±15m of high-impact USD release — avoid thin-liquidity spikes' : 'Outside ±15m high-impact blackout window',
    });

    const surpriseDelta =
      latestSurprise && latestSurprise.actual !== null && latestSurprise.forecast !== null
        ? latestSurprise.actual - latestSurprise.forecast
        : null;
    pushMethod('I03', 'Latest USD Macro Surprise Reading', 'I', 'BiQuote Calendar Actual vs Forecast', {
      result: 'NEUTRAL',
      confidence: latestSurprise ? 0.72 : 0.4,
      valueDisplay:
        latestSurprise && surpriseDelta !== null
          ? `${surpriseDelta >= 0 ? '+' : ''}${surpriseDelta.toFixed(2)}`
          : 'No Recent Actual',
      timestamp: latestSurprise?.time ?? dataTimestamp,
      reason: latestSurprise
        ? `${latestSurprise.name}: Actual ${latestSurprise.actual} vs Fcst ${latestSurprise.forecast}`
        : 'No recent USD release with both actual and forecast',
    });

    evalCalendarKeyword('I04', 'Nonfarm Payrolls / ADP Jobs Watch', /nonfarm|payroll|adp/i);
    evalCalendarKeyword('I05', 'US CPI / Core CPI Inflation Watch', /\bcpi\b|consumer price/i);
    evalCalendarKeyword('I06', 'US PCE / Core PCE Inflation Watch', /\bpce\b|personal consumption/i);
    evalCalendarKeyword('I07', 'FOMC Interest Rate Decision Watch', /fomc|fed interest|federal funds/i);
    evalCalendarKeyword('I08', 'Unemployment & Jobless Claims Watch', /unemployment|jobless claims/i);
    evalCalendarKeyword('I09', 'US Retail Sales & GDP Growth Watch', /retail sales|\bgdp\b/i);
    evalCalendarKeyword('I10', 'ISM Manufacturing & Services PMI Watch', /\bism\b|\bpmi\b/i);
    evalCalendarKeyword('I11', 'Federal Reserve Speeches & Minutes', /fed |fomc minutes|powell|speech/i);
    evalCalendarKeyword('I12', 'Average Hourly Earnings Wage Watch', /hourly earnings|wage/i);

    pushMethod('I13', '24-Hour High-Impact USD Event Density', 'I', 'BiQuote Economic Calendar', {
      result: 'NEUTRAL',
      confidence: 0.75,
      valueDisplay: `${usdHighEvents.filter((e) => Math.abs(Date.parse(e.time) - nowMs) <= 86_400_000).length} events`,
      reason: 'High-impact USD scheduled releases within ±24h window',
    });

    pushMethod('I14', 'Pre-News Spread Expansion Guard', 'I', 'Calendar + Live Spread', {
      result: 'NEUTRAL',
      confidence: 0.78,
      valueDisplay: inBlackout && spreadToAtr > 0.25 ? 'WIDENED' : 'Normal',
      reason: `Spread $${spread.toFixed(2)} during ${inBlackout ? 'active news window' : 'calm calendar window'}`,
    });

    pushMethod('I15', 'Scheduled vs Breaking Source Separation', 'I', 'BiQuote Calendar Metadata', {
      result: 'NEUTRAL',
      confidence: 0.9,
      valueDisplay: `${calEvents.length} Scheduled`,
      reason: 'Strictly separates verified BiQuote scheduled calendar releases from unverified headlines',
    });
  }

  unavailable('I16', 'Breaking Geopolitical Wire Feed', 'I', 'Licensed Wire Feed (Reuters/Bloomberg)', 'Licensed real-time breaking news wire', 'Disabled: No licensed geopolitical breaking-news wire connected in Phase 3.');
  unavailable('I17', 'Central Bank Gold Reserve Purchases', 'I', 'WGC / IMF Reserve Reports', 'Monthly central-bank reserve feed', 'Disabled: Monthly sovereign reserve updates not connected.');
  unavailable('I18', 'US Treasury Auction Tail Monitor', 'I', 'TreasuryDirect Auction Feed', 'Live US Treasury auction results', 'Disabled: Treasury auction bid-to-cover & tail feed not connected.');
  unavailable('I19', 'CME FedWatch Implied Rate Probabilities', 'I', 'CME Fed Funds Futures', '30-Day Fed Funds futures curve', 'Disabled: CME Fed Funds futures pricing unavailable.');
  unavailable('I20', 'Macro News NLP Sentiment Engine', 'I', 'Phase 6 Gemini + News Pipeline', 'Phase 6 News & AI Analyst pipeline', 'Scheduled for Phase 6 live news + AI integration.');

  // =========================================================================
  // CATEGORY J: Scalping, Execution & Decision Intelligence (J01 - J20)
  // =========================================================================
  const spreadOk = tick ? spread <= Math.max(0.35, atrVal * 0.35) : false;
  pushMethod('J01', 'M1 Spread-to-ATR Cost Efficiency', 'J', 'Live Spread + ATR', {
    status: tick ? 'ACTIVE' : 'UNAVAILABLE',
    result: 'NEUTRAL',
    confidence: spreadOk ? 0.82 : 0.4,
    valueDisplay: tick ? `${(spreadToAtr * 100).toFixed(1)}% ATR` : 'UNAVAILABLE',
    reason: spreadOk ? 'Spread cost well within scalping efficiency threshold' : 'Spread wide relative to M1 ATR',
  });

  const barClosed = last ? !last.isOpen : false;
  pushMethod('J02', 'Candle-Close Confirmation State', 'J', `${timeframe} Bar Flag`, {
    result: 'NEUTRAL',
    confidence: 0.75,
    valueDisplay: barClosed ? 'Closed' : 'Open (Forming)',
    reason: last?.isOpen ? 'Active candle still forming; structural entries await candle close' : 'Latest candle closed',
  });

  pushMethod('J03', 'Bid/Ask Execution Cost Buffer', 'J', 'Live Bid/Ask Quote', {
    status: tick ? 'ACTIVE' : 'UNAVAILABLE',
    result: 'NEUTRAL',
    confidence: tick ? 0.8 : 0,
    valueDisplay: tick ? `$${tick.spread.toFixed(2)}` : 'UNAVAILABLE',
    reason: tick ? `Round-trip immediate spread cost: $${tick.spread.toFixed(2)}/oz` : 'No live bid/ask quote',
  });

  pushMethod('J04', 'Entry Candle Wick-to-Body Quality', 'J', `${timeframe} OHLC`, {
    result: last && Math.abs(last.close - last.open) > atrVal * 0.35 ? (last.close >= last.open ? 'BULLISH' : 'BEARISH') : 'NEUTRAL',
    confidence: 0.65,
    valueDisplay: last ? `$${Math.abs(last.close - last.open).toFixed(2)}` : '—',
    reason: 'Checks whether active/last bar has sufficient body conviction vs noise',
  });

  pushMethod('J05', 'Higher-Structure Alignment (Ext vs Int)', 'J', `${timeframe} SMC`, {
    result: smc.externalTrend === smc.internalTrend ? smc.externalTrend : 'NEUTRAL',
    confidence: smc.externalTrend === smc.internalTrend && smc.externalTrend !== 'NEUTRAL' ? 0.85 : 0.45,
    valueDisplay: `${smc.externalTrend} / ${smc.internalTrend}`,
    reason:
      smc.externalTrend === smc.internalTrend
        ? `External & internal structures aligned ${smc.externalTrend}`
        : `External (${smc.externalTrend}) vs internal (${smc.internalTrend}) diverge`,
  });

  const inValueZone = Boolean(nearBullOb || nearBearOb || bullFvg || bearFvg || inOte);
  pushMethod('J06', 'Value-Zone Pullback Confluence (OB/FVG/OTE)', 'J', `${timeframe} SMC`, {
    result: nearBullOb ? 'BULLISH' : nearBearOb ? 'BEARISH' : smc.internalTrend,
    confidence: inValueZone ? 0.78 : 0.4,
    valueDisplay: inValueZone ? 'In Value Zone' : 'Mid-Air',
    reason: inValueZone ? 'Price near OB/FVG/OTE value pocket' : 'Price away from primary SMC value zones',
  });

  pushMethod('J07', 'Breakout-Retest Verification', 'J', `${timeframe} Structure + FVG`, {
    result: lastSb && (bullFvg || bearFvg) ? lastSb.direction : 'NEUTRAL',
    confidence: lastSb ? 0.68 : 0.35,
    valueDisplay: lastSb ? `${lastSb.kind} ${lastSb.direction}` : 'None',
    reason: lastSb ? `Recent ${lastSb.kind} (${lastSb.direction}) available for retest` : 'No recent breakout structure',
  });

  const slDist = Math.max(0.5, atrVal * 1.5);
  pushMethod('J08', 'ATR-Normalized Stop-Loss Distance', 'J', `${timeframe} ATR`, {
    result: 'NEUTRAL',
    confidence: 0.78,
    valueDisplay: `$${slDist.toFixed(2)} (1.5x ATR)`,
    reason: `Baseline structural SL cushion at 1.5x ATR = $${slDist.toFixed(2)}`,
  });

  const rewardDist =
    smc.internalTrend === 'BULLISH' && bsl
      ? bsl.price - close
      : smc.internalTrend === 'BEARISH' && ssl
        ? close - ssl.price
        : 0;
  const rrEst = slDist > 0 && rewardDist > 0 ? rewardDist / slDist : 0;
  pushMethod('J09', 'Clearance R:R to Nearest Liquidity', 'J', 'Liquidity + ATR SL', {
    result: rrEst >= 1.5 ? smc.internalTrend : 'NEUTRAL',
    confidence: rrEst >= 1.5 ? 0.76 : 0.45,
    valueDisplay: rrEst > 0 ? `1 : ${rrEst.toFixed(2)}` : 'Limited',
    reason: rrEst > 0 ? `Estimated R:R to nearest opposite liquidity pool = 1:${rrEst.toFixed(2)}` : 'No clear target clearance',
  });

  const freshLive = health?.status === 'LIVE';
  pushMethod('J10', 'Freshness Policy Gate (<= 2s Target)', 'J', 'BiQuote Health Monitor', {
    status: health ? 'ACTIVE' : 'UNAVAILABLE',
    result: 'NEUTRAL',
    confidence: freshLive ? 0.95 : 0.25,
    valueDisplay: health ? `${health.status} (${health.quoteAgeMs ?? '—'}ms)` : 'UNAVAILABLE',
    reason: freshLive ? 'Quote freshness passes <= 2s target' : `Gate caution: status is ${health?.status ?? 'UNKNOWN'}`,
  });

  pushMethod('J11', 'SignalR Transport Integrity', 'J', 'Stream Telemetry', {
    status: health ? 'ACTIVE' : 'UNAVAILABLE',
    result: 'NEUTRAL',
    confidence: health?.transport === 'signalr' ? 0.92 : 0.5,
    valueDisplay: health?.transport ?? 'OFFLINE',
    reason: health ? `Active transport: ${health.transport}, reconnects: ${health.reconnectCount}` : 'No health state',
  });

  pushMethod('J12', 'Data Continuity & Duplicate Filtering', 'J', 'Validation Engine', {
    status: health ? 'ACTIVE' : 'UNAVAILABLE',
    result: 'NEUTRAL',
    confidence: 0.88,
    valueDisplay: health ? `${health.ticksReceived} valid` : '—',
    reason: health ? `Rejected ${health.duplicatesRejected} duplicates, ${health.outOfOrderRejected} out-of-order` : 'No validation stats',
  });

  const goodSession = inLondon || inNy;
  pushMethod('J13', 'Scalping Session Liquidity Window', 'J', 'UTC Session Clock', {
    result: 'NEUTRAL',
    confidence: goodSession ? 0.82 : 0.45,
    valueDisplay: inOverlap ? 'London/NY Overlap' : goodSession ? 'London or NY' : 'Asian / Quiet',
    reason: goodSession ? 'Optimal London/NY spot gold liquidity' : 'Lower liquidity off-peak hours',
  });

  const notOverextended = distEma20Atr !== null ? Math.abs(distEma20Atr) <= 1.6 : true;
  pushMethod('J14', 'Anti-Chase Mean Distance Filter', 'J', 'EMA20 + ATR', {
    result: 'NEUTRAL',
    confidence: notOverextended ? 0.78 : 0.35,
    valueDisplay: distEma20Atr !== null ? `${Math.abs(distEma20Atr).toFixed(2)} ATR` : '—',
    reason: notOverextended ? 'Price within 1.6 ATR of EMA20 (not over-extended)' : 'Price stretched > 1.6 ATR from EMA20',
  });

  pushMethod('J15', 'Signal Cooldown & Deduplication Gate', 'J', 'Phase 5 Engine Hook', {
    result: 'NEUTRAL',
    confidence: 0.7,
    valueDisplay: 'Armed (Phase 5)',
    reason: 'Freshness & bar-id gate ready to enforce zero duplicate signals in Phase 5',
  });

  const activeDirectionMethods = methods.filter((m) => m.status === 'ACTIVE' && (m.result === 'BULLISH' || m.result === 'BEARISH'));
  const bullSoFar = activeDirectionMethods.filter((m) => m.result === 'BULLISH').length;
  const bearSoFar = activeDirectionMethods.filter((m) => m.result === 'BEARISH').length;
  pushMethod('J16', 'Multi-Category Confluence Balance', 'J', 'Categories A–I', {
    result: bullSoFar > bearSoFar + 8 ? 'BULLISH' : bearSoFar > bullSoFar + 8 ? 'BEARISH' : 'NEUTRAL',
    confidence: 0.72,
    valueDisplay: `${bullSoFar}B vs ${bearSoFar}S`,
    reason: `Cross-category directional balance across active modules: ${bullSoFar} Bullish vs ${bearSoFar} Bearish`,
  });

  const chopSnap = indMap.get('choppiness')?.numericValue ?? 50;
  pushMethod('J17', 'Regime Suitability (Trend vs Chop)', 'J', 'Choppiness + ADX', {
    result: 'NEUTRAL',
    confidence: chopSnap < 55 ? 0.78 : 0.4,
    valueDisplay: chopSnap < 55 ? 'Favorable' : 'Choppy',
    reason: `Choppiness ${chopSnap.toFixed(1)} (${chopSnap > 61.8 ? 'high whipsaw risk' : 'clean structure'})`,
  });

  const exhausted = curRange > atrVal * 2.4;
  pushMethod('J18', 'Volatility Exhaustion Guard (< 2.4x ATR)', 'J', `${timeframe} OHLC + ATR`, {
    result: 'NEUTRAL',
    confidence: exhausted ? 0.35 : 0.8,
    valueDisplay: exhausted ? 'EXHAUSTED' : 'Normal',
    reason: exhausted ? 'Latest candle range > 2.4x ATR; avoid chasing spike' : 'Bar range within sustainable bounds',
  });

  pushMethod('J19', 'News Blackout Execution Safety', 'J', 'BiQuote Calendar', {
    status: calOk ? 'ACTIVE' : 'UNAVAILABLE',
    result: 'NEUTRAL',
    confidence: inBlackout ? 0.2 : 0.85,
    valueDisplay: inBlackout ? 'BLOCKED' : 'SAFE',
    reason: inBlackout ? 'High-impact USD release within ±15 minutes' : 'No imminent high-impact USD news blackout',
  });

  pushMethod('J20', 'Paper-Only Safety & Evidence Gate', 'J', 'Platform Policy', {
    result: 'NEUTRAL',
    confidence: 1.0,
    valueDisplay: 'Read-Only / Paper',
    reason: 'Live real-money auto-execution disabled per safety specification; evidence-only diagnostics active',
  });

  // =========================================================================
  // ROLLUPS & CORRELATION-ADJUSTED SCORING
  // =========================================================================
  const categoriesOrder: AnalysisCategoryCode[] = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J'];
  const categories: AnalysisCategoryRollup[] = categoriesOrder.map((cat) => {
    const items = methods.filter((m) => m.category === cat);
    const active = items.filter((m) => m.status === 'ACTIVE');
    const bullish = active.filter((m) => m.result === 'BULLISH').length;
    const bearish = active.filter((m) => m.result === 'BEARISH').length;
    const neutral = active.filter((m) => m.result === 'NEUTRAL').length;
    const avgConfidence =
      active.length > 0
        ? Number((active.reduce((s, m) => s + m.confidence, 0) / active.length).toFixed(2))
        : 0;
    const netBias: AnalysisBias =
      active.length === 0
        ? 'UNAVAILABLE'
        : bullish > bearish + 1
          ? 'BULLISH'
          : bearish > bullish + 1
            ? 'BEARISH'
            : 'NEUTRAL';

    return {
      category: cat,
      name: ANALYSIS_CATEGORY_NAMES[cat],
      total: items.length,
      active: active.length,
      unavailable: items.filter((m) => m.status === 'UNAVAILABLE').length,
      insufficient: items.filter((m) => m.status === 'INSUFFICIENT_BARS').length,
      bullish,
      bearish,
      neutral,
      avgConfidence,
      netBias,
    };
  });

  const activeMethods = methods.filter((m) => m.status === 'ACTIVE').length;
  const unavailableMethods = methods.filter((m) => m.status === 'UNAVAILABLE').length;
  const insufficientMethods = methods.filter((m) => m.status === 'INSUFFICIENT_BARS').length;
  const bullishMethods = methods.filter((m) => m.status === 'ACTIVE' && m.result === 'BULLISH').length;
  const bearishMethods = methods.filter((m) => m.status === 'ACTIVE' && m.result === 'BEARISH').length;
  const neutralMethods = methods.filter((m) => m.status === 'ACTIVE' && m.result === 'NEUTRAL').length;

  // Correlation-adjusted score: average across directional category rollups (prevents any single 20-method category from dominating)
  const directionalCats = categories.filter(
    (c) => c.netBias === 'BULLISH' || c.netBias === 'BEARISH'
  );
  const bullCats = directionalCats.filter((c) => c.netBias === 'BULLISH').length;
  const bearCats = directionalCats.filter((c) => c.netBias === 'BEARISH').length;
  const correlationAdjustedScore =
    directionalCats.length > 0
      ? Number((((bullCats - bearCats) / directionalCats.length) * 100).toFixed(1))
      : 0;
  const correlationAdjustedBias: AnalysisBias =
    directionalCats.length === 0
      ? 'NEUTRAL'
      : correlationAdjustedScore > 15
        ? 'BULLISH'
        : correlationAdjustedScore < -15
          ? 'BEARISH'
          : 'NEUTRAL';

  return {
    timeframe,
    evaluatedAt,
    dataTimestamp,
    totalMethods: methods.length,
    activeMethods,
    unavailableMethods,
    insufficientMethods,
    bullishMethods,
    bearishMethods,
    neutralMethods,
    correlationAdjustedScore,
    correlationAdjustedBias,
    categories,
    methods,
  };
}
