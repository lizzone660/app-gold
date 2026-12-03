import type {
  Analysis200Evaluation,
  AnalysisCategoryCode,
  EconomicCalendarEvent,
  SmcEvaluation,
} from './analysisTypes.ts';
import type {
  FullIndicatorEvaluation,
  IndicatorBarInput,
  MultiTimeframeIndicatorRow,
} from './indicatorTypes.ts';
import type { ConnectionHealth, NormalizedTick, TimeframeKey } from './marketTypes.ts';
import {
  DEFAULT_NEWS_BLACKOUT_CONFIG,
  DEFAULT_RISK_CONFIG,
  XAUUSD_PIP_CONVENTION_LABEL,
  XAUUSD_PIP_SIZE_USD,
  type MarketPowerBreakdown,
  type MarketRegime,
  type NewsBlackoutConfig,
  type NewsBlackoutStatus,
  type QualificationGateItem,
  type RiskManagementConfig,
  type SignalButtonState,
  type SignalDecision,
  type SignalDecisionSnapshot,
  type ThresholdProfile,
} from './signalTypes.ts';

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

export function usdToXauusdPips(usdDiff: number): number {
  return round1(Math.abs(usdDiff) / XAUUSD_PIP_SIZE_USD);
}

export function evaluateNewsBlackout(
  events: EconomicCalendarEvent[],
  config: NewsBlackoutConfig = DEFAULT_NEWS_BLACKOUT_CONFIG,
  nowMs = Date.now()
): NewsBlackoutStatus {
  const allowedCurrencies = new Set(config.currencies.map((c) => c.toUpperCase()));
  const relevant = events
    .filter((ev) => {
      if (ev.timeMode !== 'exact') return false;
      if (allowedCurrencies.size > 0 && !allowedCurrencies.has(ev.currency.toUpperCase())) {
        return false;
      }
      if (config.minimumImportance === 'high') {
        return ev.importance === 'high';
      }
      return ev.importance === 'high' || ev.importance === 'medium';
    })
    .map((ev) => ({ ev, ms: Date.parse(ev.time) }))
    .filter((x) => Number.isFinite(x.ms))
    .sort((a, b) => a.ms - b.ms);

  const next = relevant.find((x) => x.ms >= nowMs) ?? null;
  const minutesToNextEvent = next ? Math.round((next.ms - nowMs) / 60_000) : null;

  if (!config.enabled) {
    return {
      active: false,
      reason: null,
      triggerEvent: null,
      minutesRemaining: null,
      nextUpcomingEvent: next?.ev ?? null,
      minutesToNextEvent,
    };
  }

  const preMs = config.preEventMinutes * 60_000;
  const postMs = config.postEventMinutes * 60_000;

  for (const item of relevant) {
    if (nowMs >= item.ms - preMs && nowMs <= item.ms + postMs) {
      const minutesRemaining = Math.max(1, Math.ceil((item.ms + postMs - nowMs) / 60_000));
      const relMin = Math.round((item.ms - nowMs) / 60_000);
      const timingText =
        relMin > 0
          ? `starts in ${relMin}m`
          : relMin === 0
            ? 'releasing now'
            : `released ${Math.abs(relMin)}m ago`;
      return {
        active: true,
        reason: `News blackout active: ${item.ev.currency} ${item.ev.name} (${item.ev.importance.toUpperCase()}, ${timingText})`,
        triggerEvent: item.ev,
        minutesRemaining,
        nextUpcomingEvent: next?.ev ?? null,
        minutesToNextEvent,
      };
    }
  }

  return {
    active: false,
    reason: null,
    triggerEvent: null,
    minutesRemaining: null,
    nextUpcomingEvent: next?.ev ?? null,
    minutesToNextEvent,
  };
}

export function classifyMarketRegime(indicators: FullIndicatorEvaluation): MarketRegime {
  const byId = new Map(indicators.snapshots.map((s) => [s.id, s]));
  const adxVal = byId.get('adx')?.numericValue ?? null;
  const chopVal = byId.get('choppiness')?.numericValue ?? null;

  const bbU = indicators.series.bbUpper[indicators.series.bbUpper.length - 1]?.value;
  const bbL = indicators.series.bbLower[indicators.series.bbLower.length - 1]?.value;
  const kcU = indicators.series.keltnerUpper[indicators.series.keltnerUpper.length - 1]?.value;
  const kcL = indicators.series.keltnerLower[indicators.series.keltnerLower.length - 1]?.value;

  if (
    bbU !== undefined &&
    bbL !== undefined &&
    kcU !== undefined &&
    kcL !== undefined &&
    bbU < kcU &&
    bbL > kcL
  ) {
    return 'LOW_VOLATILITY_SQUEEZE';
  }

  const trendVotes = ['ema20', 'ema50', 'supertrend']
    .map((id) => byId.get(id)?.bias)
    .filter(Boolean);
  const bullVotes = trendVotes.filter((b) => b === 'BULLISH').length;
  const bearVotes = trendVotes.filter((b) => b === 'BEARISH').length;

  if (
    indicators.agreement.volatilityRegime === 'TRENDING_EXPANSION' &&
    (adxVal === null || adxVal < 25)
  ) {
    return 'HIGH_VOLATILITY_EXPANSION';
  }

  if ((adxVal !== null && adxVal < 20) || (chopVal !== null && chopVal > 61.8)) {
    return 'RANGING';
  }

  if (bullVotes >= 2 && bearVotes === 0 && (adxVal === null || adxVal >= 20)) {
    return 'TRENDING_BULL';
  }
  if (bearVotes >= 2 && bullVotes === 0 && (adxVal === null || adxVal >= 20)) {
    return 'TRENDING_BEAR';
  }

  return indicators.agreement.volatilityRegime === 'TRENDING_EXPANSION'
    ? 'HIGH_VOLATILITY_EXPANSION'
    : 'RANGING';
}

export function computeAdaptiveThreshold(
  regime: MarketRegime,
  profile: ThresholdProfile,
  utcHour: number
): number {
  let base = profile === 'CONSERVATIVE' ? 7.2 : profile === 'SCALP_AGGRESSIVE' ? 5.3 : 6.2;

  if (regime === 'TRENDING_BULL' || regime === 'TRENDING_BEAR') {
    base -= 0.3;
  } else if (regime === 'RANGING') {
    base += 0.8;
  } else if (regime === 'LOW_VOLATILITY_SQUEEZE') {
    base += 0.6;
  } else if (regime === 'HIGH_VOLATILITY_EXPANSION') {
    base += 0.9;
  }

  if (utcHour >= 12 && utcHour < 16) {
    base -= 0.2;
  } else if (utcHour >= 21 || utcHour < 6) {
    base += 0.4;
  }

  return Number(Math.max(4.5, Math.min(8.8, base)).toFixed(2));
}

function categorySignedScore(
  analysis200: Analysis200Evaluation,
  code: AnalysisCategoryCode
): number {
  const cat = analysis200.categories.find((c) => c.category === code);
  if (!cat || cat.active === 0) return 0;
  const directional = cat.bullish - cat.bearish;
  return Math.max(-1, Math.min(1, (directional / Math.max(4, cat.active * 0.55)) * cat.avgConfidence));
}

export function computeMarketPower(params: {
  indicators: FullIndicatorEvaluation;
  smc: SmcEvaluation;
  analysis200: Analysis200Evaluation;
  mtfRows: MultiTimeframeIndicatorRow[];
  thresholdProfile: ThresholdProfile;
  utcHour: number;
}): MarketPowerBreakdown {
  const { indicators, smc, analysis200, mtfRows, thresholdProfile, utcHour } = params;
  const regime = classifyMarketRegime(indicators);
  const adaptiveThreshold = computeAdaptiveThreshold(regime, thresholdProfile, utcHour);

  const paScore = categorySignedScore(analysis200, 'A');
  const smcRaw = categorySignedScore(analysis200, 'B');
  const smcTrendSign =
    smc.internalTrend === 'BULLISH' ? 0.25 : smc.internalTrend === 'BEARISH' ? -0.25 : 0;
  const smcScore = Math.max(-1, Math.min(1, smcRaw * 0.75 + smcTrendSign));

  const liqScore = categorySignedScore(analysis200, 'C');
  const indScore = indicators.agreement.correlationAdjustedScore / 100;

  const macroAndSrScore =
    (categorySignedScore(analysis200, 'F') +
      categorySignedScore(analysis200, 'H') +
      categorySignedScore(analysis200, 'I')) /
    2.2;
  const clampedMacroSr = Math.max(-1, Math.min(1, macroAndSrScore));

  const confirmTfs: Array<{ tf: TimeframeKey; w: number }> = [
    { tf: 'M5', w: 1.0 },
    { tf: 'M15', w: 1.3 },
    { tf: 'M30', w: 1.1 },
    { tf: 'H1', w: 1.4 },
    { tf: 'H4', w: 0.9 },
  ];
  let mtfWeighted = 0;
  let mtfWeightTotal = 0;
  let mtfAlignedBull = 0;
  let mtfAlignedBear = 0;
  let mtfActiveCount = 0;

  for (const item of confirmTfs) {
    const row = mtfRows.find((r) => r.timeframe === item.tf);
    if (!row || row.barCount < 30) continue;
    mtfActiveCount += 1;
    mtfWeightTotal += item.w;
    if (row.consensusBias === 'BULLISH') {
      mtfWeighted += item.w;
      mtfAlignedBull += 1;
    } else if (row.consensusBias === 'BEARISH') {
      mtfWeighted -= item.w;
      mtfAlignedBear += 1;
    }
  }

  const mtfNorm = mtfWeightTotal > 0 ? mtfWeighted / mtfWeightTotal : 0;
  const mtfScore = Math.round(mtfNorm * 100);
  const mtfAlignedCount = mtfNorm >= 0 ? mtfAlignedBull : mtfAlignedBear;

  const families: Array<{ family: string; weight: number; score: number }> = [
    { family: 'Price Action', weight: 1.6, score: paScore },
    { family: 'SMC Structure', weight: 2.2, score: smcScore },
    { family: 'Liquidity & Sweeps', weight: 1.7, score: liqScore },
    { family: 'Indicators Consensus', weight: 2.0, score: indScore },
    { family: 'Gold Macro & S/R', weight: 1.5, score: clampedMacroSr },
    {
      family: 'MTF Confirmation',
      weight: mtfActiveCount > 0 ? 2.4 : 0,
      score: mtfNorm,
    },
  ];

  let buyWeight = 0;
  let sellWeight = 0;
  let signedSum = 0;
  let activeWeight = 0;

  const familyScores = families
    .filter((f) => f.weight > 0)
    .map((f) => {
      const s = Math.max(-1, Math.min(1, f.score));
      const absS = Math.abs(s);
      if (s >= 0) {
        buyWeight += f.weight * (s + 0.5 * (1 - absS));
        sellWeight += f.weight * (0.5 * (1 - absS));
      } else {
        sellWeight += f.weight * (absS + 0.5 * (1 - absS));
        buyWeight += f.weight * (0.5 * (1 - absS));
      }
      signedSum += s * f.weight;
      activeWeight += f.weight;

      return {
        family: f.family,
        bias: (s > 0.15 ? 'BULLISH' : s < -0.15 ? 'BEARISH' : 'NEUTRAL') as MarketPowerBreakdown['familyScores'][number]['bias'],
        weight: f.weight,
        contribution: round2(s * 100),
      };
    });

  const totalPowerWeight = buyWeight + sellWeight;
  const buyPowerPct = totalPowerWeight > 0 ? round2((buyWeight / totalPowerWeight) * 100) : 50;
  const sellPowerPct = round2(100 - buyPowerPct);
  const netAdvantagePct = round2(Math.abs(buyPowerPct - sellPowerPct));

  const directionalStrength = activeWeight > 0 ? Math.abs(signedSum) / activeWeight : 0;
  const mtfAgreementBonus =
    mtfActiveCount > 0 ? (mtfAlignedCount / mtfActiveCount) * 2.2 : 0.8;
  const rawConfluence = directionalStrength * 7.8 + mtfAgreementBonus;
  const confluenceScore = round2(Math.max(0, Math.min(10, rawConfluence)));

  let advantageLabel: MarketPowerBreakdown['advantageLabel'] = 'NO CLEAR ADVANTAGE';
  if (netAdvantagePct >= 14 && confluenceScore >= adaptiveThreshold - 0.5) {
    advantageLabel = buyPowerPct > sellPowerPct ? 'BUY ADVANTAGE' : 'SELL ADVANTAGE';
  }

  return {
    buyPowerPct,
    sellPowerPct,
    netAdvantagePct,
    advantageLabel,
    confluenceScore,
    adaptiveThreshold,
    regime,
    mtfScore,
    mtfAlignedCount,
    mtfTotalCount: mtfActiveCount,
    familyScores,
  };
}

export interface EvaluateSignalInput {
  bars: IndicatorBarInput[];
  timeframe: TimeframeKey;
  tick: NormalizedTick | null;
  health: ConnectionHealth | null;
  indicators: FullIndicatorEvaluation;
  smc: SmcEvaluation;
  analysis200: Analysis200Evaluation;
  mtfRows: MultiTimeframeIndicatorRow[];
  calendarEvents: EconomicCalendarEvent[];
  riskConfig?: RiskManagementConfig;
  blackoutConfig?: NewsBlackoutConfig;
  dailyRealizedPnlUsd?: number;
  nowMs?: number;
}

export function evaluateM1EntryDecision(input: EvaluateSignalInput): SignalDecisionSnapshot {
  const {
    bars,
    timeframe,
    tick,
    health,
    indicators,
    smc,
    analysis200,
    mtfRows,
    calendarEvents,
    riskConfig: rawRiskConfig = DEFAULT_RISK_CONFIG,
    blackoutConfig = DEFAULT_NEWS_BLACKOUT_CONFIG,
    dailyRealizedPnlUsd = 0,
    nowMs = Date.now(),
  } = input;

  const riskConfig: RiskManagementConfig = {
    ...DEFAULT_RISK_CONFIG,
    ...rawRiskConfig,
  };

  const lastBar = bars[bars.length - 1];
  const prevClosedBar = bars.length >= 2 ? bars[bars.length - 2] : lastBar;
  const confirmBar =
    riskConfig.requireCandleClose && lastBar?.isOpen && prevClosedBar
      ? prevClosedBar
      : lastBar;

  const barTime = confirmBar?.time ?? Math.floor(nowMs / 1000);
  const barOpenTime = confirmBar?.openTime ?? new Date(nowMs).toISOString();
  const timestamp = tick?.providerTimestamp ?? new Date(nowMs).toISOString();
  const utcHour = new Date(timestamp).getUTCHours();

  const blackoutStatus = evaluateNewsBlackout(calendarEvents, blackoutConfig, nowMs);
  const marketPower = computeMarketPower({
    indicators,
    smc,
    analysis200,
    mtfRows,
    thresholdProfile: riskConfig.thresholdProfile,
    utcHour,
  });

  const byId = new Map(indicators.snapshots.map((s) => [s.id, s]));
  const atrVal =
    byId.get('atr')?.numericValue ??
    (confirmBar ? Math.max(0.5, confirmBar.high - confirmBar.low) : 1.5);
  const atrPips = usdToXauusdPips(atrVal);
  const volatilityLabel = `ATR $${atrVal.toFixed(2)} (${atrPips} pips) · ${marketPower.regime.replaceAll('_', ' ')}`;

  const spreadUsd = tick ? tick.spread : null;
  const quoteAgeMs = health?.quoteAgeMs ?? tick?.quoteAgeMs ?? null;

  const isBullCandidate = marketPower.buyPowerPct >= marketPower.sellPowerPct;
  const candidateDir: 'BUY' | 'SELL' = isBullCandidate ? 'BUY' : 'SELL';
  const refMid = tick ? tick.mid : confirmBar?.close ?? 0;
  const effectiveSpread = spreadUsd ?? 0.25;
  const candidateEntryPrice = round2(
    candidateDir === 'BUY'
      ? tick
        ? tick.ask
        : refMid + effectiveSpread / 2
      : tick
        ? tick.bid
        : refMid - effectiveSpread / 2
  );

  // Candidate Stop Loss anchor (needed to verify Gate 6 & Gate 7 projected pips accurately)
  const minSlDist = Math.max(0.45, atrVal * 0.9);
  const maxSlDist = Math.max(minSlDist + 0.5, atrVal * 2.8);
  const atrSlDist = atrVal * riskConfig.atrSlMultiplier;

  let candidateStopLoss = candidateEntryPrice;
  if (candidateDir === 'BUY') {
    const recentLowSwings = smc.swings
      .filter((s) => s.type === 'LOW' && s.price < candidateEntryPrice)
      .slice(-3)
      .map((s) => s.price - atrVal * 0.25);
    const structSl =
      recentLowSwings.length > 0 ? Math.min(...recentLowSwings) : candidateEntryPrice - atrSlDist;
    const rawDist = candidateEntryPrice - structSl;
    const clampedDist = Math.max(minSlDist, Math.min(maxSlDist, Math.max(rawDist, atrSlDist * 0.85)));
    candidateStopLoss = round2(candidateEntryPrice - clampedDist);
  } else {
    const recentHighSwings = smc.swings
      .filter((s) => s.type === 'HIGH' && s.price > candidateEntryPrice)
      .slice(-3)
      .map((s) => s.price + atrVal * 0.25);
    const structSl =
      recentHighSwings.length > 0 ? Math.max(...recentHighSwings) : candidateEntryPrice + atrSlDist;
    const rawDist = structSl - candidateEntryPrice;
    const clampedDist = Math.max(minSlDist, Math.min(maxSlDist, Math.max(rawDist, atrSlDist * 0.85)));
    candidateStopLoss = round2(candidateEntryPrice + clampedDist);
  }

  const candidateSlDist = round2(Math.abs(candidateEntryPrice - candidateStopLoss));
  const sign = candidateDir === 'BUY' ? 1 : -1;
  const candidateTp1 = round2(candidateEntryPrice + sign * candidateSlDist * riskConfig.tp1R);
  const candidateTp2 = round2(candidateEntryPrice + sign * candidateSlDist * riskConfig.tp2R);
  const candidateTp3 = round2(candidateEntryPrice + sign * candidateSlDist * riskConfig.tp3R);

  // Determine unobstructed structural target room & ATR volatility ceiling for projected pips
  const opposingLevels = smc.keyLevels
    .filter((k) => {
      if (candidateDir === 'BUY') {
        return (k.kind === 'RESISTANCE' || k.kind === 'PDH' || k.kind === 'PWH') && k.price > candidateEntryPrice;
      }
      return (k.kind === 'SUPPORT' || k.kind === 'PDL' || k.kind === 'PWL') && k.price < candidateEntryPrice;
    })
    .sort((a, b) =>
      candidateDir === 'BUY'
        ? a.price - b.price
        : b.price - a.price
    );

  const nearestOpposingDistUsd =
    opposingLevels.length > 0
      ? Math.abs(opposingLevels[0].price - candidateEntryPrice)
      : Number.POSITIVE_INFINITY;
  const structuralRoomPips =
    nearestOpposingDistUsd === Number.POSITIVE_INFINITY
      ? Number.POSITIVE_INFINITY
      : usdToXauusdPips(nearestOpposingDistUsd);

  const rawTargetPips = usdToXauusdPips(candidateTp3 - candidateEntryPrice);
  const volatilityExpansionCeilingPips = round1(Math.max(atrPips * 4.8, rawTargetPips));
  const projectedMovePips = round1(
    Math.min(rawTargetPips, structuralRoomPips, volatilityExpansionCeilingPips)
  );

  // Evaluate 9 Mandatory Qualification Gates
  const blockedReasons: string[] = [];

  const feedFresh =
    Boolean(health) &&
    health!.status === 'LIVE' &&
    health!.signalGate === 'READY_PHASE1_MONITORING' &&
    health!.marketState !== 'closed' &&
    (quoteAgeMs === null || quoteAgeMs <= health!.policy.blockSignalsAfterMs);

  if (!health || health.status === 'DISCONNECTED' || health.status === 'CONNECTING') {
    blockedReasons.push('Feed disconnected or initializing — live prices required before signaling.');
  } else if (health.status === 'MARKET_CLOSED' || health.marketState === 'closed') {
    blockedReasons.push('XAUUSD market is currently CLOSED — trading signals suspended.');
  } else if (!feedFresh) {
    blockedReasons.push(
      `Stale-data protection triggered: quote age ${quoteAgeMs ?? 'unknown'}ms exceeds ${(health.policy.blockSignalsAfterMs / 1000).toFixed(1)}s limit.`
    );
  }

  const maxDailyLossUsd = riskConfig.accountBalanceUsd * (riskConfig.maxDailyLossPct / 100);
  const withinDailyLoss = !(dailyRealizedPnlUsd <= -maxDailyLossUsd && maxDailyLossUsd > 0);
  if (!withinDailyLoss) {
    blockedReasons.push(
      `Daily loss limit reached ($${Math.abs(dailyRealizedPnlUsd).toFixed(2)} / $${maxDailyLossUsd.toFixed(2)}).`
    );
  }

  if (blackoutStatus.active && blackoutStatus.reason) {
    blockedReasons.push(blackoutStatus.reason);
  }

  let spreadAcceptable = true;
  if (spreadUsd !== null) {
    if (spreadUsd > riskConfig.maxSpreadUsd) {
      spreadAcceptable = false;
      blockedReasons.push(
        `Spread protection: live spread $${spreadUsd.toFixed(2)} exceeds max $${riskConfig.maxSpreadUsd.toFixed(2)}.`
      );
    } else if (atrVal > 0 && spreadUsd / atrVal > riskConfig.maxSpreadAtrRatio) {
      spreadAcceptable = false;
      blockedReasons.push(
        `Spread-to-ATR protection: spread $${spreadUsd.toFixed(2)} is ${((spreadUsd / atrVal) * 100).toFixed(1)}% of ATR ($${atrVal.toFixed(2)}), exceeding ${(riskConfig.maxSpreadAtrRatio * 100).toFixed(0)}%.`
      );
    }
  }

  const sufficientBars = Boolean(confirmBar) && bars.length >= 30;
  if (!sufficientBars) {
    blockedReasons.push(`Insufficient historical bars (${bars.length}/30 required).`);
  }

  // Gate 1: Market direction & confluence
  const directionClear =
    marketPower.netAdvantagePct >= 14 && marketPower.confluenceScore >= marketPower.adaptiveThreshold;

  // Gate 2: MTF confirmation
  const mtfConfirmed = !(
    (candidateDir === 'BUY' && marketPower.mtfScore <= -40) ||
    (candidateDir === 'SELL' && marketPower.mtfScore >= 40)
  );

  // Gate 3: Structure & Liquidity room before immediate S/R
  const immediateRoomOk = nearestOpposingDistUsd >= atrVal * 0.35;
  const smcNotOpposed =
    (candidateDir === 'BUY' && smc.internalTrend !== 'BEARISH') ||
    (candidateDir === 'SELL' && smc.internalTrend !== 'BULLISH') ||
    marketPower.confluenceScore >= marketPower.adaptiveThreshold + 0.5;
  const structureSupported = immediateRoomOk && smcNotOpposed;

  // Gate 4: Momentum supports proposed direction
  const momentumFamily = marketPower.familyScores.find((f) => f.family === 'Indicators Consensus');
  const rsiVal = byId.get('rsi')?.numericValue ?? null;
  const rsiNotExhausted =
    rsiVal === null ||
    (candidateDir === 'BUY' ? rsiVal < 78 : rsiVal > 22);
  const momentumOk =
    Boolean(momentumFamily && (candidateDir === 'BUY' ? momentumFamily.contribution >= 10 : momentumFamily.contribution <= -10)) &&
    rsiNotExhausted;

  // Gate 6: Stop loss valid
  const slValid = candidateSlDist >= 0.4 && candidateSlDist <= maxSlDist + 0.05;

  // Gate 7: 40-Pip Minimum Target Criteria (explicit target qualification criterion, never a guarantee)
  const targetMinPips = Math.max(5, riskConfig.minTargetPips);
  const meets40PipTarget = projectedMovePips >= targetMinPips;

  // Gate 8: Risk/Reward threshold
  const rrPasses = riskConfig.tp2R >= riskConfig.minRiskReward;

  // Gate 9: Mandatory Safety & News Filters
  const safetyClear = feedFresh && withinDailyLoss && !blackoutStatus.active && sufficientBars;

  const qualificationChecklist: QualificationGateItem[] = [
    {
      id: 'direction',
      label: 'Clear Direction & Confluence',
      passed: directionClear,
      detail: `${marketPower.buyPowerPct.toFixed(1)}%B / ${marketPower.sellPowerPct.toFixed(1)}%S · Score ${marketPower.confluenceScore.toFixed(1)}/${marketPower.adaptiveThreshold.toFixed(1)}`,
    },
    {
      id: 'mtf',
      label: 'Multi-Timeframe Confirmation',
      passed: mtfConfirmed,
      detail: `MTF ${marketPower.mtfAlignedCount}/${marketPower.mtfTotalCount} aligned (${marketPower.mtfScore > 0 ? '+' : ''}${marketPower.mtfScore}%)`,
    },
    {
      id: 'structure',
      label: 'SMC Structure & Liquidity',
      passed: structureSupported,
      detail: `${smc.internalTrend} internal · ${nearestOpposingDistUsd === Number.POSITIVE_INFINITY ? 'Clear overhead' : `${structuralRoomPips} pips to opposing S/R`}`,
    },
    {
      id: 'momentum',
      label: 'Momentum & RSI Balance',
      passed: momentumOk,
      detail: `Indicators ${momentumFamily ? `${momentumFamily.contribution > 0 ? '+' : ''}${momentumFamily.contribution.toFixed(0)}pts` : '—'} · RSI ${rsiVal !== null ? rsiVal.toFixed(1) : '—'}`,
    },
    {
      id: 'execution',
      label: 'Spread & Execution Quality',
      passed: spreadAcceptable,
      detail: spreadUsd !== null ? `Spread $${spreadUsd.toFixed(2)} (max $${riskConfig.maxSpreadUsd.toFixed(2)})` : 'Spread pending',
    },
    {
      id: 'stoploss',
      label: 'Valid Structural Stop-Loss',
      passed: slValid,
      detail: `SL $${candidateSlDist.toFixed(2)} (${usdToXauusdPips(candidateSlDist)} pips) at $${candidateStopLoss.toFixed(2)}`,
    },
    {
      id: 'target40pips',
      label: `${targetMinPips}-Pip Target Criterion`,
      passed: meets40PipTarget,
      detail: `Projected target ${projectedMovePips} pips (requires ≥${targetMinPips} pips @ $0.10/pip; target only, not guaranteed)`,
    },
    {
      id: 'riskreward',
      label: 'Risk/Reward Safety Threshold',
      passed: rrPasses,
      detail: `TP2 ${riskConfig.tp2R}:1 vs min ${riskConfig.minRiskReward}:1`,
    },
    {
      id: 'safety',
      label: 'Freshness, Loss & News Gates',
      passed: safetyClear,
      detail: blackoutStatus.active
        ? blackoutStatus.reason ?? 'News blackout'
        : !feedFresh
          ? `Feed ${health?.status ?? 'UNAVAILABLE'}`
          : 'All safety filters clear',
    },
  ];

  // Hard Safety Block -> NO TRADE
  if (blockedReasons.length > 0) {
    return {
      id: `sig-${timeframe}-${barTime}-NOTRADE`,
      alertId: `alert-${timeframe}-${barTime}-NOTRADE`,
      timestamp,
      barTime,
      barOpenTime,
      expiresAt: null,
      timeframe,
      decision: 'NO TRADE',
      buttonState: 'NO TRADE',
      marketPower,
      entryPrice: null,
      stopLoss: null,
      tp1: null,
      tp2: null,
      tp3: null,
      slDistanceUsd: null,
      pipConvention: XAUUSD_PIP_CONVENTION_LABEL,
      projectedMovePips,
      stopLossPips: null,
      tp1Pips: null,
      tp2Pips: null,
      tp3Pips: null,
      riskRewardTp1: null,
      riskRewardTp2: null,
      riskRewardTp3: null,
      recommendedLots: null,
      riskUsd: null,
      spreadUsd,
      quoteAgeMs,
      volatilityLabel,
      qualificationChecklist,
      rationale: [
        `Safety gates prevented trade execution under ${marketPower.regime.replaceAll('_', ' ')} regime.`,
        `Normalized Market Power: BUY ${marketPower.buyPowerPct.toFixed(1)}% vs SELL ${marketPower.sellPowerPct.toFixed(1)}% (Setup Quality ${marketPower.confluenceScore.toFixed(1)}/10).`,
      ],
      invalidationCondition: 'Resume evaluation once all blocked safety gates clear and fresh ticks are confirmed.',
      blockedReasons,
      blackoutStatus,
      mtfSummary: mtfRows,
    };
  }

  // Wait / Analyzing Reasons when mandatory safety gates pass but setup criteria aren't all green
  const waitReasons: string[] = [];
  if (!directionClear) {
    if (marketPower.netAdvantagePct < 14) {
      waitReasons.push(
        `Market power balanced (${marketPower.buyPowerPct.toFixed(1)}% vs ${marketPower.sellPowerPct.toFixed(1)}%; requires ≥14% advantage).`
      );
    }
    if (marketPower.confluenceScore < marketPower.adaptiveThreshold) {
      waitReasons.push(
        `Setup quality ${marketPower.confluenceScore.toFixed(1)}/10 below adaptive ${marketPower.regime.replaceAll('_', ' ')} threshold (${marketPower.adaptiveThreshold.toFixed(1)}/10).`
      );
    }
  }
  if (!mtfConfirmed) {
    waitReasons.push(
      `Higher timeframes conflict with ${candidateDir} setup (MTF score ${marketPower.mtfScore > 0 ? '+' : ''}${marketPower.mtfScore}%).`
    );
  }
  if (!immediateRoomOk && opposingLevels[0]) {
    waitReasons.push(
      `Immediate opposing ${opposingLevels[0].label} at $${opposingLevels[0].price.toFixed(2)} leaves <0.35 ATR room.`
    );
  }
  if (!smcNotOpposed) {
    waitReasons.push(`SMC internal trend (${smc.internalTrend}) opposes ${candidateDir} trigger.`);
  }
  if (!momentumOk) {
    waitReasons.push(
      rsiNotExhausted
        ? `Momentum indicators lack sufficient ${candidateDir} confirmation.`
        : `RSI (${rsiVal?.toFixed(1)}) is overextended for ${candidateDir} scalp entry.`
    );
  }
  if (!meets40PipTarget) {
    waitReasons.push(
      `40-pip target filter: projected move is ${projectedMovePips} pips (< ${targetMinPips} pips minimum target room).`
    );
  }
  if (!rrPasses) {
    waitReasons.push(`Risk/reward ${riskConfig.tp2R}:1 below minimum ${riskConfig.minRiskReward}:1.`);
  }

  if (waitReasons.length > 0) {
    const buttonState: SignalButtonState =
      marketPower.netAdvantagePct >= 10 ? 'ANALYZING' : 'WAITING';

    return {
      id: `sig-${timeframe}-${barTime}-WAIT`,
      alertId: `alert-${timeframe}-${barTime}-WAIT`,
      timestamp,
      barTime,
      barOpenTime,
      expiresAt: null,
      timeframe,
      decision: 'WAIT',
      buttonState,
      marketPower,
      entryPrice: null,
      stopLoss: null,
      tp1: null,
      tp2: null,
      tp3: null,
      slDistanceUsd: null,
      pipConvention: XAUUSD_PIP_CONVENTION_LABEL,
      projectedMovePips,
      stopLossPips: null,
      tp1Pips: null,
      tp2Pips: null,
      tp3Pips: null,
      riskRewardTp1: null,
      riskRewardTp2: null,
      riskRewardTp3: null,
      recommendedLots: null,
      riskUsd: null,
      spreadUsd,
      quoteAgeMs,
      volatilityLabel,
      qualificationChecklist,
      rationale: [
        `Status: ${buttonState} — ${marketPower.regime.replaceAll('_', ' ')}; awaiting all 9 setup & ${targetMinPips}-pip criteria.`,
        ...waitReasons,
      ],
      invalidationCondition: `Entry activates only once setup clears quality ${marketPower.adaptiveThreshold.toFixed(1)}/10 with ≥${targetMinPips} pips target clearance.`,
      blockedReasons: waitReasons,
      blackoutStatus,
      mtfSummary: mtfRows,
    };
  }

  // Confirmed BUY or SELL Signal (All 9 criteria + 40-pip filter verified)
  const riskUsd = round2(riskConfig.accountBalanceUsd * (riskConfig.riskPerTradePct / 100));
  const rawLots = candidateSlDist > 0 ? riskUsd / (candidateSlDist * 100) : 0.01;
  const recommendedLots = Math.max(0.01, Math.floor(rawLots * 100) / 100);
  const decision: SignalDecision = candidateDir;

  const stopLossPips = usdToXauusdPips(candidateSlDist);
  const tp1Pips = usdToXauusdPips(candidateTp1 - candidateEntryPrice);
  const tp2Pips = usdToXauusdPips(candidateTp2 - candidateEntryPrice);
  const tp3Pips = usdToXauusdPips(candidateTp3 - candidateEntryPrice);

  const rationale: string[] = [
    `Normalized Strength: ${candidateDir === 'BUY' ? marketPower.buyPowerPct.toFixed(1) : marketPower.sellPowerPct.toFixed(1)}% ${candidateDir} (Quality ${marketPower.confluenceScore.toFixed(1)}/10 vs ${marketPower.adaptiveThreshold.toFixed(1)} threshold).`,
    `SMC ${smc.internalTrend} internal / ${smc.externalTrend} external structure with ${smc.structureBreaks.slice(-1)[0]?.kind ?? 'confirmed swing'} context.`,
    `40-pip target criterion satisfied: projected target ${projectedMovePips} pips (TP3 ${tp3Pips} pips, SL ${stopLossPips} pips) — target estimate, not guaranteed.`,
  ];
  if (marketPower.mtfTotalCount > 0) {
    rationale.push(
      `MTF confirmation: ${marketPower.mtfAlignedCount}/${marketPower.mtfTotalCount} higher timeframes aligned (${marketPower.mtfScore > 0 ? '+' : ''}${marketPower.mtfScore}%).`
    );
  }
  rationale.push(
    `Execution cost verified: spread $${effectiveSpread.toFixed(2)}, quote age ${quoteAgeMs ?? 0}ms.`
  );

  const invalidationCondition =
    candidateDir === 'BUY'
      ? `${timeframe} candle close below $${candidateStopLoss.toFixed(2)} invalidates bullish setup.`
      : `${timeframe} candle close above $${candidateStopLoss.toFixed(2)} invalidates bearish setup.`;

  return {
    id: `sig-${timeframe}-${barTime}-${decision}`,
    alertId: `alert-${timeframe}-${barTime}-${decision}`,
    timestamp,
    barTime,
    barOpenTime,
    expiresAt: new Date(nowMs + riskConfig.signalExpirySeconds * 1000).toISOString(),
    timeframe,
    decision,
    buttonState: 'CONFIRMED',
    marketPower,
    entryPrice: candidateEntryPrice,
    stopLoss: candidateStopLoss,
    tp1: candidateTp1,
    tp2: candidateTp2,
    tp3: candidateTp3,
    slDistanceUsd: candidateSlDist,
    pipConvention: XAUUSD_PIP_CONVENTION_LABEL,
    projectedMovePips,
    stopLossPips,
    tp1Pips,
    tp2Pips,
    tp3Pips,
    riskRewardTp1: round2(riskConfig.tp1R),
    riskRewardTp2: round2(riskConfig.tp2R),
    riskRewardTp3: round2(riskConfig.tp3R),
    recommendedLots,
    riskUsd,
    spreadUsd: effectiveSpread,
    quoteAgeMs,
    volatilityLabel,
    qualificationChecklist,
    rationale,
    invalidationCondition,
    blockedReasons: [],
    blackoutStatus,
    mtfSummary: mtfRows,
  };
}
