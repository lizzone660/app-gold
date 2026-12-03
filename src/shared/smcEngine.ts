import type {
  KeyPriceLevel,
  LiquidityEvent,
  PremiumDiscountZone,
  SmcEvaluation,
  SmcZoneBox,
  StructureBreakEvent,
  SwingPoint,
} from './analysisTypes.ts';
import { calcAtr } from './indicators.ts';
import type { IndicatorBarInput } from './indicatorTypes.ts';
import type { TimeframeKey } from './marketTypes.ts';

export function detectSwingPoints(
  bars: IndicatorBarInput[],
  leftBars = 3,
  rightBars = 3
): SwingPoint[] {
  const swings: SwingPoint[] = [];
  if (bars.length < leftBars + rightBars + 1) return swings;

  for (let i = leftBars; i < bars.length - rightBars; i++) {
    let isHigh = true;
    let isLow = true;
    for (let j = i - leftBars; j <= i + rightBars; j++) {
      if (j === i) continue;
      if (bars[j].high >= bars[i].high) isHigh = false;
      if (bars[j].low <= bars[i].low) isLow = false;
    }
    if (isHigh) {
      swings.push({
        index: i,
        time: bars[i].time,
        openTime: bars[i].openTime,
        price: bars[i].high,
        type: 'HIGH',
      });
    }
    if (isLow) {
      swings.push({
        index: i,
        time: bars[i].time,
        openTime: bars[i].openTime,
        price: bars[i].low,
        type: 'LOW',
      });
    }
  }

  return swings.sort((a, b) => a.index - b.index);
}

export function evaluateSmcAndStructure(
  bars: IndicatorBarInput[],
  timeframe: TimeframeKey,
  d1Bars: Array<{ time: number; openTime: string; open: number; high: number; low: number; close: number }> = []
): SmcEvaluation {
  const evaluatedAt = bars[bars.length - 1]?.openTime ?? new Date().toISOString();
  const disclosure =
    'Structural price-action geometry derived from OHLC candles; does not reveal private institutional positions.';

  if (bars.length < 15) {
    return {
      timeframe,
      evaluatedAt,
      disclosure,
      internalTrend: 'NEUTRAL',
      externalTrend: 'NEUTRAL',
      swings: [],
      structureBreaks: [],
      orderBlocks: [],
      fvgs: [],
      liquidityEvents: [],
      keyLevels: [],
      premiumDiscount: null,
      fibLevels: [],
      displacementDetected: false,
      lastDisplacementDirection: 'NONE',
    };
  }

  const atrArr = calcAtr(bars, 14);
  const latestAtr = atrArr[atrArr.length - 1] ?? Math.max(0.5, bars[bars.length - 1].high - bars[bars.length - 1].low);
  const lastBar = bars[bars.length - 1];
  const lastTime = lastBar.time;

  // 1. Swing points (3-bar fractal) and larger external swings (6-bar)
  const swings = detectSwingPoints(bars, 3, 3);
  const externalSwings = detectSwingPoints(bars, 6, 6);

  // 2. BOS, CHoCH, MSS + Order Blocks (derived from confirmed breaks)
  const structureBreaks: StructureBreakEvent[] = [];
  const orderBlocks: SmcZoneBox[] = [];

  let activeHigh: SwingPoint | null = null;
  let activeLow: SwingPoint | null = null;
  let trend: 'BULLISH' | 'BEARISH' | 'NEUTRAL' = 'NEUTRAL';

  let swingCursor = 0;
  for (let i = 4; i < bars.length; i++) {
    // Only register swings whose right-hand confirmation bars have closed (index + 3 <= i)
    while (swingCursor < swings.length && swings[swingCursor].index + 3 <= i) {
      const sp = swings[swingCursor];
      if (sp.type === 'HIGH') activeHigh = sp;
      else activeLow = sp;
      swingCursor += 1;
    }

    const bar = bars[i];
    const barAtr = atrArr[i] ?? latestAtr;
    const body = Math.abs(bar.close - bar.open);
    const hasDisplacement = body >= barAtr * 1.45;

    if (activeHigh && bar.close > activeHigh.price) {
      const kind: StructureBreakEvent['kind'] =
        trend === 'BEARISH' ? (hasDisplacement ? 'MSS' : 'CHoCH') : 'BOS';
      structureBreaks.push({
        id: `sb-bull-${bar.time}`,
        kind,
        direction: 'BULLISH',
        timeframe,
        brokenSwingTime: activeHigh.time,
        brokenSwingPrice: activeHigh.price,
        breakTime: bar.time,
        breakOpenTime: bar.openTime,
        breakClosePrice: bar.close,
        hasDisplacement,
        invalidationCondition: `Close below ${activeLow ? activeLow.price.toFixed(2) : bar.low.toFixed(2)} invalidates bullish ${kind}`,
      });

      // Find last bearish candle between activeHigh and break bar -> Bullish Order Block
      for (let k = i - 1; k >= Math.max(0, activeHigh.index - 4); k--) {
        if (bars[k].close < bars[k].open) {
          orderBlocks.push({
            id: `ob-bull-${bars[k].time}`,
            kind: 'ORDER_BLOCK',
            direction: 'BULLISH',
            timeframe,
            startTime: bars[k].time,
            formationTime: bars[k].openTime,
            endTime: lastTime,
            high: bars[k].high,
            low: bars[k].low,
            status: 'ACTIVE',
            invalidationCondition: `M1/${timeframe} close below OB low (${bars[k].low.toFixed(2)}) turns zone into Bearish Breaker`,
          });
          break;
        }
      }

      trend = 'BULLISH';
      activeHigh = null; // Consumed
    } else if (activeLow && bar.close < activeLow.price) {
      const kind: StructureBreakEvent['kind'] =
        trend === 'BULLISH' ? (hasDisplacement ? 'MSS' : 'CHoCH') : 'BOS';
      structureBreaks.push({
        id: `sb-bear-${bar.time}`,
        kind,
        direction: 'BEARISH',
        timeframe,
        brokenSwingTime: activeLow.time,
        brokenSwingPrice: activeLow.price,
        breakTime: bar.time,
        breakOpenTime: bar.openTime,
        breakClosePrice: bar.close,
        hasDisplacement,
        invalidationCondition: `Close above ${activeHigh ? activeHigh.price.toFixed(2) : bar.high.toFixed(2)} invalidates bearish ${kind}`,
      });

      // Find last bullish candle -> Bearish Order Block
      for (let k = i - 1; k >= Math.max(0, activeLow.index - 4); k--) {
        if (bars[k].close > bars[k].open) {
          orderBlocks.push({
            id: `ob-bear-${bars[k].time}`,
            kind: 'ORDER_BLOCK',
            direction: 'BEARISH',
            timeframe,
            startTime: bars[k].time,
            formationTime: bars[k].openTime,
            endTime: lastTime,
            high: bars[k].high,
            low: bars[k].low,
            status: 'ACTIVE',
            invalidationCondition: `Close above OB high (${bars[k].high.toFixed(2)}) turns zone into Bullish Breaker`,
          });
          break;
        }
      }

      trend = 'BEARISH';
      activeLow = null; // Consumed
    }
  }

  // Evaluate Order Block mitigation & Breaker/Mitigation conversions forward
  const processedObs: SmcZoneBox[] = [];
  for (const ob of orderBlocks.slice(-16)) {
    const startIdx = bars.findIndex((b) => b.time === ob.startTime);
    let status: SmcZoneBox['status'] = 'ACTIVE';
    let kind: SmcZoneBox['kind'] = ob.kind;
    let direction = ob.direction;
    let endTime = lastTime;

    for (let j = Math.max(0, startIdx + 2); j < bars.length; j++) {
      const b = bars[j];
      if (ob.direction === 'BULLISH') {
        if (b.close < ob.low) {
          status = 'ACTIVE';
          kind = 'BREAKER_BLOCK';
          direction = 'BEARISH';
          endTime = lastTime;
          break;
        }
        if (b.low <= ob.high && b.close >= ob.low) {
          status = 'MITIGATED';
          kind = 'MITIGATION_BLOCK';
        }
      } else {
        if (b.close > ob.high) {
          status = 'ACTIVE';
          kind = 'BREAKER_BLOCK';
          direction = 'BULLISH';
          endTime = lastTime;
          break;
        }
        if (b.high >= ob.low && b.close <= ob.high) {
          status = 'MITIGATED';
          kind = 'MITIGATION_BLOCK';
        }
      }
    }

    processedObs.push({
      ...ob,
      kind,
      direction,
      status,
      endTime,
    });
  }

  // 3. Fair Value Gaps (FVG) & Inverse FVGs (IFVG)
  const fvgs: SmcZoneBox[] = [];
  const minGapSize = Math.max(0.05, latestAtr * 0.15);

  for (let i = 2; i < bars.length; i++) {
    const c1 = bars[i - 2];
    const c3 = bars[i];

    // Bullish FVG: c3.low > c1.high
    if (c3.low - c1.high >= minGapSize) {
      let status: SmcZoneBox['status'] = 'ACTIVE';
      let kind: SmcZoneBox['kind'] = 'FVG';
      let direction: SmcZoneBox['direction'] = 'BULLISH';
      let endTime = lastTime;

      for (let j = i + 1; j < bars.length; j++) {
        if (bars[j].close < c1.high) {
          kind = 'INVERSE_FVG';
          direction = 'BEARISH';
          status = 'ACTIVE';
          // Check if inverse FVG itself was later invalidated
          for (let k = j + 1; k < bars.length; k++) {
            if (bars[k].close > c3.low) {
              status = 'INVALIDATED';
              endTime = bars[k].time;
              break;
            }
          }
          break;
        }
        if (bars[j].low <= (c1.high + c3.low) / 2) {
          status = 'MITIGATED';
        }
      }

      if (status !== 'INVALIDATED') {
        fvgs.push({
          id: `fvg-bull-${c3.time}`,
          kind,
          direction,
          timeframe,
          startTime: c1.time,
          formationTime: c3.openTime,
          endTime,
          high: c3.low,
          low: c1.high,
          status,
          invalidationCondition:
            kind === 'FVG'
              ? `Full close below ${c1.high.toFixed(2)} converts to Bearish Inverse FVG`
              : `Close above ${c3.low.toFixed(2)} invalidates Bearish IFVG`,
        });
      }
    }

    // Bearish FVG: c3.high < c1.low
    if (c1.low - c3.high >= minGapSize) {
      let status: SmcZoneBox['status'] = 'ACTIVE';
      let kind: SmcZoneBox['kind'] = 'FVG';
      let direction: SmcZoneBox['direction'] = 'BEARISH';
      let endTime = lastTime;

      for (let j = i + 1; j < bars.length; j++) {
        if (bars[j].close > c1.low) {
          kind = 'INVERSE_FVG';
          direction = 'BULLISH';
          status = 'ACTIVE';
          for (let k = j + 1; k < bars.length; k++) {
            if (bars[k].close < c3.high) {
              status = 'INVALIDATED';
              endTime = bars[k].time;
              break;
            }
          }
          break;
        }
        if (bars[j].high >= (c3.high + c1.low) / 2) {
          status = 'MITIGATED';
        }
      }

      if (status !== 'INVALIDATED') {
        fvgs.push({
          id: `fvg-bear-${c3.time}`,
          kind,
          direction,
          timeframe,
          startTime: c1.time,
          formationTime: c3.openTime,
          endTime,
          high: c1.low,
          low: c3.high,
          status,
          invalidationCondition:
            kind === 'FVG'
              ? `Full close above ${c1.low.toFixed(2)} converts to Bullish Inverse FVG`
              : `Close below ${c3.high.toFixed(2)} invalidates Bullish IFVG`,
        });
      }
    }
  }

  // 4. Liquidity Pools (BSL / SSL), Equal Highs/Lows (EQH/EQL), Sweeps & Inducement
  const liquidityEvents: LiquidityEvent[] = [];
  const eqTolerance = Math.max(0.15, latestAtr * 0.25);

  const swingHighs = swings.filter((s) => s.type === 'HIGH');
  const swingLows = swings.filter((s) => s.type === 'LOW');

  // Equal Highs
  for (let i = 1; i < swingHighs.length; i++) {
    const prev = swingHighs[i - 1];
    const curr = swingHighs[i];
    if (Math.abs(curr.price - prev.price) <= eqTolerance) {
      const avg = (curr.price + prev.price) / 2;
      const swept = bars.slice(curr.index + 1).some((b) => b.high > avg);
      liquidityEvents.push({
        id: `eqh-${curr.time}`,
        kind: 'EQH',
        direction: 'BEARISH',
        timeframe,
        time: curr.time,
        formationTime: curr.openTime,
        price: avg,
        status: swept ? 'SWEPT' : 'ACTIVE',
        invalidationCondition: `Clean body close above ${avg.toFixed(2)} consumes EQH BSL`,
      });
    }
  }

  // Equal Lows
  for (let i = 1; i < swingLows.length; i++) {
    const prev = swingLows[i - 1];
    const curr = swingLows[i];
    if (Math.abs(curr.price - prev.price) <= eqTolerance) {
      const avg = (curr.price + prev.price) / 2;
      const swept = bars.slice(curr.index + 1).some((b) => b.low < avg);
      liquidityEvents.push({
        id: `eql-${curr.time}`,
        kind: 'EQL',
        direction: 'BULLISH',
        timeframe,
        time: curr.time,
        formationTime: curr.openTime,
        price: avg,
        status: swept ? 'SWEPT' : 'ACTIVE',
        invalidationCondition: `Clean body close below ${avg.toFixed(2)} consumes EQL SSL`,
      });
    }
  }

  // Liquidity Sweeps (wick pierces swing high/low and closes back inside)
  for (let i = Math.max(10, bars.length - 60); i < bars.length; i++) {
    const b = bars[i];
    const priorHigh = swingHighs
      .filter((s) => s.index + 3 <= i)
      .slice(-4)
      .find((s) => b.high > s.price && b.close < s.price);
    if (priorHigh) {
      liquidityEvents.push({
        id: `sweep-bsl-${b.time}`,
        kind: 'SWEEP',
        direction: 'BEARISH',
        timeframe,
        time: b.time,
        formationTime: b.openTime,
        price: b.high,
        sweptLevel: priorHigh.price,
        status: 'SWEPT',
        invalidationCondition: `Close above sweep wick (${b.high.toFixed(2)}) negates rejection`,
      });
    }

    const priorLow = swingLows
      .filter((s) => s.index + 3 <= i)
      .slice(-4)
      .find((s) => b.low < s.price && b.close > s.price);
    if (priorLow) {
      liquidityEvents.push({
        id: `sweep-ssl-${b.time}`,
        kind: 'SWEEP',
        direction: 'BULLISH',
        timeframe,
        time: b.time,
        formationTime: b.openTime,
        price: b.low,
        sweptLevel: priorLow.price,
        status: 'SWEPT',
        invalidationCondition: `Close below sweep wick (${b.low.toFixed(2)}) negates reclaim`,
      });
    }
  }

  // Nearest active BSL & SSL
  const latestHighPool = swingHighs.filter((s) => s.price > lastBar.close).slice(-1)[0];
  if (latestHighPool) {
    liquidityEvents.push({
      id: `bsl-${latestHighPool.time}`,
      kind: 'BSL',
      direction: 'NEUTRAL',
      timeframe,
      time: latestHighPool.time,
      formationTime: latestHighPool.openTime,
      price: latestHighPool.price,
      status: 'ACTIVE',
      invalidationCondition: `Triggered if price trades above ${latestHighPool.price.toFixed(2)}`,
    });
  }
  const latestLowPool = swingLows.filter((s) => s.price < lastBar.close).slice(-1)[0];
  if (latestLowPool) {
    liquidityEvents.push({
      id: `ssl-${latestLowPool.time}`,
      kind: 'SSL',
      direction: 'NEUTRAL',
      timeframe,
      time: latestLowPool.time,
      formationTime: latestLowPool.openTime,
      price: latestLowPool.price,
      status: 'ACTIVE',
      invalidationCondition: `Triggered if price trades below ${latestLowPool.price.toFixed(2)}`,
    });
  }

  // 5. External Trend, Premium/Discount, Fibonacci, Support/Resistance, PDH/PDL/PWH/PWL
  const extHighs = externalSwings.filter((s) => s.type === 'HIGH');
  const extLows = externalSwings.filter((s) => s.type === 'LOW');
  let externalTrend: 'BULLISH' | 'BEARISH' | 'NEUTRAL' = trend;
  if (extHighs.length >= 2 && extLows.length >= 2) {
    const h1 = extHighs[extHighs.length - 2].price;
    const h2 = extHighs[extHighs.length - 1].price;
    const l1 = extLows[extLows.length - 2].price;
    const l2 = extLows[extLows.length - 1].price;
    if (h2 > h1 && l2 > l1) externalTrend = 'BULLISH';
    else if (h2 < h1 && l2 < l1) externalTrend = 'BEARISH';
  }

  const dealingLookback = bars.slice(-Math.min(120, bars.length));
  const rangeHigh = Math.max(...dealingLookback.map((b) => b.high));
  const rangeLow = Math.min(...dealingLookback.map((b) => b.low));
  const span = Math.max(0.01, rangeHigh - rangeLow);
  const equilibrium = (rangeHigh + rangeLow) / 2;
  const currentPositionPct = ((lastBar.close - rangeLow) / span) * 100;
  const zone: PremiumDiscountZone['zone'] =
    currentPositionPct >= 55 ? 'PREMIUM' : currentPositionPct <= 45 ? 'DISCOUNT' : 'EQUILIBRIUM';

  const premiumDiscount: PremiumDiscountZone = {
    timeframe,
    rangeHigh,
    rangeLow,
    equilibrium,
    oteLow: rangeLow + span * 0.214,
    oteHigh: rangeLow + span * 0.382,
    currentPositionPct,
    zone,
    formationTime: evaluatedAt,
  };

  const fibLevels = [
    { ratio: '0.0%', price: rangeLow },
    { ratio: '23.6%', price: rangeLow + span * 0.236 },
    { ratio: '38.2%', price: rangeLow + span * 0.382 },
    { ratio: '50.0%', price: equilibrium },
    { ratio: '61.8%', price: rangeLow + span * 0.618 },
    { ratio: '78.6%', price: rangeLow + span * 0.786 },
    { ratio: '100.0%', price: rangeHigh },
  ];

  // Cluster swing highs/lows into Support & Resistance levels
  const keyLevels: KeyPriceLevel[] = [];
  const clusterTol = Math.max(0.3, latestAtr * 0.5);

  const clusterSwings = (pts: SwingPoint[], kind: 'RESISTANCE' | 'SUPPORT') => {
    const clusters: Array<{ sum: number; count: number; latestTime: string }> = [];
    for (const pt of pts) {
      const hit = clusters.find((c) => Math.abs(c.sum / c.count - pt.price) <= clusterTol);
      if (hit) {
        hit.sum += pt.price;
        hit.count += 1;
        hit.latestTime = pt.openTime;
      } else {
        clusters.push({ sum: pt.price, count: 1, latestTime: pt.openTime });
      }
    }
    return clusters
      .sort((a, b) => b.count - a.count)
      .slice(0, 2)
      .map((c, idx) => {
        const price = Number((c.sum / c.count).toFixed(2));
        return {
          id: `${kind.toLowerCase()}-${idx}-${price}`,
          label: `${kind === 'RESISTANCE' ? 'R' : 'S'}${idx + 1}`,
          kind,
          price,
          touches: c.count,
          timeframe,
          formationTime: c.latestTime,
          invalidationCondition:
            kind === 'RESISTANCE'
              ? `Confirmed close above ${price.toFixed(2)} flips R to Support`
              : `Confirmed close below ${price.toFixed(2)} flips S to Resistance`,
        } satisfies KeyPriceLevel;
      });
  };

  keyLevels.push(...clusterSwings(swingHighs.filter((s) => s.price >= lastBar.close * 0.995), 'RESISTANCE'));
  keyLevels.push(...clusterSwings(swingLows.filter((s) => s.price <= lastBar.close * 1.005), 'SUPPORT'));

  keyLevels.push({
    id: 'eq-50',
    label: 'EQ 50%',
    kind: 'EQUILIBRIUM',
    price: Number(equilibrium.toFixed(2)),
    touches: 1,
    timeframe,
    formationTime: evaluatedAt,
    invalidationCondition: 'Dynamic midpoint of active dealing range',
  });

  // PDH / PDL / PWH / PWL from D1 bars if provided
  if (d1Bars.length >= 2) {
    const prevDay = d1Bars[d1Bars.length - 2];
    keyLevels.push(
      {
        id: 'pdh',
        label: 'PDH',
        kind: 'PDH',
        price: prevDay.high,
        touches: 1,
        timeframe: 'D1',
        formationTime: prevDay.openTime,
        invalidationCondition: 'Resets at 00:00 UTC daily rollover',
      },
      {
        id: 'pdl',
        label: 'PDL',
        kind: 'PDL',
        price: prevDay.low,
        touches: 1,
        timeframe: 'D1',
        formationTime: prevDay.openTime,
        invalidationCondition: 'Resets at 00:00 UTC daily rollover',
      }
    );
  }
  if (d1Bars.length >= 8) {
    const prevWeek = d1Bars.slice(-8, -1);
    const pwh = Math.max(...prevWeek.map((d) => d.high));
    const pwl = Math.min(...prevWeek.map((d) => d.low));
    keyLevels.push(
      {
        id: 'pwh',
        label: 'PWH',
        kind: 'PWH',
        price: pwh,
        touches: 1,
        timeframe: 'D1',
        formationTime: prevWeek[prevWeek.length - 1].openTime,
        invalidationCondition: 'Resets on weekly boundary',
      },
      {
        id: 'pwl',
        label: 'PWL',
        kind: 'PWL',
        price: pwl,
        touches: 1,
        timeframe: 'D1',
        formationTime: prevWeek[prevWeek.length - 1].openTime,
        invalidationCondition: 'Resets on weekly boundary',
      }
    );
  }

  const lastBody = Math.abs(lastBar.close - lastBar.open);
  const displacementDetected = lastBody >= latestAtr * 1.45;
  const lastDisplacementDirection: SmcEvaluation['lastDisplacementDirection'] = displacementDetected
    ? lastBar.close >= lastBar.open
      ? 'BULLISH'
      : 'BEARISH'
    : 'NONE';

  return {
    timeframe,
    evaluatedAt,
    disclosure,
    internalTrend: trend,
    externalTrend,
    swings: swings.slice(-24),
    structureBreaks: structureBreaks.slice(-14),
    orderBlocks: processedObs.slice(-8),
    fvgs: fvgs.slice(-10),
    liquidityEvents: liquidityEvents.slice(-14),
    keyLevels,
    premiumDiscount,
    fibLevels,
    displacementDetected,
    lastDisplacementDirection,
  };
}
