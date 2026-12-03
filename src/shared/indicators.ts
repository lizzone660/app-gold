import {
  DEFAULT_INDICATOR_PARAMS,
  type AgreementAnalysis,
  type CategorySummary,
  type ColoredValuePoint,
  type FamilyConsensus,
  type FullIndicatorEvaluation,
  type IndicatorBarInput,
  type IndicatorBias,
  type IndicatorCategory,
  type IndicatorConflict,
  type IndicatorParams,
  type IndicatorSeriesBundle,
  type IndicatorSnapshot,
  type TimeValuePoint,
} from './indicatorTypes.ts';

function toNullArray(length: number): Array<number | null> {
  return new Array<number | null>(length).fill(null);
}

export function calcSma(values: number[], period: number): Array<number | null> {
  const out = toNullArray(values.length);
  if (period <= 0 || values.length < period) return out;
  let sum = 0;
  for (let i = 0; i < values.length; i++) {
    sum += values[i];
    if (i >= period) {
      sum -= values[i - period];
    }
    if (i >= period - 1) {
      out[i] = sum / period;
    }
  }
  return out;
}

export function calcEma(values: number[], period: number): Array<number | null> {
  const out = toNullArray(values.length);
  if (period <= 0 || values.length < period) return out;
  let sum = 0;
  for (let i = 0; i < period; i++) {
    sum += values[i];
  }
  let prev = sum / period;
  out[period - 1] = prev;
  const k = 2 / (period + 1);
  for (let i = period; i < values.length; i++) {
    prev = values[i] * k + prev * (1 - k);
    out[i] = prev;
  }
  return out;
}

export function calcWma(values: number[], period: number): Array<number | null> {
  const out = toNullArray(values.length);
  if (period <= 0 || values.length < period) return out;
  const denom = (period * (period + 1)) / 2;
  for (let i = period - 1; i < values.length; i++) {
    let weightedSum = 0;
    for (let j = 0; j < period; j++) {
      weightedSum += values[i - period + 1 + j] * (j + 1);
    }
    out[i] = weightedSum / denom;
  }
  return out;
}

export function calcHma(values: number[], period: number): Array<number | null> {
  const out = toNullArray(values.length);
  if (period < 2 || values.length < period) return out;
  const halfPeriod = Math.max(1, Math.floor(period / 2));
  const sqrtPeriod = Math.max(1, Math.round(Math.sqrt(period)));
  const wmaHalf = calcWma(values, halfPeriod);
  const wmaFull = calcWma(values, period);
  const diff: number[] = [];
  const diffIndexMap: number[] = [];

  for (let i = 0; i < values.length; i++) {
    const h = wmaHalf[i];
    const f = wmaFull[i];
    if (h !== null && f !== null) {
      diff.push(2 * h - f);
      diffIndexMap.push(i);
    }
  }

  const hmaRaw = calcWma(diff, sqrtPeriod);
  for (let i = 0; i < hmaRaw.length; i++) {
    if (hmaRaw[i] !== null) {
      out[diffIndexMap[i]] = hmaRaw[i];
    }
  }
  return out;
}

export function calcTwapIntraday(bars: IndicatorBarInput[]): Array<number | null> {
  const out = toNullArray(bars.length);
  let currentDay = '';
  let sum = 0;
  let count = 0;
  for (let i = 0; i < bars.length; i++) {
    const dayKey = bars[i].openTime.slice(0, 10);
    if (dayKey !== currentDay) {
      currentDay = dayKey;
      sum = 0;
      count = 0;
    }
    const typical = (bars[i].high + bars[i].low + bars[i].close) / 3;
    sum += typical;
    count += 1;
    out[i] = sum / count;
  }
  return out;
}

export function calcTrueRange(bars: IndicatorBarInput[]): number[] {
  const tr = new Array<number>(bars.length).fill(0);
  for (let i = 0; i < bars.length; i++) {
    if (i === 0) {
      tr[i] = bars[i].high - bars[i].low;
    } else {
      const prevClose = bars[i - 1].close;
      tr[i] = Math.max(
        bars[i].high - bars[i].low,
        Math.abs(bars[i].high - prevClose),
        Math.abs(bars[i].low - prevClose)
      );
    }
  }
  return tr;
}

export function calcAtr(bars: IndicatorBarInput[], period: number): Array<number | null> {
  const out = toNullArray(bars.length);
  if (period <= 0 || bars.length < period) return out;
  const tr = calcTrueRange(bars);
  let sum = 0;
  for (let i = 0; i < period; i++) {
    sum += tr[i];
  }
  let prev = sum / period;
  out[period - 1] = prev;
  for (let i = period; i < bars.length; i++) {
    prev = (prev * (period - 1) + tr[i]) / period;
    out[i] = prev;
  }
  return out;
}

export function calcSupertrend(
  bars: IndicatorBarInput[],
  period: number,
  multiplier: number
): Array<{ value: number; trend: 'UP' | 'DOWN' } | null> {
  const out = new Array<{ value: number; trend: 'UP' | 'DOWN' } | null>(bars.length).fill(null);
  const atr = calcAtr(bars, period);
  let prevFinalUpper = 0;
  let prevFinalLower = 0;
  let prevTrend: 'UP' | 'DOWN' = 'UP';
  let initialized = false;

  for (let i = 0; i < bars.length; i++) {
    const a = atr[i];
    if (a === null) continue;
    const hl2 = (bars[i].high + bars[i].low) / 2;
    const basicUpper = hl2 + multiplier * a;
    const basicLower = hl2 - multiplier * a;

    if (!initialized) {
      prevFinalUpper = basicUpper;
      prevFinalLower = basicLower;
      prevTrend = bars[i].close >= hl2 ? 'UP' : 'DOWN';
      initialized = true;
      out[i] = {
        value: prevTrend === 'UP' ? prevFinalLower : prevFinalUpper,
        trend: prevTrend,
      };
      continue;
    }

    const prevClose = bars[i - 1].close;
    const finalUpper =
      basicUpper < prevFinalUpper || prevClose > prevFinalUpper ? basicUpper : prevFinalUpper;
    const finalLower =
      basicLower > prevFinalLower || prevClose < prevFinalLower ? basicLower : prevFinalLower;

    let trend: 'UP' | 'DOWN' = prevTrend;
    if (prevTrend === 'UP' && bars[i].close < finalLower) {
      trend = 'DOWN';
    } else if (prevTrend === 'DOWN' && bars[i].close > finalUpper) {
      trend = 'UP';
    }

    prevFinalUpper = finalUpper;
    prevFinalLower = finalLower;
    prevTrend = trend;

    out[i] = {
      value: trend === 'UP' ? finalLower : finalUpper,
      trend,
    };
  }

  return out;
}

export function calcIchimoku(
  bars: IndicatorBarInput[],
  tenkanPeriod: number,
  kijunPeriod: number,
  senkouBPeriod: number
): {
  tenkan: Array<number | null>;
  kijun: Array<number | null>;
  spanA: Array<number | null>;
  spanB: Array<number | null>;
  chikou: Array<number | null>;
} {
  const n = bars.length;
  const tenkan = toNullArray(n);
  const kijun = toNullArray(n);
  const spanA = toNullArray(n);
  const spanB = toNullArray(n);
  const chikou = toNullArray(n);

  const midRange = (endIdx: number, len: number): number | null => {
    if (endIdx < len - 1) return null;
    let hi = -Infinity;
    let lo = Infinity;
    for (let j = endIdx - len + 1; j <= endIdx; j++) {
      if (bars[j].high > hi) hi = bars[j].high;
      if (bars[j].low < lo) lo = bars[j].low;
    }
    return (hi + lo) / 2;
  };

  for (let i = 0; i < n; i++) {
    tenkan[i] = midRange(i, tenkanPeriod);
    kijun[i] = midRange(i, kijunPeriod);
    // Current cloud values computed from kijunPeriod bars ago so spanA/spanB align with current price bar
    if (i >= kijunPeriod) {
      const tPast = tenkan[i - kijunPeriod];
      const kPast = kijun[i - kijunPeriod];
      if (tPast !== null && kPast !== null) {
        spanA[i] = (tPast + kPast) / 2;
      }
      spanB[i] = midRange(i - kijunPeriod, senkouBPeriod);
    }
    if (i + kijunPeriod < n) {
      chikou[i] = bars[i + kijunPeriod].close;
    }
  }

  return { tenkan, kijun, spanA, spanB, chikou };
}

export function calcParabolicSar(
  bars: IndicatorBarInput[],
  step: number,
  maxStep: number
): Array<{ value: number; trend: 'UP' | 'DOWN' } | null> {
  const out = new Array<{ value: number; trend: 'UP' | 'DOWN' } | null>(bars.length).fill(null);
  if (bars.length < 3) return out;

  let isUp = bars[1].close >= bars[0].close;
  let af = step;
  let ep = isUp ? Math.max(bars[0].high, bars[1].high) : Math.min(bars[0].low, bars[1].low);
  let sar = isUp ? Math.min(bars[0].low, bars[1].low) : Math.max(bars[0].high, bars[1].high);

  out[1] = { value: sar, trend: isUp ? 'UP' : 'DOWN' };

  for (let i = 2; i < bars.length; i++) {
    const prevSar = sar;
    sar = prevSar + af * (ep - prevSar);

    if (isUp) {
      sar = Math.min(sar, bars[i - 1].low, bars[i - 2].low);
      if (bars[i].low < sar) {
        isUp = false;
        sar = ep;
        ep = bars[i].low;
        af = step;
      } else {
        if (bars[i].high > ep) {
          ep = bars[i].high;
          af = Math.min(maxStep, af + step);
        }
      }
    } else {
      sar = Math.max(sar, bars[i - 1].high, bars[i - 2].high);
      if (bars[i].high > sar) {
        isUp = true;
        sar = ep;
        ep = bars[i].high;
        af = step;
      } else {
        if (bars[i].low < ep) {
          ep = bars[i].low;
          af = Math.min(maxStep, af + step);
        }
      }
    }

    out[i] = { value: sar, trend: isUp ? 'UP' : 'DOWN' };
  }

  return out;
}

export function calcLinearRegression(
  values: number[],
  period: number
): { value: number | null; slope: number | null } {
  if (period < 2 || values.length < period) {
    return { value: null, slope: null };
  }
  const slice = values.slice(values.length - period);
  const n = slice.length;
  let sumX = 0;
  let sumY = 0;
  let sumXY = 0;
  let sumXX = 0;
  for (let i = 0; i < n; i++) {
    sumX += i;
    sumY += slice[i];
    sumXY += i * slice[i];
    sumXX += i * i;
  }
  const denom = n * sumXX - sumX * sumX;
  if (denom === 0) return { value: slice[n - 1], slope: 0 };
  const slope = (n * sumXY - sumX * sumY) / denom;
  const intercept = (sumY - slope * sumX) / n;
  return { value: intercept + slope * (n - 1), slope };
}

export function calcRsi(values: number[], period: number): Array<number | null> {
  const out = toNullArray(values.length);
  if (period <= 0 || values.length <= period) return out;

  let gainSum = 0;
  let lossSum = 0;
  for (let i = 1; i <= period; i++) {
    const diff = values[i] - values[i - 1];
    if (diff >= 0) gainSum += diff;
    else lossSum += -diff;
  }

  let avgGain = gainSum / period;
  let avgLoss = lossSum / period;
  out[period] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);

  for (let i = period + 1; i < values.length; i++) {
    const diff = values[i] - values[i - 1];
    const gain = diff > 0 ? diff : 0;
    const loss = diff < 0 ? -diff : 0;
    avgGain = (avgGain * (period - 1) + gain) / period;
    avgLoss = (avgLoss * (period - 1) + loss) / period;
    out[i] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
  }

  return out;
}

export function calcMacd(
  values: number[],
  fastPeriod: number,
  slowPeriod: number,
  signalPeriod: number
): {
  macdLine: Array<number | null>;
  signalLine: Array<number | null>;
  histogram: Array<number | null>;
} {
  const n = values.length;
  const fast = calcEma(values, fastPeriod);
  const slow = calcEma(values, slowPeriod);
  const macdLine = toNullArray(n);
  const validMacd: number[] = [];
  const validIdx: number[] = [];

  for (let i = 0; i < n; i++) {
    if (fast[i] !== null && slow[i] !== null) {
      const m = fast[i]! - slow[i]!;
      macdLine[i] = m;
      validMacd.push(m);
      validIdx.push(i);
    }
  }

  const sigRaw = calcEma(validMacd, signalPeriod);
  const signalLine = toNullArray(n);
  const histogram = toNullArray(n);

  for (let i = 0; i < sigRaw.length; i++) {
    if (sigRaw[i] !== null) {
      const idx = validIdx[i];
      signalLine[idx] = sigRaw[i];
      histogram[idx] = macdLine[idx]! - sigRaw[i]!;
    }
  }

  return { macdLine, signalLine, histogram };
}

export function calcStochastic(
  bars: IndicatorBarInput[],
  kPeriod: number,
  smoothK: number,
  dPeriod: number
): { k: Array<number | null>; d: Array<number | null> } {
  const n = bars.length;
  const rawK: number[] = [];
  const rawIdx: number[] = [];

  for (let i = kPeriod - 1; i < n; i++) {
    let hi = -Infinity;
    let lo = Infinity;
    for (let j = i - kPeriod + 1; j <= i; j++) {
      if (bars[j].high > hi) hi = bars[j].high;
      if (bars[j].low < lo) lo = bars[j].low;
    }
    const range = hi - lo;
    rawK.push(range === 0 ? 50 : ((bars[i].close - lo) / range) * 100);
    rawIdx.push(i);
  }

  const smoothedK = calcSma(rawK, smoothK);
  const kOut = toNullArray(n);
  const validK: number[] = [];
  const validKIdx: number[] = [];

  for (let i = 0; i < smoothedK.length; i++) {
    if (smoothedK[i] !== null) {
      kOut[rawIdx[i]] = smoothedK[i];
      validK.push(smoothedK[i]!);
      validKIdx.push(rawIdx[i]);
    }
  }

  const dRaw = calcSma(validK, dPeriod);
  const dOut = toNullArray(n);
  for (let i = 0; i < dRaw.length; i++) {
    if (dRaw[i] !== null) {
      dOut[validKIdx[i]] = dRaw[i];
    }
  }

  return { k: kOut, d: dOut };
}

export function calcStochRsi(
  values: number[],
  rsiPeriod: number,
  stochPeriod = 14,
  smoothK = 3,
  smoothD = 3
): { k: number | null; d: number | null } {
  const rsiSeries = calcRsi(values, rsiPeriod).filter((v): v is number => v !== null);
  if (rsiSeries.length < stochPeriod) return { k: null, d: null };

  const rawStochRsi: number[] = [];
  for (let i = stochPeriod - 1; i < rsiSeries.length; i++) {
    const win = rsiSeries.slice(i - stochPeriod + 1, i + 1);
    const hi = Math.max(...win);
    const lo = Math.min(...win);
    rawStochRsi.push(hi === lo ? 50 : ((rsiSeries[i] - lo) / (hi - lo)) * 100);
  }

  const kArr = calcSma(rawStochRsi, smoothK).filter((v): v is number => v !== null);
  const dArr = calcSma(kArr, smoothD).filter((v): v is number => v !== null);
  return {
    k: kArr[kArr.length - 1] ?? null,
    d: dArr[dArr.length - 1] ?? null,
  };
}

export function calcCci(bars: IndicatorBarInput[], period: number): Array<number | null> {
  const out = toNullArray(bars.length);
  if (bars.length < period) return out;
  const typical = bars.map((b) => (b.high + b.low + b.close) / 3);
  const sma = calcSma(typical, period);

  for (let i = period - 1; i < bars.length; i++) {
    const mean = sma[i];
    if (mean === null) continue;
    let devSum = 0;
    for (let j = i - period + 1; j <= i; j++) {
      devSum += Math.abs(typical[j] - mean);
    }
    const meanDev = devSum / period;
    out[i] = meanDev === 0 ? 0 : (typical[i] - mean) / (0.015 * meanDev);
  }
  return out;
}

export function calcRoc(values: number[], period: number): Array<number | null> {
  const out = toNullArray(values.length);
  for (let i = period; i < values.length; i++) {
    const prev = values[i - period];
    out[i] = prev === 0 ? 0 : ((values[i] - prev) / prev) * 100;
  }
  return out;
}

export function calcWilliamsR(bars: IndicatorBarInput[], period: number): Array<number | null> {
  const out = toNullArray(bars.length);
  for (let i = period - 1; i < bars.length; i++) {
    let hi = -Infinity;
    let lo = Infinity;
    for (let j = i - period + 1; j <= i; j++) {
      if (bars[j].high > hi) hi = bars[j].high;
      if (bars[j].low < lo) lo = bars[j].low;
    }
    const range = hi - lo;
    out[i] = range === 0 ? -50 : ((hi - bars[i].close) / range) * -100;
  }
  return out;
}

export function calcMomentum(values: number[], period: number): Array<number | null> {
  const out = toNullArray(values.length);
  for (let i = period; i < values.length; i++) {
    out[i] = values[i] - values[i - period];
  }
  return out;
}

export function calcDmiAdx(
  bars: IndicatorBarInput[],
  period: number
): {
  plusDi: Array<number | null>;
  minusDi: Array<number | null>;
  adx: Array<number | null>;
} {
  const n = bars.length;
  const plusDi = toNullArray(n);
  const minusDi = toNullArray(n);
  const adx = toNullArray(n);
  if (n < period * 2) return { plusDi, minusDi, adx };

  const tr = calcTrueRange(bars);
  const plusDm = new Array<number>(n).fill(0);
  const minusDm = new Array<number>(n).fill(0);

  for (let i = 1; i < n; i++) {
    const upMove = bars[i].high - bars[i - 1].high;
    const downMove = bars[i - 1].low - bars[i].low;
    plusDm[i] = upMove > downMove && upMove > 0 ? upMove : 0;
    minusDm[i] = downMove > upMove && downMove > 0 ? downMove : 0;
  }

  let smoothTr = 0;
  let smoothPlus = 0;
  let smoothMinus = 0;
  for (let i = 1; i <= period; i++) {
    smoothTr += tr[i];
    smoothPlus += plusDm[i];
    smoothMinus += minusDm[i];
  }

  const dxArr: Array<{ idx: number; val: number }> = [];
  const pushDi = (idx: number) => {
    const p = smoothTr === 0 ? 0 : (smoothPlus / smoothTr) * 100;
    const m = smoothTr === 0 ? 0 : (smoothMinus / smoothTr) * 100;
    plusDi[idx] = p;
    minusDi[idx] = m;
    const sum = p + m;
    dxArr.push({ idx, val: sum === 0 ? 0 : (Math.abs(p - m) / sum) * 100 });
  };

  pushDi(period);
  for (let i = period + 1; i < n; i++) {
    smoothTr = smoothTr - smoothTr / period + tr[i];
    smoothPlus = smoothPlus - smoothPlus / period + plusDm[i];
    smoothMinus = smoothMinus - smoothMinus / period + minusDm[i];
    pushDi(i);
  }

  if (dxArr.length >= period) {
    let adxVal = 0;
    for (let i = 0; i < period; i++) adxVal += dxArr[i].val;
    adxVal /= period;
    adx[dxArr[period - 1].idx] = adxVal;
    for (let i = period; i < dxArr.length; i++) {
      adxVal = (adxVal * (period - 1) + dxArr[i].val) / period;
      adx[dxArr[i].idx] = adxVal;
    }
  }

  return { plusDi, minusDi, adx };
}

export function calcTrix(values: number[], period: number): Array<number | null> {
  const out = toNullArray(values.length);
  const e1 = calcEma(values, period);
  const e1Vals: number[] = [];
  const e1Idx: number[] = [];
  for (let i = 0; i < e1.length; i++) {
    if (e1[i] !== null) {
      e1Vals.push(e1[i]!);
      e1Idx.push(i);
    }
  }
  const e2 = calcEma(e1Vals, period);
  const e2Vals: number[] = [];
  const e2Idx: number[] = [];
  for (let i = 0; i < e2.length; i++) {
    if (e2[i] !== null) {
      e2Vals.push(e2[i]!);
      e2Idx.push(e1Idx[i]);
    }
  }
  const e3 = calcEma(e2Vals, period);
  let prevE3: number | null = null;
  for (let i = 0; i < e3.length; i++) {
    const curr = e3[i];
    if (curr !== null) {
      if (prevE3 !== null && prevE3 !== 0) {
        out[e2Idx[i]] = ((curr - prevE3) / prevE3) * 100;
      }
      prevE3 = curr;
    }
  }
  return out;
}

export function calcAwesomeOscillator(bars: IndicatorBarInput[]): Array<number | null> {
  const out = toNullArray(bars.length);
  const med = bars.map((b) => (b.high + b.low) / 2);
  const sma5 = calcSma(med, 5);
  const sma34 = calcSma(med, 34);
  for (let i = 0; i < bars.length; i++) {
    if (sma5[i] !== null && sma34[i] !== null) {
      out[i] = sma5[i]! - sma34[i]!;
    }
  }
  return out;
}

export function calcStdDev(values: number[], period: number): Array<number | null> {
  const out = toNullArray(values.length);
  const sma = calcSma(values, period);
  for (let i = period - 1; i < values.length; i++) {
    const mean = sma[i];
    if (mean === null) continue;
    let sqSum = 0;
    for (let j = i - period + 1; j <= i; j++) {
      const d = values[j] - mean;
      sqSum += d * d;
    }
    out[i] = Math.sqrt(sqSum / period);
  }
  return out;
}

export function calcBollingerBands(
  values: number[],
  period: number,
  stdDevMult: number
): {
  upper: Array<number | null>;
  middle: Array<number | null>;
  lower: Array<number | null>;
  percentB: number | null;
  bandwidthPct: number | null;
} {
  const middle = calcSma(values, period);
  const sd = calcStdDev(values, period);
  const upper = toNullArray(values.length);
  const lower = toNullArray(values.length);

  for (let i = 0; i < values.length; i++) {
    if (middle[i] !== null && sd[i] !== null) {
      upper[i] = middle[i]! + stdDevMult * sd[i]!;
      lower[i] = middle[i]! - stdDevMult * sd[i]!;
    }
  }

  const lastIdx = values.length - 1;
  const u = upper[lastIdx] ?? null;
  const l = lower[lastIdx] ?? null;
  const m = middle[lastIdx] ?? null;
  const close = values[lastIdx] ?? null;

  let percentB: number | null = null;
  let bandwidthPct: number | null = null;
  if (u !== null && l !== null && m !== null && close !== null) {
    percentB = u === l ? 0.5 : (close - l) / (u - l);
    bandwidthPct = m === 0 ? 0 : ((u - l) / m) * 100;
  }

  return { upper, middle, lower, percentB, bandwidthPct };
}

export function calcKeltnerChannels(
  bars: IndicatorBarInput[],
  emaPeriod: number,
  atrPeriod: number,
  multiplier: number
): {
  upper: Array<number | null>;
  middle: Array<number | null>;
  lower: Array<number | null>;
} {
  const closes = bars.map((b) => b.close);
  const middle = calcEma(closes, emaPeriod);
  const atr = calcAtr(bars, atrPeriod);
  const upper = toNullArray(bars.length);
  const lower = toNullArray(bars.length);

  for (let i = 0; i < bars.length; i++) {
    if (middle[i] !== null && atr[i] !== null) {
      upper[i] = middle[i]! + multiplier * atr[i]!;
      lower[i] = middle[i]! - multiplier * atr[i]!;
    }
  }

  return { upper, middle, lower };
}

export function calcDonchianChannels(
  bars: IndicatorBarInput[],
  period: number
): {
  upper: Array<number | null>;
  middle: Array<number | null>;
  lower: Array<number | null>;
} {
  const upper = toNullArray(bars.length);
  const middle = toNullArray(bars.length);
  const lower = toNullArray(bars.length);

  for (let i = period - 1; i < bars.length; i++) {
    let hi = -Infinity;
    let lo = Infinity;
    for (let j = i - period + 1; j <= i; j++) {
      if (bars[j].high > hi) hi = bars[j].high;
      if (bars[j].low < lo) lo = bars[j].low;
    }
    upper[i] = hi;
    lower[i] = lo;
    middle[i] = (hi + lo) / 2;
  }

  return { upper, middle, lower };
}

export function calcHistoricalVolatilityPct(
  values: number[],
  period: number,
  annualizationFactor = 252
): number | null {
  if (values.length <= period) return null;
  const logReturns: number[] = [];
  for (let i = values.length - period; i < values.length; i++) {
    if (values[i - 1] <= 0 || values[i] <= 0) continue;
    logReturns.push(Math.log(values[i] / values[i - 1]));
  }
  if (logReturns.length < 2) return null;
  const mean = logReturns.reduce((a, b) => a + b, 0) / logReturns.length;
  const variance =
    logReturns.reduce((acc, r) => acc + (r - mean) ** 2, 0) / (logReturns.length - 1);
  return Math.sqrt(variance) * Math.sqrt(annualizationFactor) * 100;
}

export function calcRealizedVolatilityParkinsonPct(
  bars: IndicatorBarInput[],
  period: number,
  annualizationFactor = 252
): number | null {
  if (bars.length < period) return null;
  const slice = bars.slice(bars.length - period);
  const factor = 1 / (4 * Math.LN2);
  let sum = 0;
  for (const bar of slice) {
    if (bar.low <= 0 || bar.high <= 0) return null;
    const hl = Math.log(bar.high / bar.low);
    sum += factor * hl * hl;
  }
  const variance = sum / period;
  return Math.sqrt(variance) * Math.sqrt(annualizationFactor) * 100;
}

export function calcChoppinessIndex(bars: IndicatorBarInput[], period: number): Array<number | null> {
  const out = toNullArray(bars.length);
  if (bars.length < period + 1) return out;
  const tr = calcTrueRange(bars);

  for (let i = period; i < bars.length; i++) {
    let trSum = 0;
    let hi = -Infinity;
    let lo = Infinity;
    for (let j = i - period + 1; j <= i; j++) {
      trSum += tr[j];
      if (bars[j].high > hi) hi = bars[j].high;
      if (bars[j].low < lo) lo = bars[j].low;
    }
    const range = hi - lo;
    if (range <= 0 || trSum <= 0) {
      out[i] = 50;
    } else {
      out[i] = (100 * Math.log10(trSum / range)) / Math.log10(period);
    }
  }
  return out;
}

export function calcUlcerIndex(values: number[], period: number): number | null {
  if (values.length < period) return null;
  const slice = values.slice(values.length - period);
  let maxClose = -Infinity;
  let sqSum = 0;
  for (const close of slice) {
    if (close > maxClose) maxClose = close;
    const drawdownPct = maxClose === 0 ? 0 : ((close - maxClose) / maxClose) * 100;
    sqSum += drawdownPct * drawdownPct;
  }
  return Math.sqrt(sqSum / period);
}

// =====================================================================
// STRICTLY DATA-GATED VOLUME & ORDER-FLOW INDICATORS
// Never fabricate values when volume === 0 or aggressor flow is absent
// =====================================================================

export function hasRealExchangeVolume(bars: IndicatorBarInput[]): boolean {
  let nonZeroCount = 0;
  for (const b of bars) {
    if (typeof b.volume === 'number' && Number.isFinite(b.volume) && b.volume > 0) {
      nonZeroCount += 1;
    }
  }
  return nonZeroCount >= Math.min(5, bars.length);
}

export function calcVwapIfAvailable(bars: IndicatorBarInput[]): number | null {
  if (!hasRealExchangeVolume(bars)) return null;
  const latestDay = bars[bars.length - 1]?.openTime.slice(0, 10);
  let pv = 0;
  let vol = 0;
  for (const b of bars) {
    if (b.openTime.slice(0, 10) !== latestDay) continue;
    const v = b.volume ?? 0;
    const tp = (b.high + b.low + b.close) / 3;
    pv += tp * v;
    vol += v;
  }
  return vol > 0 ? pv / vol : null;
}

export function calcObvIfAvailable(bars: IndicatorBarInput[]): {
  current: number | null;
  previous: number | null;
} {
  if (!hasRealExchangeVolume(bars) || bars.length < 2) {
    return { current: null, previous: null };
  }
  let obv = 0;
  let prevObv = 0;
  for (let i = 1; i < bars.length; i++) {
    prevObv = obv;
    const v = bars[i].volume ?? 0;
    if (bars[i].close > bars[i - 1].close) obv += v;
    else if (bars[i].close < bars[i - 1].close) obv -= v;
  }
  return { current: obv, previous: prevObv };
}

export function calcMfiIfAvailable(bars: IndicatorBarInput[], period: number): number | null {
  if (!hasRealExchangeVolume(bars) || bars.length <= period) return null;
  let posFlow = 0;
  let negFlow = 0;
  for (let i = bars.length - period; i < bars.length; i++) {
    const tp = (bars[i].high + bars[i].low + bars[i].close) / 3;
    const prevTp = (bars[i - 1].high + bars[i - 1].low + bars[i - 1].close) / 3;
    const rawFlow = tp * (bars[i].volume ?? 0);
    if (tp > prevTp) posFlow += rawFlow;
    else if (tp < prevTp) negFlow += rawFlow;
  }
  if (negFlow === 0) return 100;
  const ratio = posFlow / negFlow;
  return 100 - 100 / (1 + ratio);
}

export function calcVolumeProfilePocIfAvailable(
  bars: IndicatorBarInput[],
  bins = 24
): { poc: number | null; totalVolume: number } {
  if (!hasRealExchangeVolume(bars) || bars.length === 0) {
    return { poc: null, totalVolume: 0 };
  }
  let hi = -Infinity;
  let lo = Infinity;
  for (const b of bars) {
    if (b.high > hi) hi = b.high;
    if (b.low < lo) lo = b.low;
  }
  if (hi <= lo) return { poc: bars[bars.length - 1].close, totalVolume: 0 };

  const step = (hi - lo) / bins;
  const buckets = new Array<number>(bins).fill(0);
  let totalVolume = 0;

  for (const b of bars) {
    const v = b.volume ?? 0;
    totalVolume += v;
    const tp = (b.high + b.low + b.close) / 3;
    const idx = Math.min(bins - 1, Math.max(0, Math.floor((tp - lo) / step)));
    buckets[idx] += v;
  }

  let maxIdx = 0;
  for (let i = 1; i < bins; i++) {
    if (buckets[i] > buckets[maxIdx]) maxIdx = i;
  }
  return {
    poc: lo + (maxIdx + 0.5) * step,
    totalVolume,
  };
}

export function calcVolumeDeltaIfAvailable(bars: IndicatorBarInput[]): {
  lastDelta: number | null;
  cvd: number | null;
} {
  const hasAggressor = bars.some(
    (b) => typeof b.buyVolume === 'number' && typeof b.sellVolume === 'number'
  );
  if (!hasAggressor) return { lastDelta: null, cvd: null };

  let cvd = 0;
  let lastDelta = 0;
  for (const b of bars) {
    if (typeof b.buyVolume === 'number' && typeof b.sellVolume === 'number') {
      lastDelta = b.buyVolume - b.sellVolume;
      cvd += lastDelta;
    }
  }
  return { lastDelta, cvd };
}

function toChartSeries(bars: IndicatorBarInput[], values: Array<number | null>): TimeValuePoint[] {
  const out: TimeValuePoint[] = [];
  for (let i = 0; i < bars.length; i++) {
    const val = values[i];
    if (val !== null && Number.isFinite(val)) {
      out.push({ time: bars[i].time, value: Number(val.toFixed(4)) });
    }
  }
  return out;
}

function lastNonNull(values: Array<number | null>): number | null {
  for (let i = values.length - 1; i >= 0; i--) {
    if (values[i] !== null && Number.isFinite(values[i])) {
      return values[i];
    }
  }
  return null;
}

function prevNonNull(values: Array<number | null>): number | null {
  let seen = 0;
  for (let i = values.length - 1; i >= 0; i--) {
    if (values[i] !== null && Number.isFinite(values[i])) {
      seen += 1;
      if (seen === 2) return values[i];
    }
  }
  return null;
}

function formatNum(v: number | null, decimals = 2): string {
  if (v === null || !Number.isFinite(v)) return '—';
  return v.toFixed(decimals);
}

export function computeAllIndicators(
  bars: IndicatorBarInput[],
  customParams?: Partial<IndicatorParams>
): FullIndicatorEvaluation {
  const p: IndicatorParams = { ...DEFAULT_INDICATOR_PARAMS, ...customParams };
  const closes = bars.map((b) => b.close);
  const latestClose = closes[closes.length - 1] ?? null;

  // Compute series
  const ema1Arr = calcEma(closes, p.ema1);
  const ema2Arr = calcEma(closes, p.ema2);
  const ema3Arr = calcEma(closes, p.ema3);
  const ema4Arr = calcEma(closes, p.ema4);
  const ema5Arr = calcEma(closes, p.ema5);
  const sma1Arr = calcSma(closes, p.sma1);
  const sma2Arr = calcSma(closes, p.sma2);
  const sma3Arr = calcSma(closes, p.sma3);
  const wmaArr = calcWma(closes, p.wmaPeriod);
  const hmaArr = calcHma(closes, p.hmaPeriod);
  const twapArr = calcTwapIntraday(bars);
  const stArr = calcSupertrend(bars, p.supertrendPeriod, p.supertrendMultiplier);
  const ichi = calcIchimoku(bars, p.ichimokuTenkan, p.ichimokuKijun, p.ichimokuSenkouB);
  const psarArr = calcParabolicSar(bars, p.psarStep, p.psarMax);
  const linReg = calcLinearRegression(closes, p.linRegPeriod);

  const rsiArr = calcRsi(closes, p.rsiPeriod);
  const macd = calcMacd(closes, p.macdFast, p.macdSlow, p.macdSignal);
  const stoch = calcStochastic(bars, p.stochK, p.stochSmooth, p.stochD);
  const stochRsi = calcStochRsi(closes, p.rsiPeriod);
  const cciArr = calcCci(bars, p.cciPeriod);
  const rocArr = calcRoc(closes, p.rocPeriod);
  const willR = calcWilliamsR(bars, p.williamsRPeriod);
  const momArr = calcMomentum(closes, p.momentumPeriod);
  const dmi = calcDmiAdx(bars, p.adxPeriod);
  const trixArr = calcTrix(closes, p.trixPeriod);
  const aoArr = calcAwesomeOscillator(bars);

  const atrArr = calcAtr(bars, p.atrPeriod);
  const bb = calcBollingerBands(closes, p.bbPeriod, p.bbStdDev);
  const keltner = calcKeltnerChannels(
    bars,
    p.keltnerEmaPeriod,
    p.keltnerAtrPeriod,
    p.keltnerMultiplier
  );
  const donchian = calcDonchianChannels(bars, p.donchianPeriod);
  const stdDevArr = calcStdDev(closes, p.stdDevPeriod);
  const hvVal = calcHistoricalVolatilityPct(closes, p.hvPeriod);
  const rvVal = calcRealizedVolatilityParkinsonPct(bars, p.rvPeriod);
  const chopArr = calcChoppinessIndex(bars, p.choppinessPeriod);
  const ulcerVal = calcUlcerIndex(closes, p.ulcerPeriod);

  const snapshots: IndicatorSnapshot[] = [];

  const addMaSnapshot = (
    id: string,
    name: string,
    period: number,
    arr: Array<number | null>
  ) => {
    const val = lastNonNull(arr);
    if (val === null || latestClose === null) {
      snapshots.push({
        id,
        name,
        category: 'TREND',
        status: 'INSUFFICIENT_BARS',
        bias: 'NEUTRAL',
        numericValue: null,
        valueDisplay: '—',
        paramsSummary: `Period ${period}`,
        reason: `Requires at least ${period} bars (available: ${bars.length})`,
        family: 'MA_TREND',
      });
      return;
    }
    const diff = latestClose - val;
    const bias: IndicatorBias = diff > 0 ? 'BULLISH' : diff < 0 ? 'BEARISH' : 'NEUTRAL';
    snapshots.push({
      id,
      name,
      category: 'TREND',
      status: 'ACTIVE',
      bias,
      numericValue: val,
      valueDisplay: formatNum(val, 2),
      secondaryDisplay: `${diff >= 0 ? '+' : ''}${diff.toFixed(2)}`,
      paramsSummary: `Period ${period}`,
      reason: `Close ${formatNum(latestClose)} is ${diff >= 0 ? 'above' : 'below'} ${name} (${formatNum(val)})`,
      family: 'MA_TREND',
    });
  };

  // TREND (15 snapshots including VWAP gated)
  addMaSnapshot('ema9', `EMA ${p.ema1}`, p.ema1, ema1Arr);
  addMaSnapshot('ema20', `EMA ${p.ema2}`, p.ema2, ema2Arr);
  addMaSnapshot('ema50', `EMA ${p.ema3}`, p.ema3, ema3Arr);
  addMaSnapshot('ema100', `EMA ${p.ema4}`, p.ema4, ema4Arr);
  addMaSnapshot('ema200', `EMA ${p.ema5}`, p.ema5, ema5Arr);
  addMaSnapshot('sma20', `SMA ${p.sma1}`, p.sma1, sma1Arr);
  addMaSnapshot('sma50', `SMA ${p.sma2}`, p.sma2, sma2Arr);
  addMaSnapshot('sma200', `SMA ${p.sma3}`, p.sma3, sma3Arr);
  addMaSnapshot('wma20', `WMA ${p.wmaPeriod}`, p.wmaPeriod, wmaArr);
  addMaSnapshot('hma20', `HMA ${p.hmaPeriod}`, p.hmaPeriod, hmaArr);
  addMaSnapshot('twap', 'Intraday TWAP', 1, twapArr);

  // VWAP (strictly gated on exchange volume)
  const vwapVal = calcVwapIfAvailable(bars);
  snapshots.push(
    vwapVal === null
      ? {
          id: 'vwap',
          name: 'VWAP (Exchange)',
          category: 'TREND',
          status: 'UNAVAILABLE',
          bias: 'UNAVAILABLE',
          numericValue: null,
          valueDisplay: 'UNAVAILABLE',
          paramsSummary: 'Session Reset',
          reason: 'Disabled: BiQuote OTC CFD feed reports volume = 0. Use Intraday TWAP for price-only session anchor.',
          missingDependency: 'Exchange traded volume > 0',
          family: 'VOLUME_FLOW',
        }
      : {
          id: 'vwap',
          name: 'VWAP (Exchange)',
          category: 'TREND',
          status: 'ACTIVE',
          bias: latestClose !== null && latestClose >= vwapVal ? 'BULLISH' : 'BEARISH',
          numericValue: vwapVal,
          valueDisplay: formatNum(vwapVal, 2),
          paramsSummary: 'Session Reset',
          reason: `Close ${formatNum(latestClose)} vs VWAP ${formatNum(vwapVal)}`,
          family: 'VOLUME_FLOW',
        }
  );

  // Supertrend
  const lastSt = stArr[stArr.length - 1] ?? null;
  snapshots.push(
    lastSt === null
      ? {
          id: 'supertrend',
          name: 'Supertrend',
          category: 'TREND',
          status: 'INSUFFICIENT_BARS',
          bias: 'NEUTRAL',
          numericValue: null,
          valueDisplay: '—',
          paramsSummary: `ATR ${p.supertrendPeriod}, Mult ${p.supertrendMultiplier}`,
          reason: `Requires ${p.supertrendPeriod} bars`,
          family: 'DIRECTIONAL_TREND',
        }
      : {
          id: 'supertrend',
          name: 'Supertrend',
          category: 'TREND',
          status: 'ACTIVE',
          bias: lastSt.trend === 'UP' ? 'BULLISH' : 'BEARISH',
          numericValue: lastSt.value,
          valueDisplay: formatNum(lastSt.value, 2),
          secondaryDisplay: lastSt.trend,
          paramsSummary: `ATR ${p.supertrendPeriod}, Mult ${p.supertrendMultiplier}`,
          reason: `Supertrend regime is ${lastSt.trend} with stop band at ${formatNum(lastSt.value)}`,
          family: 'DIRECTIONAL_TREND',
        }
  );

  // Ichimoku
  const tLast = lastNonNull(ichi.tenkan);
  const kLast = lastNonNull(ichi.kijun);
  const sALast = lastNonNull(ichi.spanA);
  const sBLast = lastNonNull(ichi.spanB);
  if (tLast !== null && kLast !== null && sALast !== null && sBLast !== null && latestClose !== null) {
    const cloudTop = Math.max(sALast, sBLast);
    const cloudBot = Math.min(sALast, sBLast);
    const bias: IndicatorBias =
      latestClose > cloudTop && tLast >= kLast
        ? 'BULLISH'
        : latestClose < cloudBot && tLast <= kLast
          ? 'BEARISH'
          : 'NEUTRAL';
    snapshots.push({
      id: 'ichimoku',
      name: 'Ichimoku Cloud',
      category: 'TREND',
      status: 'ACTIVE',
      bias,
      numericValue: kLast,
      valueDisplay: `${formatNum(tLast)} / ${formatNum(kLast)}`,
      secondaryDisplay: `Kumo ${formatNum(cloudBot)}–${formatNum(cloudTop)}`,
      paramsSummary: `${p.ichimokuTenkan}/${p.ichimokuKijun}/${p.ichimokuSenkouB}`,
      reason:
        bias === 'BULLISH'
          ? 'Price above Kumo cloud and Tenkan >= Kijun'
          : bias === 'BEARISH'
            ? 'Price below Kumo cloud and Tenkan <= Kijun'
            : 'Price inside Kumo cloud or TK alignment mixed',
      family: 'DIRECTIONAL_TREND',
    });
  } else {
    snapshots.push({
      id: 'ichimoku',
      name: 'Ichimoku Cloud',
      category: 'TREND',
      status: 'INSUFFICIENT_BARS',
      bias: 'NEUTRAL',
      numericValue: null,
      valueDisplay: '—',
      paramsSummary: `${p.ichimokuTenkan}/${p.ichimokuKijun}/${p.ichimokuSenkouB}`,
      reason: `Requires ${p.ichimokuKijun + p.ichimokuSenkouB} bars for Kumo projection`,
      family: 'DIRECTIONAL_TREND',
    });
  }

  // Parabolic SAR
  const lastPsar = psarArr[psarArr.length - 1] ?? null;
  snapshots.push(
    lastPsar === null
      ? {
          id: 'psar',
          name: 'Parabolic SAR',
          category: 'TREND',
          status: 'INSUFFICIENT_BARS',
          bias: 'NEUTRAL',
          numericValue: null,
          valueDisplay: '—',
          paramsSummary: `Step ${p.psarStep}, Max ${p.psarMax}`,
          reason: 'Requires at least 3 bars',
          family: 'DIRECTIONAL_TREND',
        }
      : {
          id: 'psar',
          name: 'Parabolic SAR',
          category: 'TREND',
          status: 'ACTIVE',
          bias: lastPsar.trend === 'UP' ? 'BULLISH' : 'BEARISH',
          numericValue: lastPsar.value,
          valueDisplay: formatNum(lastPsar.value, 2),
          secondaryDisplay: lastPsar.trend,
          paramsSummary: `Step ${p.psarStep}, Max ${p.psarMax}`,
          reason: `SAR dots ${lastPsar.trend === 'UP' ? 'below' : 'above'} price at ${formatNum(lastPsar.value)}`,
          family: 'DIRECTIONAL_TREND',
        }
  );

  // Linear Regression Slope
  snapshots.push(
    linReg.value === null || linReg.slope === null
      ? {
          id: 'linreg',
          name: 'Linear Regression',
          category: 'TREND',
          status: 'INSUFFICIENT_BARS',
          bias: 'NEUTRAL',
          numericValue: null,
          valueDisplay: '—',
          paramsSummary: `Period ${p.linRegPeriod}`,
          reason: `Requires ${p.linRegPeriod} bars`,
          family: 'MA_TREND',
        }
      : {
          id: 'linreg',
          name: 'Linear Regression',
          category: 'TREND',
          status: 'ACTIVE',
          bias: linReg.slope > 0.01 ? 'BULLISH' : linReg.slope < -0.01 ? 'BEARISH' : 'NEUTRAL',
          numericValue: linReg.value,
          valueDisplay: formatNum(linReg.value, 2),
          secondaryDisplay: `Slope ${linReg.slope >= 0 ? '+' : ''}${linReg.slope.toFixed(3)}`,
          paramsSummary: `Period ${p.linRegPeriod}`,
          reason: `OLS regression slope ${linReg.slope >= 0 ? 'positive' : 'negative'} (${linReg.slope.toFixed(3)}/bar)`,
          family: 'MA_TREND',
        }
  );

  // MOMENTUM (12 snapshots)
  const rsiVal = lastNonNull(rsiArr);
  snapshots.push(
    rsiVal === null
      ? {
          id: 'rsi',
          name: `RSI (${p.rsiPeriod})`,
          category: 'MOMENTUM',
          status: 'INSUFFICIENT_BARS',
          bias: 'NEUTRAL',
          numericValue: null,
          valueDisplay: '—',
          paramsSummary: `Period ${p.rsiPeriod}`,
          reason: `Requires ${p.rsiPeriod + 1} bars`,
          family: 'OSCILLATOR_MEAN_REV',
        }
      : {
          id: 'rsi',
          name: `RSI (${p.rsiPeriod})`,
          category: 'MOMENTUM',
          status: 'ACTIVE',
          bias:
            rsiVal >= p.rsiOverbought
              ? 'BEARISH'
              : rsiVal <= p.rsiOversold
                ? 'BULLISH'
                : rsiVal > 52
                  ? 'BULLISH'
                  : rsiVal < 48
                    ? 'BEARISH'
                    : 'NEUTRAL',
          numericValue: rsiVal,
          valueDisplay: formatNum(rsiVal, 1),
          secondaryDisplay:
            rsiVal >= p.rsiOverbought ? 'Overbought' : rsiVal <= p.rsiOversold ? 'Oversold' : 'Mid-Zone',
          paramsSummary: `${p.rsiPeriod} (${p.rsiOversold}/${p.rsiOverbought})`,
          reason:
            rsiVal >= p.rsiOverbought
              ? `RSI ${formatNum(rsiVal, 1)} >= ${p.rsiOverbought} overbought threshold`
              : rsiVal <= p.rsiOversold
                ? `RSI ${formatNum(rsiVal, 1)} <= ${p.rsiOversold} oversold threshold`
                : `RSI at ${formatNum(rsiVal, 1)}`,
          family: 'OSCILLATOR_MEAN_REV',
        }
  );

  const macdVal = lastNonNull(macd.macdLine);
  const macdSigVal = lastNonNull(macd.signalLine);
  const macdHistVal = lastNonNull(macd.histogram);
  snapshots.push(
    macdVal === null || macdSigVal === null || macdHistVal === null
      ? {
          id: 'macd',
          name: 'MACD',
          category: 'MOMENTUM',
          status: 'INSUFFICIENT_BARS',
          bias: 'NEUTRAL',
          numericValue: null,
          valueDisplay: '—',
          paramsSummary: `${p.macdFast}/${p.macdSlow}/${p.macdSignal}`,
          reason: `Requires ${p.macdSlow + p.macdSignal} bars`,
          family: 'MOMENTUM_ACCEL',
        }
      : {
          id: 'macd',
          name: 'MACD',
          category: 'MOMENTUM',
          status: 'ACTIVE',
          bias:
            macdVal > macdSigVal && macdHistVal > 0
              ? 'BULLISH'
              : macdVal < macdSigVal && macdHistVal < 0
                ? 'BEARISH'
                : 'NEUTRAL',
          numericValue: macdVal,
          valueDisplay: formatNum(macdVal, 2),
          secondaryDisplay: `Sig ${formatNum(macdSigVal, 2)} · Hist ${macdHistVal >= 0 ? '+' : ''}${macdHistVal.toFixed(2)}`,
          paramsSummary: `${p.macdFast}/${p.macdSlow}/${p.macdSignal}`,
          reason: `MACD (${formatNum(macdVal)}) is ${macdVal >= macdSigVal ? 'above' : 'below'} Signal (${formatNum(macdSigVal)})`,
          family: 'MOMENTUM_ACCEL',
        }
  );

  const stochKVal = lastNonNull(stoch.k);
  const stochDVal = lastNonNull(stoch.d);
  snapshots.push(
    stochKVal === null || stochDVal === null
      ? {
          id: 'stochastic',
          name: 'Stochastic',
          category: 'MOMENTUM',
          status: 'INSUFFICIENT_BARS',
          bias: 'NEUTRAL',
          numericValue: null,
          valueDisplay: '—',
          paramsSummary: `${p.stochK}/${p.stochSmooth}/${p.stochD}`,
          reason: `Requires ${p.stochK + p.stochSmooth + p.stochD} bars`,
          family: 'OSCILLATOR_MEAN_REV',
        }
      : {
          id: 'stochastic',
          name: 'Stochastic',
          category: 'MOMENTUM',
          status: 'ACTIVE',
          bias:
            stochKVal > 80 && stochKVal < stochDVal
              ? 'BEARISH'
              : stochKVal < 20 && stochKVal > stochDVal
                ? 'BULLISH'
                : stochKVal > stochDVal
                  ? 'BULLISH'
                  : stochKVal < stochDVal
                    ? 'BEARISH'
                    : 'NEUTRAL',
          numericValue: stochKVal,
          valueDisplay: `${formatNum(stochKVal, 1)} / ${formatNum(stochDVal, 1)}`,
          secondaryDisplay: stochKVal >= 80 ? 'Overbought' : stochKVal <= 20 ? 'Oversold' : 'Neutral Zone',
          paramsSummary: `${p.stochK}/${p.stochSmooth}/${p.stochD}`,
          reason: `%K (${formatNum(stochKVal, 1)}) vs %D (${formatNum(stochDVal, 1)})`,
          family: 'OSCILLATOR_MEAN_REV',
        }
  );

  snapshots.push(
    stochRsi.k === null || stochRsi.d === null
      ? {
          id: 'stoch_rsi',
          name: 'Stochastic RSI',
          category: 'MOMENTUM',
          status: 'INSUFFICIENT_BARS',
          bias: 'NEUTRAL',
          numericValue: null,
          valueDisplay: '—',
          paramsSummary: `${p.rsiPeriod}/14/3/3`,
          reason: 'Insufficient bars for RSI window',
          family: 'OSCILLATOR_MEAN_REV',
        }
      : {
          id: 'stoch_rsi',
          name: 'Stochastic RSI',
          category: 'MOMENTUM',
          status: 'ACTIVE',
          bias: stochRsi.k > stochRsi.d ? 'BULLISH' : stochRsi.k < stochRsi.d ? 'BEARISH' : 'NEUTRAL',
          numericValue: stochRsi.k,
          valueDisplay: `${formatNum(stochRsi.k, 1)} / ${formatNum(stochRsi.d, 1)}`,
          paramsSummary: `${p.rsiPeriod}/14/3/3`,
          reason: `StochRSI %K ${formatNum(stochRsi.k, 1)} vs %D ${formatNum(stochRsi.d, 1)}`,
          family: 'OSCILLATOR_MEAN_REV',
        }
  );

  const cciVal = lastNonNull(cciArr);
  snapshots.push(
    cciVal === null
      ? {
          id: 'cci',
          name: `CCI (${p.cciPeriod})`,
          category: 'MOMENTUM',
          status: 'INSUFFICIENT_BARS',
          bias: 'NEUTRAL',
          numericValue: null,
          valueDisplay: '—',
          paramsSummary: `Period ${p.cciPeriod}`,
          reason: `Requires ${p.cciPeriod} bars`,
          family: 'OSCILLATOR_MEAN_REV',
        }
      : {
          id: 'cci',
          name: `CCI (${p.cciPeriod})`,
          category: 'MOMENTUM',
          status: 'ACTIVE',
          bias: cciVal > 100 ? 'BULLISH' : cciVal < -100 ? 'BEARISH' : 'NEUTRAL',
          numericValue: cciVal,
          valueDisplay: formatNum(cciVal, 1),
          paramsSummary: `Period ${p.cciPeriod}`,
          reason: `CCI at ${formatNum(cciVal, 1)} (±100 breakout bands)`,
          family: 'OSCILLATOR_MEAN_REV',
        }
  );

  const rocVal = lastNonNull(rocArr);
  snapshots.push(
    rocVal === null
      ? {
          id: 'roc',
          name: `ROC (${p.rocPeriod})`,
          category: 'MOMENTUM',
          status: 'INSUFFICIENT_BARS',
          bias: 'NEUTRAL',
          numericValue: null,
          valueDisplay: '—',
          paramsSummary: `Period ${p.rocPeriod}`,
          reason: `Requires ${p.rocPeriod + 1} bars`,
          family: 'MOMENTUM_ACCEL',
        }
      : {
          id: 'roc',
          name: `ROC (${p.rocPeriod})`,
          category: 'MOMENTUM',
          status: 'ACTIVE',
          bias: rocVal > 0.02 ? 'BULLISH' : rocVal < -0.02 ? 'BEARISH' : 'NEUTRAL',
          numericValue: rocVal,
          valueDisplay: `${rocVal >= 0 ? '+' : ''}${rocVal.toFixed(3)}%`,
          paramsSummary: `Period ${p.rocPeriod}`,
          reason: `Price rate of change over ${p.rocPeriod} bars is ${rocVal.toFixed(3)}%`,
          family: 'MOMENTUM_ACCEL',
        }
  );

  const willRVal = lastNonNull(willR);
  snapshots.push(
    willRVal === null
      ? {
          id: 'williams_r',
          name: `Williams %R (${p.williamsRPeriod})`,
          category: 'MOMENTUM',
          status: 'INSUFFICIENT_BARS',
          bias: 'NEUTRAL',
          numericValue: null,
          valueDisplay: '—',
          paramsSummary: `Period ${p.williamsRPeriod}`,
          reason: `Requires ${p.williamsRPeriod} bars`,
          family: 'OSCILLATOR_MEAN_REV',
        }
      : {
          id: 'williams_r',
          name: `Williams %R (${p.williamsRPeriod})`,
          category: 'MOMENTUM',
          status: 'ACTIVE',
          bias: willRVal > -20 ? 'BEARISH' : willRVal < -80 ? 'BULLISH' : 'NEUTRAL',
          numericValue: willRVal,
          valueDisplay: formatNum(willRVal, 1),
          paramsSummary: `Period ${p.williamsRPeriod}`,
          reason: `Williams %R at ${formatNum(willRVal, 1)} (-20 OB / -80 OS)`,
          family: 'OSCILLATOR_MEAN_REV',
        }
  );

  const momVal = lastNonNull(momArr);
  snapshots.push(
    momVal === null
      ? {
          id: 'momentum',
          name: `Momentum (${p.momentumPeriod})`,
          category: 'MOMENTUM',
          status: 'INSUFFICIENT_BARS',
          bias: 'NEUTRAL',
          numericValue: null,
          valueDisplay: '—',
          paramsSummary: `Period ${p.momentumPeriod}`,
          reason: `Requires ${p.momentumPeriod + 1} bars`,
          family: 'MOMENTUM_ACCEL',
        }
      : {
          id: 'momentum',
          name: `Momentum (${p.momentumPeriod})`,
          category: 'MOMENTUM',
          status: 'ACTIVE',
          bias: momVal > 0 ? 'BULLISH' : momVal < 0 ? 'BEARISH' : 'NEUTRAL',
          numericValue: momVal,
          valueDisplay: `${momVal >= 0 ? '+' : ''}${momVal.toFixed(2)}`,
          paramsSummary: `Period ${p.momentumPeriod}`,
          reason: `Close delta over ${p.momentumPeriod} bars: ${momVal.toFixed(2)} USD`,
          family: 'MOMENTUM_ACCEL',
        }
  );

  const pDiVal = lastNonNull(dmi.plusDi);
  const mDiVal = lastNonNull(dmi.minusDi);
  snapshots.push(
    pDiVal === null || mDiVal === null
      ? {
          id: 'dmi',
          name: `DMI (${p.adxPeriod})`,
          category: 'MOMENTUM',
          status: 'INSUFFICIENT_BARS',
          bias: 'NEUTRAL',
          numericValue: null,
          valueDisplay: '—',
          paramsSummary: `Period ${p.adxPeriod}`,
          reason: `Requires ${p.adxPeriod * 2} bars`,
          family: 'DIRECTIONAL_TREND',
        }
      : {
          id: 'dmi',
          name: `DMI (+DI / -DI)`,
          category: 'MOMENTUM',
          status: 'ACTIVE',
          bias: pDiVal > mDiVal ? 'BULLISH' : mDiVal > pDiVal ? 'BEARISH' : 'NEUTRAL',
          numericValue: pDiVal - mDiVal,
          valueDisplay: `+${formatNum(pDiVal, 1)} / -${formatNum(mDiVal, 1)}`,
          paramsSummary: `Period ${p.adxPeriod}`,
          reason: `+DI (${formatNum(pDiVal, 1)}) vs -DI (${formatNum(mDiVal, 1)})`,
          family: 'DIRECTIONAL_TREND',
        }
  );

  const adxVal = lastNonNull(dmi.adx);
  snapshots.push(
    adxVal === null || pDiVal === null || mDiVal === null
      ? {
          id: 'adx',
          name: `ADX (${p.adxPeriod})`,
          category: 'MOMENTUM',
          status: 'INSUFFICIENT_BARS',
          bias: 'NEUTRAL',
          numericValue: null,
          valueDisplay: '—',
          paramsSummary: `Period ${p.adxPeriod}`,
          reason: `Requires ${p.adxPeriod * 2} bars`,
          family: 'DIRECTIONAL_TREND',
        }
      : {
          id: 'adx',
          name: `ADX (${p.adxPeriod})`,
          category: 'MOMENTUM',
          status: 'ACTIVE',
          bias:
            adxVal >= 20
              ? pDiVal > mDiVal
                ? 'BULLISH'
                : 'BEARISH'
              : 'NEUTRAL',
          numericValue: adxVal,
          valueDisplay: formatNum(adxVal, 1),
          secondaryDisplay: adxVal >= 25 ? 'Strong Trend' : adxVal >= 20 ? 'Emerging' : 'Weak / Range',
          paramsSummary: `Period ${p.adxPeriod}`,
          reason: `ADX strength ${formatNum(adxVal, 1)} (${adxVal >= 25 ? 'trending' : 'non-trending'} regime)`,
          family: 'DIRECTIONAL_TREND',
        }
  );

  const trixVal = lastNonNull(trixArr);
  snapshots.push(
    trixVal === null
      ? {
          id: 'trix',
          name: `TRIX (${p.trixPeriod})`,
          category: 'MOMENTUM',
          status: 'INSUFFICIENT_BARS',
          bias: 'NEUTRAL',
          numericValue: null,
          valueDisplay: '—',
          paramsSummary: `Period ${p.trixPeriod}`,
          reason: `Requires ${p.trixPeriod * 3} bars`,
          family: 'MOMENTUM_ACCEL',
        }
      : {
          id: 'trix',
          name: `TRIX (${p.trixPeriod})`,
          category: 'MOMENTUM',
          status: 'ACTIVE',
          bias: trixVal > 0 ? 'BULLISH' : trixVal < 0 ? 'BEARISH' : 'NEUTRAL',
          numericValue: trixVal,
          valueDisplay: `${trixVal >= 0 ? '+' : ''}${trixVal.toFixed(4)}%`,
          paramsSummary: `Period ${p.trixPeriod}`,
          reason: `Triple-smoothed EMA ROC at ${trixVal.toFixed(4)}%`,
          family: 'MOMENTUM_ACCEL',
        }
  );

  const aoVal = lastNonNull(aoArr);
  const aoPrev = prevNonNull(aoArr);
  snapshots.push(
    aoVal === null
      ? {
          id: 'ao',
          name: 'Awesome Oscillator',
          category: 'MOMENTUM',
          status: 'INSUFFICIENT_BARS',
          bias: 'NEUTRAL',
          numericValue: null,
          valueDisplay: '—',
          paramsSummary: '5 / 34 Median SMA',
          reason: 'Requires 34 bars',
          family: 'MOMENTUM_ACCEL',
        }
      : {
          id: 'ao',
          name: 'Awesome Oscillator',
          category: 'MOMENTUM',
          status: 'ACTIVE',
          bias: aoVal > 0 ? 'BULLISH' : aoVal < 0 ? 'BEARISH' : 'NEUTRAL',
          numericValue: aoVal,
          valueDisplay: `${aoVal >= 0 ? '+' : ''}${aoVal.toFixed(2)}`,
          secondaryDisplay: aoPrev !== null ? (aoVal >= aoPrev ? 'Rising' : 'Falling') : undefined,
          paramsSummary: '5 / 34 Median SMA',
          reason: `AO at ${aoVal.toFixed(2)} (${aoVal >= 0 ? 'positive' : 'negative'} momentum)`,
          family: 'MOMENTUM_ACCEL',
        }
  );

  // VOLATILITY (10 snapshots)
  const atrVal = lastNonNull(atrArr);
  snapshots.push(
    atrVal === null
      ? {
          id: 'atr',
          name: `ATR (${p.atrPeriod})`,
          category: 'VOLATILITY',
          status: 'INSUFFICIENT_BARS',
          bias: 'NEUTRAL',
          numericValue: null,
          valueDisplay: '—',
          paramsSummary: `Period ${p.atrPeriod}`,
          reason: `Requires ${p.atrPeriod} bars`,
          family: 'VOLATILITY_REGIME',
        }
      : {
          id: 'atr',
          name: `ATR (${p.atrPeriod})`,
          category: 'VOLATILITY',
          status: 'ACTIVE',
          bias: 'NEUTRAL',
          numericValue: atrVal,
          valueDisplay: `$${atrVal.toFixed(2)}`,
          secondaryDisplay: `${Math.round(atrVal * 100)} pts`,
          paramsSummary: `Period ${p.atrPeriod}`,
          reason: `Average true range per bar is $${atrVal.toFixed(2)} (${Math.round(atrVal * 100)} pts)`,
          family: 'VOLATILITY_REGIME',
        }
  );

  const natrVal = atrVal !== null && latestClose ? (atrVal / latestClose) * 100 : null;
  snapshots.push(
    natrVal === null
      ? {
          id: 'natr',
          name: `NATR (${p.atrPeriod})`,
          category: 'VOLATILITY',
          status: 'INSUFFICIENT_BARS',
          bias: 'NEUTRAL',
          numericValue: null,
          valueDisplay: '—',
          paramsSummary: `Period ${p.atrPeriod}`,
          reason: `Requires ${p.atrPeriod} bars`,
          family: 'VOLATILITY_REGIME',
        }
      : {
          id: 'natr',
          name: `NATR (${p.atrPeriod})`,
          category: 'VOLATILITY',
          status: 'ACTIVE',
          bias: 'NEUTRAL',
          numericValue: natrVal,
          valueDisplay: `${natrVal.toFixed(3)}%`,
          paramsSummary: `Period ${p.atrPeriod}`,
          reason: `Normalized ATR relative to spot price: ${natrVal.toFixed(3)}%`,
          family: 'VOLATILITY_REGIME',
        }
  );

  const bbU = lastNonNull(bb.upper);
  const bbL = lastNonNull(bb.lower);
  const bbM = lastNonNull(bb.middle);
  snapshots.push(
    bbU === null || bbL === null || bbM === null || bb.percentB === null
      ? {
          id: 'bollinger',
          name: 'Bollinger Bands',
          category: 'VOLATILITY',
          status: 'INSUFFICIENT_BARS',
          bias: 'NEUTRAL',
          numericValue: null,
          valueDisplay: '—',
          paramsSummary: `${p.bbPeriod}, ${p.bbStdDev}σ`,
          reason: `Requires ${p.bbPeriod} bars`,
          family: 'VOLATILITY_REGIME',
        }
      : {
          id: 'bollinger',
          name: 'Bollinger Bands',
          category: 'VOLATILITY',
          status: 'ACTIVE',
          bias:
            bb.percentB > 0.85
              ? 'BULLISH'
              : bb.percentB < 0.15
                ? 'BEARISH'
                : latestClose !== null && latestClose > bbM
                  ? 'BULLISH'
                  : 'BEARISH',
          numericValue: bb.percentB,
          valueDisplay: `%B ${(bb.percentB * 100).toFixed(1)}%`,
          secondaryDisplay: `BW ${bb.bandwidthPct?.toFixed(3)}% · ${formatNum(bbL)}–${formatNum(bbU)}`,
          paramsSummary: `${p.bbPeriod}, ${p.bbStdDev}σ`,
          reason: `Price at ${(bb.percentB * 100).toFixed(1)}% of band range (${formatNum(bbL)}–${formatNum(bbU)})`,
          family: 'VOLATILITY_REGIME',
        }
  );

  const kcU = lastNonNull(keltner.upper);
  const kcL = lastNonNull(keltner.lower);
  const kcM = lastNonNull(keltner.middle);
  snapshots.push(
    kcU === null || kcL === null || kcM === null || latestClose === null
      ? {
          id: 'keltner',
          name: 'Keltner Channels',
          category: 'VOLATILITY',
          status: 'INSUFFICIENT_BARS',
          bias: 'NEUTRAL',
          numericValue: null,
          valueDisplay: '—',
          paramsSummary: `EMA ${p.keltnerEmaPeriod}, ATR ${p.keltnerAtrPeriod}x${p.keltnerMultiplier}`,
          reason: 'Insufficient bars for EMA/ATR',
          family: 'VOLATILITY_REGIME',
        }
      : {
          id: 'keltner',
          name: 'Keltner Channels',
          category: 'VOLATILITY',
          status: 'ACTIVE',
          bias: latestClose > kcU ? 'BULLISH' : latestClose < kcL ? 'BEARISH' : 'NEUTRAL',
          numericValue: kcM,
          valueDisplay: `${formatNum(kcL)} – ${formatNum(kcU)}`,
          secondaryDisplay: `Mid ${formatNum(kcM)}`,
          paramsSummary: `EMA ${p.keltnerEmaPeriod}, ATR ${p.keltnerAtrPeriod}x${p.keltnerMultiplier}`,
          reason:
            latestClose > kcU
              ? 'Breakout above upper Keltner channel'
              : latestClose < kcL
                ? 'Breakdown below lower Keltner channel'
                : 'Price trading inside Keltner envelope',
          family: 'VOLATILITY_REGIME',
        }
  );

  const dcU = lastNonNull(donchian.upper);
  const dcL = lastNonNull(donchian.lower);
  const dcM = lastNonNull(donchian.middle);
  snapshots.push(
    dcU === null || dcL === null || dcM === null || latestClose === null
      ? {
          id: 'donchian',
          name: 'Donchian Channels',
          category: 'VOLATILITY',
          status: 'INSUFFICIENT_BARS',
          bias: 'NEUTRAL',
          numericValue: null,
          valueDisplay: '—',
          paramsSummary: `Period ${p.donchianPeriod}`,
          reason: `Requires ${p.donchianPeriod} bars`,
          family: 'VOLATILITY_REGIME',
        }
      : {
          id: 'donchian',
          name: 'Donchian Channels',
          category: 'VOLATILITY',
          status: 'ACTIVE',
          bias: latestClose > dcM ? 'BULLISH' : latestClose < dcM ? 'BEARISH' : 'NEUTRAL',
          numericValue: dcM,
          valueDisplay: `${formatNum(dcL)} – ${formatNum(dcU)}`,
          secondaryDisplay: `Mid ${formatNum(dcM)}`,
          paramsSummary: `Period ${p.donchianPeriod}`,
          reason: `Close ${formatNum(latestClose)} vs Donchian mid ${formatNum(dcM)}`,
          family: 'VOLATILITY_REGIME',
        }
  );

  snapshots.push(
    hvVal === null
      ? {
          id: 'hv',
          name: 'Historical Volatility',
          category: 'VOLATILITY',
          status: 'INSUFFICIENT_BARS',
          bias: 'NEUTRAL',
          numericValue: null,
          valueDisplay: '—',
          paramsSummary: `Period ${p.hvPeriod}`,
          reason: `Requires ${p.hvPeriod + 1} bars`,
          family: 'VOLATILITY_REGIME',
        }
      : {
          id: 'hv',
          name: 'Historical Volatility',
          category: 'VOLATILITY',
          status: 'ACTIVE',
          bias: 'NEUTRAL',
          numericValue: hvVal,
          valueDisplay: `${hvVal.toFixed(2)}%`,
          paramsSummary: `Period ${p.hvPeriod} (log-return)`,
          reason: `Annualized close-to-close log-return volatility: ${hvVal.toFixed(2)}%`,
          family: 'VOLATILITY_REGIME',
        }
  );

  snapshots.push(
    rvVal === null
      ? {
          id: 'rv',
          name: 'Realized Volatility',
          category: 'VOLATILITY',
          status: 'INSUFFICIENT_BARS',
          bias: 'NEUTRAL',
          numericValue: null,
          valueDisplay: '—',
          paramsSummary: `Parkinson ${p.rvPeriod}`,
          reason: `Requires ${p.rvPeriod} bars`,
          family: 'VOLATILITY_REGIME',
        }
      : {
          id: 'rv',
          name: 'Realized Volatility',
          category: 'VOLATILITY',
          status: 'ACTIVE',
          bias: 'NEUTRAL',
          numericValue: rvVal,
          valueDisplay: `${rvVal.toFixed(2)}%`,
          paramsSummary: `Parkinson ${p.rvPeriod}`,
          reason: `Parkinson high-low realized volatility estimate: ${rvVal.toFixed(2)}%`,
          family: 'VOLATILITY_REGIME',
        }
  );

  const sdVal = lastNonNull(stdDevArr);
  snapshots.push(
    sdVal === null
      ? {
          id: 'stddev',
          name: 'Standard Deviation',
          category: 'VOLATILITY',
          status: 'INSUFFICIENT_BARS',
          bias: 'NEUTRAL',
          numericValue: null,
          valueDisplay: '—',
          paramsSummary: `Period ${p.stdDevPeriod}`,
          reason: `Requires ${p.stdDevPeriod} bars`,
          family: 'VOLATILITY_REGIME',
        }
      : {
          id: 'stddev',
          name: 'Standard Deviation',
          category: 'VOLATILITY',
          status: 'ACTIVE',
          bias: 'NEUTRAL',
          numericValue: sdVal,
          valueDisplay: `$${sdVal.toFixed(2)}`,
          paramsSummary: `Period ${p.stdDevPeriod}`,
          reason: `Close dispersion sigma: $${sdVal.toFixed(2)}`,
          family: 'VOLATILITY_REGIME',
        }
  );

  const chopVal = lastNonNull(chopArr);
  snapshots.push(
    chopVal === null
      ? {
          id: 'choppiness',
          name: 'Choppiness Index',
          category: 'VOLATILITY',
          status: 'INSUFFICIENT_BARS',
          bias: 'NEUTRAL',
          numericValue: null,
          valueDisplay: '—',
          paramsSummary: `Period ${p.choppinessPeriod}`,
          reason: `Requires ${p.choppinessPeriod + 1} bars`,
          family: 'VOLATILITY_REGIME',
        }
      : {
          id: 'choppiness',
          name: 'Choppiness Index',
          category: 'VOLATILITY',
          status: 'ACTIVE',
          bias: 'NEUTRAL',
          numericValue: chopVal,
          valueDisplay: formatNum(chopVal, 1),
          secondaryDisplay: chopVal > 61.8 ? 'Choppy / Range' : chopVal < 38.2 ? 'Directional' : 'Balanced',
          paramsSummary: `Period ${p.choppinessPeriod}`,
          reason:
            chopVal > 61.8
              ? `CHOP ${formatNum(chopVal, 1)} > 61.8 indicates range-bound chop`
              : chopVal < 38.2
                ? `CHOP ${formatNum(chopVal, 1)} < 38.2 indicates strong directional expansion`
                : `CHOP ${formatNum(chopVal, 1)} in transitional regime`,
          family: 'VOLATILITY_REGIME',
        }
  );

  snapshots.push(
    ulcerVal === null
      ? {
          id: 'ulcer',
          name: 'Ulcer Index',
          category: 'VOLATILITY',
          status: 'INSUFFICIENT_BARS',
          bias: 'NEUTRAL',
          numericValue: null,
          valueDisplay: '—',
          paramsSummary: `Period ${p.ulcerPeriod}`,
          reason: `Requires ${p.ulcerPeriod} bars`,
          family: 'VOLATILITY_REGIME',
        }
      : {
          id: 'ulcer',
          name: 'Ulcer Index',
          category: 'VOLATILITY',
          status: 'ACTIVE',
          bias: 'NEUTRAL',
          numericValue: ulcerVal,
          valueDisplay: `${ulcerVal.toFixed(3)}%`,
          paramsSummary: `Period ${p.ulcerPeriod}`,
          reason: `Downside drawdown stress index: ${ulcerVal.toFixed(3)}%`,
          family: 'VOLATILITY_REGIME',
        }
  );

  // VOLUME & ORDER FLOW (6 strictly gated indicators)
  const obvRes = calcObvIfAvailable(bars);
  snapshots.push(
    obvRes.current === null
      ? {
          id: 'obv',
          name: 'On-Balance Volume (OBV)',
          category: 'VOLUME',
          status: 'UNAVAILABLE',
          bias: 'UNAVAILABLE',
          numericValue: null,
          valueDisplay: 'UNAVAILABLE',
          paramsSummary: 'Cumulative Flow',
          reason: 'Disabled: Requires non-zero traded volume (BiQuote OTC volume = 0).',
          missingDependency: 'Exchange traded volume > 0',
          family: 'VOLUME_FLOW',
        }
      : {
          id: 'obv',
          name: 'On-Balance Volume (OBV)',
          category: 'VOLUME',
          status: 'ACTIVE',
          bias: obvRes.current >= (obvRes.previous ?? 0) ? 'BULLISH' : 'BEARISH',
          numericValue: obvRes.current,
          valueDisplay: obvRes.current.toLocaleString('en-US'),
          paramsSummary: 'Cumulative Flow',
          reason: 'Computed from non-zero bar volume',
          family: 'VOLUME_FLOW',
        }
  );

  const mfiVal = calcMfiIfAvailable(bars, p.mfiPeriod);
  snapshots.push(
    mfiVal === null
      ? {
          id: 'mfi',
          name: `Money Flow Index (${p.mfiPeriod})`,
          category: 'VOLUME',
          status: 'UNAVAILABLE',
          bias: 'UNAVAILABLE',
          numericValue: null,
          valueDisplay: 'UNAVAILABLE',
          paramsSummary: `Period ${p.mfiPeriod}`,
          reason: 'Disabled: Requires non-zero traded volume (BiQuote OTC volume = 0).',
          missingDependency: 'Exchange traded volume > 0',
          family: 'VOLUME_FLOW',
        }
      : {
          id: 'mfi',
          name: `Money Flow Index (${p.mfiPeriod})`,
          category: 'VOLUME',
          status: 'ACTIVE',
          bias: mfiVal >= 80 ? 'BEARISH' : mfiVal <= 20 ? 'BULLISH' : 'NEUTRAL',
          numericValue: mfiVal,
          valueDisplay: formatNum(mfiVal, 1),
          paramsSummary: `Period ${p.mfiPeriod}`,
          reason: `MFI at ${formatNum(mfiVal, 1)}`,
          family: 'VOLUME_FLOW',
        }
  );

  const vpRes = calcVolumeProfilePocIfAvailable(bars);
  snapshots.push(
    vpRes.poc === null
      ? {
          id: 'volume_profile',
          name: 'Volume Profile (POC)',
          category: 'VOLUME',
          status: 'UNAVAILABLE',
          bias: 'UNAVAILABLE',
          numericValue: null,
          valueDisplay: 'UNAVAILABLE',
          paramsSummary: '24 Price Bins',
          reason: 'Disabled: Requires centralized traded volume per bar.',
          missingDependency: 'Exchange traded volume > 0',
          family: 'VOLUME_FLOW',
        }
      : {
          id: 'volume_profile',
          name: 'Volume Profile (POC)',
          category: 'VOLUME',
          status: 'ACTIVE',
          bias: latestClose !== null && latestClose >= vpRes.poc ? 'BULLISH' : 'BEARISH',
          numericValue: vpRes.poc,
          valueDisplay: formatNum(vpRes.poc, 2),
          paramsSummary: '24 Price Bins',
          reason: `Point of Control at ${formatNum(vpRes.poc, 2)}`,
          family: 'VOLUME_FLOW',
        }
  );

  const deltaRes = calcVolumeDeltaIfAvailable(bars);
  snapshots.push(
    deltaRes.lastDelta === null
      ? {
          id: 'volume_delta',
          name: 'Volume Delta',
          category: 'VOLUME',
          status: 'UNAVAILABLE',
          bias: 'UNAVAILABLE',
          numericValue: null,
          valueDisplay: 'UNAVAILABLE',
          paramsSummary: 'Ask - Bid Vol',
          reason: 'Disabled: Aggressor buy/sell volume is not provided by BiQuote OTC feed.',
          missingDependency: 'Trade aggressor side (buyVolume/sellVolume)',
          family: 'VOLUME_FLOW',
        }
      : {
          id: 'volume_delta',
          name: 'Volume Delta',
          category: 'VOLUME',
          status: 'ACTIVE',
          bias: deltaRes.lastDelta > 0 ? 'BULLISH' : deltaRes.lastDelta < 0 ? 'BEARISH' : 'NEUTRAL',
          numericValue: deltaRes.lastDelta,
          valueDisplay: formatNum(deltaRes.lastDelta, 0),
          paramsSummary: 'Ask - Bid Vol',
          reason: `Bar delta: ${deltaRes.lastDelta}`,
          family: 'VOLUME_FLOW',
        }
  );

  snapshots.push(
    deltaRes.cvd === null
      ? {
          id: 'cvd',
          name: 'Cumulative Volume Delta',
          category: 'VOLUME',
          status: 'UNAVAILABLE',
          bias: 'UNAVAILABLE',
          numericValue: null,
          valueDisplay: 'UNAVAILABLE',
          paramsSummary: 'Session CVD',
          reason: 'Disabled: Aggressor buy/sell volume is not provided by BiQuote OTC feed.',
          missingDependency: 'Trade aggressor side (buyVolume/sellVolume)',
          family: 'VOLUME_FLOW',
        }
      : {
          id: 'cvd',
          name: 'Cumulative Volume Delta',
          category: 'VOLUME',
          status: 'ACTIVE',
          bias: deltaRes.cvd > 0 ? 'BULLISH' : deltaRes.cvd < 0 ? 'BEARISH' : 'NEUTRAL',
          numericValue: deltaRes.cvd,
          valueDisplay: formatNum(deltaRes.cvd, 0),
          paramsSummary: 'Session CVD',
          reason: `CVD: ${deltaRes.cvd}`,
          family: 'VOLUME_FLOW',
        }
  );

  const hasFootprint = bars.some((b) => typeof b.footprintLevels === 'number' && b.footprintLevels > 0);
  snapshots.push({
    id: 'footprint',
    name: 'Footprint Analysis',
    category: 'VOLUME',
    status: hasFootprint ? 'ACTIVE' : 'UNAVAILABLE',
    bias: hasFootprint ? 'NEUTRAL' : 'UNAVAILABLE',
    numericValue: null,
    valueDisplay: hasFootprint ? 'Ready' : 'UNAVAILABLE',
    paramsSummary: 'Bid/Ask Cluster',
    reason: hasFootprint
      ? 'Footprint price-level data active'
      : 'Disabled: Requires exchange Level-2/tick-by-price cluster feed (not present on OTC CFD).',
    missingDependency: hasFootprint ? undefined : 'Exchange DOM / price-level aggressor clusters',
    family: 'VOLUME_FLOW',
  });

  // Series bundle for chart overlays & oscillators
  const supertrendSeries: ColoredValuePoint[] = [];
  for (let i = 0; i < bars.length; i++) {
    const item = stArr[i];
    if (item) {
      supertrendSeries.push({
        time: bars[i].time,
        value: Number(item.value.toFixed(4)),
        color: item.trend === 'UP' ? '#10B981' : '#EF4444',
      });
    }
  }

  const psarSeries: TimeValuePoint[] = [];
  for (let i = 0; i < bars.length; i++) {
    const item = psarArr[i];
    if (item) {
      psarSeries.push({ time: bars[i].time, value: Number(item.value.toFixed(4)) });
    }
  }

  const macdHistSeries: ColoredValuePoint[] = [];
  for (let i = 0; i < bars.length; i++) {
    const val = macd.histogram[i];
    if (val !== null && Number.isFinite(val)) {
      macdHistSeries.push({
        time: bars[i].time,
        value: Number(val.toFixed(4)),
        color: val >= 0 ? 'rgba(16, 185, 129, 0.7)' : 'rgba(239, 68, 68, 0.7)',
      });
    }
  }

  const series: IndicatorSeriesBundle = {
    ema9: toChartSeries(bars, ema1Arr),
    ema20: toChartSeries(bars, ema2Arr),
    ema50: toChartSeries(bars, ema3Arr),
    ema100: toChartSeries(bars, ema4Arr),
    ema200: toChartSeries(bars, ema5Arr),
    sma20: toChartSeries(bars, sma1Arr),
    sma50: toChartSeries(bars, sma2Arr),
    wma20: toChartSeries(bars, wmaArr),
    twap: toChartSeries(bars, twapArr),
    supertrend: supertrendSeries,
    bbUpper: toChartSeries(bars, bb.upper),
    bbMiddle: toChartSeries(bars, bb.middle),
    bbLower: toChartSeries(bars, bb.lower),
    keltnerUpper: toChartSeries(bars, keltner.upper),
    keltnerMiddle: toChartSeries(bars, keltner.middle),
    keltnerLower: toChartSeries(bars, keltner.lower),
    donchianUpper: toChartSeries(bars, donchian.upper),
    donchianMiddle: toChartSeries(bars, donchian.middle),
    donchianLower: toChartSeries(bars, donchian.lower),
    ichimokuTenkan: toChartSeries(bars, ichi.tenkan),
    ichimokuKijun: toChartSeries(bars, ichi.kijun),
    ichimokuSpanA: toChartSeries(bars, ichi.spanA),
    ichimokuSpanB: toChartSeries(bars, ichi.spanB),
    psar: psarSeries,
    rsi: toChartSeries(bars, rsiArr),
    macdLine: toChartSeries(bars, macd.macdLine),
    macdSignal: toChartSeries(bars, macd.signalLine),
    macdHist: macdHistSeries,
    stochK: toChartSeries(bars, stoch.k),
    stochD: toChartSeries(bars, stoch.d),
    adx: toChartSeries(bars, dmi.adx),
    plusDi: toChartSeries(bars, dmi.plusDi),
    minusDi: toChartSeries(bars, dmi.minusDi),
    atr: toChartSeries(bars, atrArr),
    choppiness: toChartSeries(bars, chopArr),
  };

  const agreement = computeAgreementAnalysis(snapshots, chopVal, adxVal);

  return {
    calculatedAt: new Date().toISOString(),
    barCount: bars.length,
    latestClose,
    snapshots,
    agreement,
    series,
  };
}

export function computeAgreementAnalysis(
  snapshots: IndicatorSnapshot[],
  chopVal: number | null,
  adxVal: number | null
): AgreementAnalysis {
  const categoriesOrder: IndicatorCategory[] = ['TREND', 'MOMENTUM', 'VOLATILITY', 'VOLUME'];
  const categories: CategorySummary[] = categoriesOrder.map((cat) => {
    const items = snapshots.filter((s) => s.category === cat);
    const active = items.filter((s) => s.status === 'ACTIVE');
    return {
      category: cat,
      activeCount: active.length,
      unavailableCount: items.filter((s) => s.status === 'UNAVAILABLE').length,
      insufficientCount: items.filter((s) => s.status === 'INSUFFICIENT_BARS').length,
      bullish: active.filter((s) => s.bias === 'BULLISH').length,
      bearish: active.filter((s) => s.bias === 'BEARISH').length,
      neutral: active.filter((s) => s.bias === 'NEUTRAL').length,
    };
  });

  const activeAll = snapshots.filter((s) => s.status === 'ACTIVE');
  const directionalActive = activeAll.filter(
    (s) => s.bias === 'BULLISH' || s.bias === 'BEARISH'
  );
  const bullishCount = activeAll.filter((s) => s.bias === 'BULLISH').length;
  const bearishCount = activeAll.filter((s) => s.bias === 'BEARISH').length;
  const neutralCount = activeAll.filter((s) => s.bias === 'NEUTRAL').length;

  const rawAgreementScore =
    directionalActive.length > 0
      ? ((bullishCount - bearishCount) / directionalActive.length) * 100
      : 0;

  // Correlation-adjusted family consensus prevents 10 correlated MAs from dominating 2 oscillators
  const familyDefs: Array<{ family: IndicatorSnapshot['family']; label: string }> = [
    { family: 'MA_TREND', label: 'Moving Average & Regression Trend' },
    { family: 'DIRECTIONAL_TREND', label: 'Directional Systems (Supertrend/ADX/Ichimoku/SAR)' },
    { family: 'OSCILLATOR_MEAN_REV', label: 'Mean-Reversion Oscillators (RSI/Stoch/CCI/%R)' },
    { family: 'MOMENTUM_ACCEL', label: 'Momentum Velocity (MACD/ROC/TRIX/AO/MOM)' },
    { family: 'VOLATILITY_REGIME', label: 'Volatility Envelopes (BB/Keltner/Donchian)' },
    { family: 'VOLUME_FLOW', label: 'Volume & Order Flow' },
  ];

  const families: FamilyConsensus[] = familyDefs.map((f) => {
    const items = activeAll.filter((s) => s.family === f.family);
    const b = items.filter((s) => s.bias === 'BULLISH').length;
    const r = items.filter((s) => s.bias === 'BEARISH').length;
    const n = items.filter((s) => s.bias === 'NEUTRAL').length;
    const bias: IndicatorBias =
      items.length === 0 ? 'UNAVAILABLE' : b > r ? 'BULLISH' : r > b ? 'BEARISH' : 'NEUTRAL';
    return {
      family: f.family,
      label: f.label,
      bias,
      bullish: b,
      bearish: r,
      neutral: n,
    };
  });

  const directionalFamilies = families.filter(
    (f) => f.bias === 'BULLISH' || f.bias === 'BEARISH'
  );
  const famBull = directionalFamilies.filter((f) => f.bias === 'BULLISH').length;
  const famBear = directionalFamilies.filter((f) => f.bias === 'BEARISH').length;
  const correlationAdjustedScore =
    directionalFamilies.length > 0
      ? ((famBull - famBear) / directionalFamilies.length) * 100
      : 0;

  const correlationAdjustedBias: IndicatorBias =
    directionalFamilies.length === 0
      ? 'NEUTRAL'
      : correlationAdjustedScore > 15
        ? 'BULLISH'
        : correlationAdjustedScore < -15
          ? 'BEARISH'
          : 'NEUTRAL';

  const volatilityRegime: AgreementAnalysis['volatilityRegime'] =
    chopVal === null
      ? 'UNKNOWN'
      : chopVal > 61.8 || (adxVal !== null && adxVal < 18)
        ? 'CHOPPY_COMPRESSION'
        : chopVal < 38.2 || (adxVal !== null && adxVal >= 25)
          ? 'TRENDING_EXPANSION'
          : 'NORMAL';

  const conflicts: IndicatorConflict[] = [];
  const maFam = families.find((f) => f.family === 'MA_TREND');
  const oscFam = families.find((f) => f.family === 'OSCILLATOR_MEAN_REV');
  const dirFam = families.find((f) => f.family === 'DIRECTIONAL_TREND');

  if (
    maFam &&
    oscFam &&
    ((maFam.bias === 'BULLISH' && oscFam.bias === 'BEARISH') ||
      (maFam.bias === 'BEARISH' && oscFam.bias === 'BULLISH'))
  ) {
    conflicts.push({
      title: 'Trend vs Mean-Reversion Divergence',
      severity: 'CAUTION',
      detail: `Moving averages lean ${maFam.bias} (${maFam.bullish}B/${maFam.bearish}S), while oscillators lean ${oscFam.bias} (overbought/oversold mean-reversion pressure).`,
    });
  }

  if (
    dirFam &&
    maFam &&
    ((dirFam.bias === 'BULLISH' && maFam.bias === 'BEARISH') ||
      (dirFam.bias === 'BEARISH' && maFam.bias === 'BULLISH'))
  ) {
    conflicts.push({
      title: 'Directional Regime Transition',
      severity: 'CAUTION',
      detail: `Directional trend systems (${dirFam.bias}) diverge from lagging MAs (${maFam.bias}), typical during early reversals.`,
    });
  }

  if (volatilityRegime === 'CHOPPY_COMPRESSION') {
    conflicts.push({
      title: 'Low-Trend / Choppy Market Regime',
      severity: 'INFO',
      detail: `Choppiness (${chopVal?.toFixed(1) ?? '—'}) / ADX (${adxVal?.toFixed(1) ?? '—'}) indicate range-bound conditions where trend-following indicators generate whipsaws.`,
    });
  }

  const unavailableCount = snapshots.filter((s) => s.status === 'UNAVAILABLE').length;
  if (unavailableCount > 0) {
    conflicts.push({
      title: `${unavailableCount} Volume/Order-Flow Modules Excluded`,
      severity: 'INFO',
      detail:
        'Exchange volume and aggressor flow are unavailable on BiQuote OTC CFD data; disabled modules are excluded from agreement counts.',
    });
  }

  return {
    totalRegistered: snapshots.length,
    activeCount: activeAll.length,
    unavailableCount,
    insufficientCount: snapshots.filter((s) => s.status === 'INSUFFICIENT_BARS').length,
    bullishCount,
    bearishCount,
    neutralCount,
    rawAgreementScore: Number(rawAgreementScore.toFixed(1)),
    correlationAdjustedBias,
    correlationAdjustedScore: Number(correlationAdjustedScore.toFixed(1)),
    volatilityRegime,
    categories,
    families,
    conflicts,
  };
}
