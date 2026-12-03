import {
  CandlestickSeries,
  ColorType,
  CrosshairMode,
  HistogramSeries,
  LineSeries,
  LineStyle,
  createChart,
  createSeriesMarkers,
  type IChartApi,
  type IPriceLine,
  type ISeriesApi,
  type ISeriesMarkersPluginApi,
  type Logical,
  type LogicalRange,
  type SeriesMarker,
  type Time,
} from 'lightweight-charts';
import {
  AlertTriangle,
  Crosshair,
  Layers,
  Maximize2,
  Minimize2,
  RotateCcw,
  SlidersHorizontal,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Analysis200Evaluation, ChartAnnotationVisibility, SmcEvaluation } from '../shared/analysisTypes';
import type {
  IndicatorParams,
  IndicatorSeriesBundle,
  OscillatorPanelId,
  OverlayIndicatorId,
} from '../shared/indicatorTypes';
import {
  TIMEFRAME_MAP,
  type ConnectionHealth,
  type NormalizedCandle,
  type NormalizedTick,
  type TimeframeKey,
} from '../shared/marketTypes';
import type { SignalAuditRecord, SignalDecisionSnapshot } from '../shared/signalTypes';
import { formatClockTime, formatGoldPrice } from '../utils/marketFormat';
import { OscillatorSubChart } from './OscillatorSubChart';

interface GoldCandlestickChartProps {
  candles: NormalizedCandle[];
  tick: NormalizedTick | null;
  health: ConnectionHealth | null;
  timeframe: TimeframeKey;
  onSelectTimeframe: (tf: TimeframeKey) => void;
  isLoadingTimeframe: boolean;
  timeframeError: string | null;
  timeMode: 'local' | 'utc';
  showBidAskLines: boolean;
  onToggleBidAskLines: () => void;
  showTickVolume: boolean;
  onToggleTickVolume: () => void;
  isFullscreen: boolean;
  onToggleFullscreen: () => void;
  indicatorSeries: IndicatorSeriesBundle;
  indicatorParams: IndicatorParams;
  activeOverlays: Record<OverlayIndicatorId, boolean>;
  onToggleOverlay: (id: OverlayIndicatorId) => void;
  activeOscillators: Record<OscillatorPanelId, boolean>;
  onToggleOscillator: (id: OscillatorPanelId) => void;
  smc?: SmcEvaluation | null;
  analysis200?: Analysis200Evaluation | null;
  annotationVisibility: ChartAnnotationVisibility;
  onToggleAnnotation: (id: keyof ChartAnnotationVisibility) => void;
  activeSignal?: SignalDecisionSnapshot | null;
  signalHistory?: SignalAuditRecord[];
  heightClass?: string;
}

interface HoveredOhlc {
  time: string;
  open: number;
  high: number;
  low: number;
  close: number;
  tickVolume: number;
}

interface SvgBoxShape {
  id: string;
  x1: number;
  x2: number;
  y1: number;
  y2: number;
  fill: string;
  stroke: string;
  label: string;
  labelColor: string;
}

interface SvgRayShape {
  id: string;
  x1: number;
  x2: number;
  y: number;
  stroke: string;
  label: string;
}

function rangesEqual(a: LogicalRange | null, b: LogicalRange | null): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return Math.abs(a.from - b.from) < 0.05 && Math.abs(a.to - b.to) < 0.05;
}

const TIMEFRAMES: TimeframeKey[] = ['M1', 'M5', 'M15', 'M30', 'H1', 'H4', 'D1'];

const OVERLAY_META: Array<{ id: OverlayIndicatorId; label: string; color: string }> = [
  { id: 'ema9', label: 'EMA 9', color: '#38BDF8' },
  { id: 'ema20', label: 'EMA 20', color: '#E8C968' },
  { id: 'ema50', label: 'EMA 50', color: '#A78BFA' },
  { id: 'ema100', label: 'EMA 100', color: '#F472B6' },
  { id: 'ema200', label: 'EMA 200', color: '#FB923C' },
  { id: 'sma20', label: 'SMA 20', color: '#2DD4BF' },
  { id: 'sma50', label: 'SMA 50', color: '#818CF8' },
  { id: 'wma20', label: 'WMA 20', color: '#FBBF24' },
  { id: 'twap', label: 'TWAP', color: '#E5E7EB' },
  { id: 'supertrend', label: 'Supertrend', color: '#10B981' },
  { id: 'bollinger', label: 'Bollinger', color: '#60A5FA' },
  { id: 'keltner', label: 'Keltner', color: '#C084FC' },
  { id: 'donchian', label: 'Donchian', color: '#34D399' },
  { id: 'ichimoku', label: 'Ichimoku', color: '#F43F5E' },
  { id: 'psar', label: 'Parabolic SAR', color: '#FACC15' },
];

const OSCILLATOR_META: Array<{ id: OscillatorPanelId; label: string }> = [
  { id: 'rsi', label: 'RSI' },
  { id: 'macd', label: 'MACD' },
  { id: 'stochastic', label: 'Stochastic' },
  { id: 'adx', label: 'ADX / DMI' },
  { id: 'atr', label: 'ATR' },
  { id: 'choppiness', label: 'Choppiness' },
];

const ANNOTATION_META: Array<{
  id: keyof ChartAnnotationVisibility;
  label: string;
  color: string;
}> = [
  { id: 'signals', label: 'Entry Signals & SL/TP', color: '#10B981' },
  { id: 'structure', label: 'BOS / CHoCH / MSS', color: '#E8C968' },
  { id: 'fvg', label: 'FVG / IFVG Zones', color: '#10B981' },
  { id: 'orderBlocks', label: 'Order & Breaker Blocks', color: '#F59E0B' },
  { id: 'liquidity', label: 'Sweeps & EQH/EQL', color: '#38BDF8' },
  { id: 'supportResistance', label: 'Support & Resistance', color: '#F87171' },
  { id: 'pdhPdlEquilibrium', label: 'PDH / PDL / EQ 50%', color: '#A78BFA' },
];

export function GoldCandlestickChart({
  candles,
  tick,
  health,
  timeframe,
  onSelectTimeframe,
  isLoadingTimeframe,
  timeframeError,
  timeMode,
  showBidAskLines,
  onToggleBidAskLines,
  showTickVolume,
  onToggleTickVolume,
  isFullscreen,
  onToggleFullscreen,
  indicatorSeries,
  indicatorParams,
  activeOverlays,
  onToggleOverlay,
  activeOscillators,
  onToggleOscillator,
  smc = null,
  analysis200 = null,
  annotationVisibility,
  onToggleAnnotation,
  activeSignal = null,
  signalHistory = [],
  heightClass = 'h-[360px] sm:h-[420px] lg:h-[480px]',
}: GoldCandlestickChartProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const candleSeriesRef = useRef<ISeriesApi<'Candlestick'> | null>(null);
  const markersApiRef = useRef<ISeriesMarkersPluginApi<Time> | null>(null);
  const smcPriceLinesRef = useRef<IPriceLine[]>([]);
  const volumeSeriesRef = useRef<ISeriesApi<'Histogram'> | null>(null);
  const overlayLinesRef = useRef<Record<string, ISeriesApi<'Line'>>>({});
  const bidLineRef = useRef<IPriceLine | null>(null);
  const askLineRef = useRef<IPriceLine | null>(null);
  const isSyncingRangeRef = useRef(false);
  const ignoreRangeSyncUntilRef = useRef(0);

  const [magnetCrosshair, setMagnetCrosshair] = useState(true);
  const [showIndicatorDrawer, setShowIndicatorDrawer] = useState(false);
  const [hoveredBar, setHoveredBar] = useState<HoveredOhlc | null>(null);
  const [visibleRange, setVisibleRange] = useState<LogicalRange | null>(null);
  const [chartDims, setChartDims] = useState<{ width: number; height: number }>({ width: 0, height: 0 });
  const [svgShapes, setSvgShapes] = useState<{ boxes: SvgBoxShape[]; rays: SvgRayShape[] }>({
    boxes: [],
    rays: [],
  });
  const prevTimeframeRef = useRef<TimeframeKey>(timeframe);
  const initialFitDoneRef = useRef(false);

  const latestBar = candles[candles.length - 1] ?? null;

  const displayBar = useMemo<HoveredOhlc | null>(() => {
    if (hoveredBar) return hoveredBar;
    if (!latestBar) return null;
    return {
      time: latestBar.openTime,
      open: latestBar.open,
      high: latestBar.high,
      low: latestBar.low,
      close: latestBar.close,
      tickVolume: latestBar.tickVolume,
    };
  }, [hoveredBar, latestBar]);

  const [showSmcDrawer, setShowSmcDrawer] = useState(false);

  const analysisHitAction: 'BUY' | 'SELL' | 'WAIT' = useMemo(() => {
    if (!analysis200) return 'WAIT';
    if (analysis200.correlationAdjustedBias === 'BULLISH') return 'BUY';
    if (analysis200.correlationAdjustedBias === 'BEARISH') return 'SELL';
    return 'WAIT';
  }, [analysis200]);

  const signalAction: 'BUY' | 'SELL' | 'WAIT' | 'NO TRADE' = activeSignal?.decision ?? 'WAIT';

  const recentChartSignals = useMemo(
    () =>
      signalHistory
        .filter((r) => r.timeframe === timeframe && (r.decision === 'BUY' || r.decision === 'SELL'))
        .slice(0, 4),
    [signalHistory, timeframe]
  );

  const activeCount = useMemo(() => {
    const oCount = Object.values(activeOverlays).filter(Boolean).length;
    const pCount = Object.values(activeOscillators).filter(Boolean).length;
    return oCount + pCount;
  }, [activeOverlays, activeOscillators]);

  const activeAnnotationCount = useMemo(
    () => Object.values(annotationVisibility).filter(Boolean).length,
    [annotationVisibility]
  );

  // Create main chart + overlay line series once
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const chart = createChart(el, {
      layout: {
        background: { type: ColorType.Solid, color: '#090B0E' },
        textColor: '#9CA3AF',
        fontFamily: '"JetBrains Mono", monospace',
        fontSize: 11,
      },
      grid: {
        vertLines: { color: 'rgba(255, 255, 255, 0.04)' },
        horzLines: { color: 'rgba(255, 255, 255, 0.04)' },
      },
      crosshair: {
        mode: CrosshairMode.Magnet,
        vertLine: {
          color: 'rgba(212, 175, 55, 0.45)',
          width: 1,
          style: LineStyle.Dashed,
          labelBackgroundColor: '#1B170D',
        },
        horzLine: {
          color: 'rgba(212, 175, 55, 0.45)',
          width: 1,
          style: LineStyle.Dashed,
          labelBackgroundColor: '#1B170D',
        },
      },
      rightPriceScale: {
        borderColor: 'rgba(212, 175, 55, 0.18)',
        scaleMargins: { top: 0.08, bottom: 0.22 },
      },
      timeScale: {
        borderColor: 'rgba(212, 175, 55, 0.18)',
        timeVisible: true,
        secondsVisible: false,
        rightOffset: 6,
      },
      handleScroll: {
        mouseWheel: true,
        pressedMouseMove: true,
        horzTouchDrag: true,
        vertTouchDrag: true,
      },
      handleScale: {
        axisPressedMouseMove: true,
        mouseWheel: true,
        pinch: true,
      },
    });

    const candleSeries = chart.addSeries(CandlestickSeries, {
      upColor: '#10B981',
      downColor: '#EF4444',
      borderUpColor: '#10B981',
      borderDownColor: '#EF4444',
      wickUpColor: '#10B981',
      wickDownColor: '#EF4444',
      priceFormat: {
        type: 'price',
        precision: 2,
        minMove: 0.01,
      },
    });

    markersApiRef.current = createSeriesMarkers(candleSeries, []);

    const volumeSeries = chart.addSeries(HistogramSeries, {
      priceFormat: { type: 'volume' },
      priceScaleId: 'tickvol',
      lastValueVisible: false,
      priceLineVisible: false,
    });

    chart.priceScale('tickvol').applyOptions({
      scaleMargins: { top: 0.84, bottom: 0 },
    });

    const addOverlayLine = (
      color: string,
      lineWidth: 1 | 2 = 1,
      lineStyle: LineStyle = LineStyle.Solid
    ) =>
      chart.addSeries(LineSeries, {
        color,
        lineWidth,
        lineStyle,
        priceLineVisible: false,
        lastValueVisible: false,
        crosshairMarkerVisible: false,
        visible: false,
      });

    overlayLinesRef.current = {
      ema9: addOverlayLine('#38BDF8', 1),
      ema20: addOverlayLine('#E8C968', 2),
      ema50: addOverlayLine('#A78BFA', 1),
      ema100: addOverlayLine('#F472B6', 1),
      ema200: addOverlayLine('#FB923C', 2),
      sma20: addOverlayLine('#2DD4BF', 1),
      sma50: addOverlayLine('#818CF8', 1),
      wma20: addOverlayLine('#FBBF24', 1, LineStyle.Dashed),
      twap: addOverlayLine('#E5E7EB', 1, LineStyle.Dashed),
      supertrend: addOverlayLine('#10B981', 2),
      bbUpper: addOverlayLine('rgba(96, 165, 250, 0.85)', 1),
      bbMiddle: addOverlayLine('rgba(96, 165, 250, 0.5)', 1, LineStyle.Dotted),
      bbLower: addOverlayLine('rgba(96, 165, 250, 0.85)', 1),
      keltnerUpper: addOverlayLine('rgba(192, 132, 252, 0.8)', 1, LineStyle.Dashed),
      keltnerMiddle: addOverlayLine('rgba(192, 132, 252, 0.45)', 1, LineStyle.Dotted),
      keltnerLower: addOverlayLine('rgba(192, 132, 252, 0.8)', 1, LineStyle.Dashed),
      donchianUpper: addOverlayLine('rgba(52, 211, 153, 0.8)', 1),
      donchianMiddle: addOverlayLine('rgba(52, 211, 153, 0.4)', 1, LineStyle.Dotted),
      donchianLower: addOverlayLine('rgba(52, 211, 153, 0.8)', 1),
      ichimokuTenkan: addOverlayLine('#38BDF8', 1),
      ichimokuKijun: addOverlayLine('#F43F5E', 1),
      ichimokuSpanA: addOverlayLine('rgba(16, 185, 129, 0.55)', 1, LineStyle.Dashed),
      ichimokuSpanB: addOverlayLine('rgba(239, 68, 68, 0.55)', 1, LineStyle.Dashed),
      psar: addOverlayLine('#FACC15', 1, LineStyle.SparseDotted),
    };

    chart.timeScale().subscribeVisibleLogicalRangeChange((range) => {
      if (isSyncingRangeRef.current || performance.now() < ignoreRangeSyncUntilRef.current) return;
      setVisibleRange((prev) => (rangesEqual(prev, range) ? prev : range));
    });

    chartRef.current = chart;
    candleSeriesRef.current = candleSeries;
    volumeSeriesRef.current = volumeSeries;

    const resizeObserver = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const { width, height } = entry.contentRect;
        if (width > 0 && height > 0) {
          chart.applyOptions({ width, height });
          setChartDims((prev) =>
            prev.width === width && prev.height === height ? prev : { width, height }
          );
        }
      }
    });
    resizeObserver.observe(el);

    return () => {
      resizeObserver.disconnect();
      markersApiRef.current?.setMarkers([]);
      markersApiRef.current = null;
      smcPriceLinesRef.current = [];
      chart.remove();
      chartRef.current = null;
      candleSeriesRef.current = null;
      volumeSeriesRef.current = null;
      overlayLinesRef.current = {};
      bidLineRef.current = null;
      askLineRef.current = null;
    };
  }, []);

  // Update crosshair mode
  useEffect(() => {
    chartRef.current?.applyOptions({
      crosshair: {
        mode: magnetCrosshair ? CrosshairMode.Magnet : CrosshairMode.Normal,
      },
    });
  }, [magnetCrosshair]);

  // Update volume visibility
  useEffect(() => {
    volumeSeriesRef.current?.applyOptions({ visible: showTickVolume });
    chartRef.current?.priceScale('right').applyOptions({
      scaleMargins: { top: 0.08, bottom: showTickVolume ? 0.22 : 0.08 },
    });
  }, [showTickVolume]);

  // Subscribe to crosshair hover
  useEffect(() => {
    const chart = chartRef.current;
    const candleSeries = candleSeriesRef.current;
    const volumeSeries = volumeSeriesRef.current;
    if (!chart || !candleSeries || !volumeSeries) return;

    const handler = (param: { time?: Time; seriesData: Map<unknown, unknown> }) => {
      if (!param.time) {
        setHoveredBar(null);
        return;
      }
      const cData = param.seriesData.get(candleSeries) as
        | { open: number; high: number; low: number; close: number }
        | undefined;
      const vData = param.seriesData.get(volumeSeries) as { value: number } | undefined;

      if (!cData) {
        setHoveredBar(null);
        return;
      }
      const timeSec = typeof param.time === 'number' ? param.time : Number(param.time);
      setHoveredBar({
        time: new Date(timeSec * 1000).toISOString(),
        open: cData.open,
        high: cData.high,
        low: cData.low,
        close: cData.close,
        tickVolume: vData?.value ?? 0,
      });
    };

    chart.subscribeCrosshairMove(handler);
    return () => {
      chart.unsubscribeCrosshairMove(handler);
    };
  }, []);

  // Sync candle and tickVolume data
  useEffect(() => {
    const candleSeries = candleSeriesRef.current;
    const volumeSeries = volumeSeriesRef.current;
    const chart = chartRef.current;
    if (!candleSeries || !volumeSeries || !chart || candles.length === 0) return;

    const candleData = candles.map((c) => ({
      time: c.time as Time,
      open: c.open,
      high: c.high,
      low: c.low,
      close: c.close,
    }));

    const volumeData = candles.map((c) => ({
      time: c.time as Time,
      value: c.tickVolume,
      color: c.close >= c.open ? 'rgba(16, 185, 129, 0.35)' : 'rgba(239, 68, 68, 0.35)',
    }));

    candleSeries.setData(candleData);
    volumeSeries.setData(volumeData);

    const timeframeChanged = prevTimeframeRef.current !== timeframe;
    if (!initialFitDoneRef.current || timeframeChanged) {
      const visibleCount = Math.min(90, candleData.length);
      const nextRange: LogicalRange = {
        from: Math.max(0, candleData.length - visibleCount) as Logical,
        to: (candleData.length + 4) as Logical,
      };
      chart.timeScale().setVisibleLogicalRange(nextRange);
      setVisibleRange((prev) => (rangesEqual(prev, nextRange) ? prev : nextRange));
      initialFitDoneRef.current = true;
      prevTimeframeRef.current = timeframe;
    }
  }, [candles, timeframe]);

  // Sync overlay indicator data and visibility
  useEffect(() => {
    const lines = overlayLinesRef.current;
    const mapTime = (pts: Array<{ time: number; value: number; color?: string }>) =>
      pts.map((pt) =>
        pt.color
          ? { time: pt.time as Time, value: pt.value, color: pt.color }
          : { time: pt.time as Time, value: pt.value }
      );

    const setLine = (key: string, visible: boolean, pts: Array<{ time: number; value: number; color?: string }>) => {
      const s = lines[key];
      if (!s) return;
      s.applyOptions({ visible });
      if (visible) {
        s.setData(mapTime(pts));
      }
    };

    setLine('ema9', activeOverlays.ema9, indicatorSeries.ema9);
    setLine('ema20', activeOverlays.ema20, indicatorSeries.ema20);
    setLine('ema50', activeOverlays.ema50, indicatorSeries.ema50);
    setLine('ema100', activeOverlays.ema100, indicatorSeries.ema100);
    setLine('ema200', activeOverlays.ema200, indicatorSeries.ema200);
    setLine('sma20', activeOverlays.sma20, indicatorSeries.sma20);
    setLine('sma50', activeOverlays.sma50, indicatorSeries.sma50);
    setLine('wma20', activeOverlays.wma20, indicatorSeries.wma20);
    setLine('twap', activeOverlays.twap, indicatorSeries.twap);
    setLine('supertrend', activeOverlays.supertrend, indicatorSeries.supertrend);

    setLine('bbUpper', activeOverlays.bollinger, indicatorSeries.bbUpper);
    setLine('bbMiddle', activeOverlays.bollinger, indicatorSeries.bbMiddle);
    setLine('bbLower', activeOverlays.bollinger, indicatorSeries.bbLower);

    setLine('keltnerUpper', activeOverlays.keltner, indicatorSeries.keltnerUpper);
    setLine('keltnerMiddle', activeOverlays.keltner, indicatorSeries.keltnerMiddle);
    setLine('keltnerLower', activeOverlays.keltner, indicatorSeries.keltnerLower);

    setLine('donchianUpper', activeOverlays.donchian, indicatorSeries.donchianUpper);
    setLine('donchianMiddle', activeOverlays.donchian, indicatorSeries.donchianMiddle);
    setLine('donchianLower', activeOverlays.donchian, indicatorSeries.donchianLower);

    setLine('ichimokuTenkan', activeOverlays.ichimoku, indicatorSeries.ichimokuTenkan);
    setLine('ichimokuKijun', activeOverlays.ichimoku, indicatorSeries.ichimokuKijun);
    setLine('ichimokuSpanA', activeOverlays.ichimoku, indicatorSeries.ichimokuSpanA);
    setLine('ichimokuSpanB', activeOverlays.ichimoku, indicatorSeries.ichimokuSpanB);

    setLine('psar', activeOverlays.psar, indicatorSeries.psar);
  }, [indicatorSeries, activeOverlays]);

  // Update Bid / Ask price lines
  useEffect(() => {
    const candleSeries = candleSeriesRef.current;
    if (!candleSeries) return;

    if (bidLineRef.current) {
      candleSeries.removePriceLine(bidLineRef.current);
      bidLineRef.current = null;
    }
    if (askLineRef.current) {
      candleSeries.removePriceLine(askLineRef.current);
      askLineRef.current = null;
    }

    if (showBidAskLines && tick) {
      bidLineRef.current = candleSeries.createPriceLine({
        price: tick.bid,
        color: '#10B981',
        lineWidth: 1,
        lineStyle: LineStyle.Dashed,
        axisLabelVisible: true,
        title: 'BID',
      });
      askLineRef.current = candleSeries.createPriceLine({
        price: tick.ask,
        color: '#EF4444',
        lineWidth: 1,
        lineStyle: LineStyle.Dashed,
        axisLabelVisible: true,
        title: 'ASK',
      });
    }
  }, [tick, showBidAskLines]);

  // Sync SMC markers (BOS/CHoCH/MSS & Liquidity Sweeps), confirmed signal markers, and ENTRY/SL/TP/key price lines
  useEffect(() => {
    const candleSeries = candleSeriesRef.current;
    const markersApi = markersApiRef.current;
    if (!candleSeries) return;

    for (const line of smcPriceLinesRef.current) {
      try {
        candleSeries.removePriceLine(line);
      } catch {
        // Ignore already removed lines
      }
    }
    smcPriceLinesRef.current = [];

    const markers: SeriesMarker<Time>[] = [];
    if (smc && annotationVisibility.structure) {
      for (const sb of smc.structureBreaks.slice(-8)) {
        const isBull = sb.direction === 'BULLISH';
        markers.push({
          time: sb.breakTime as Time,
          position: isBull ? 'belowBar' : 'aboveBar',
          color: sb.kind === 'BOS' ? (isBull ? '#10B981' : '#EF4444') : '#E8C968',
          shape: isBull ? 'arrowUp' : 'arrowDown',
          text: sb.kind,
        });
      }
    }

    if (smc && annotationVisibility.liquidity) {
      const sweeps = smc.liquidityEvents.filter((e) => e.kind === 'SWEEP').slice(-5);
      for (const sw of sweeps) {
        const isBull = sw.direction === 'BULLISH';
        markers.push({
          time: sw.time as Time,
          position: isBull ? 'belowBar' : 'aboveBar',
          color: '#38BDF8',
          shape: 'circle',
          text: 'SWEEP',
        });
      }
    }

    if (annotationVisibility.signals) {
      const seenSignalBars = new Set<number>();
      const entryRecords = signalHistory
        .filter(
          (r) =>
            r.timeframe === timeframe &&
            (r.decision === 'BUY' || r.decision === 'SELL') &&
            r.entryPrice !== null
        )
        .slice(0, 15);

      for (const rec of entryRecords) {
        seenSignalBars.add(rec.barTime);
        const isBuy = rec.decision === 'BUY';
        markers.push({
          time: rec.barTime as Time,
          position: isBuy ? 'belowBar' : 'aboveBar',
          color: isBuy ? '#10B981' : '#EF4444',
          shape: isBuy ? 'arrowUp' : 'arrowDown',
          text: `${rec.decision} ${rec.entryPrice!.toFixed(2)}`,
        });
      }

      if (
        activeSignal &&
        activeSignal.timeframe === timeframe &&
        (activeSignal.decision === 'BUY' || activeSignal.decision === 'SELL') &&
        activeSignal.entryPrice !== null &&
        !seenSignalBars.has(activeSignal.barTime)
      ) {
        const isBuy = activeSignal.decision === 'BUY';
        markers.push({
          time: activeSignal.barTime as Time,
          position: isBuy ? 'belowBar' : 'aboveBar',
          color: isBuy ? '#10B981' : '#EF4444',
          shape: isBuy ? 'arrowUp' : 'arrowDown',
          text: `${activeSignal.decision} NOW ${activeSignal.entryPrice.toFixed(2)}`,
        });
        seenSignalBars.add(activeSignal.barTime);
      }

      const lastCandle = candles[candles.length - 1];
      if (
        lastCandle &&
        analysis200 &&
        (analysis200.correlationAdjustedBias === 'BULLISH' ||
          analysis200.correlationAdjustedBias === 'BEARISH') &&
        !seenSignalBars.has(lastCandle.time)
      ) {
        const isBull = analysis200.correlationAdjustedBias === 'BULLISH';
        markers.push({
          time: lastCandle.time as Time,
          position: isBull ? 'belowBar' : 'aboveBar',
          color: isBull ? '#34D399' : '#F87171',
          shape: isBull ? 'arrowUp' : 'arrowDown',
          text: `ANALYSIS: ${isBull ? 'BUY' : 'SELL'}`,
        });
      }
    }

    markers.sort((a, b) => Number(a.time) - Number(b.time));
    markersApi?.setMarkers(markers);

    const addLine = (
      price: number,
      color: string,
      title: string,
      lineStyle: LineStyle = LineStyle.Dotted,
      lineWidth: 1 | 2 = 1
    ) => {
      const pl = candleSeries.createPriceLine({
        price,
        color,
        lineWidth,
        lineStyle,
        axisLabelVisible: true,
        title,
      });
      smcPriceLinesRef.current.push(pl);
    };

    if (annotationVisibility.signals) {
      const activePlan =
        activeSignal &&
        activeSignal.timeframe === timeframe &&
        (activeSignal.decision === 'BUY' || activeSignal.decision === 'SELL') &&
        activeSignal.entryPrice !== null
          ? activeSignal
          : signalHistory.find(
              (r) =>
                r.timeframe === timeframe &&
                (r.decision === 'BUY' || r.decision === 'SELL') &&
                r.outcome === 'OPEN' &&
                r.entryPrice !== null
            ) ?? null;

      if (activePlan && activePlan.entryPrice !== null) {
        addLine(activePlan.entryPrice, '#E8C968', `ENTRY ${activePlan.decision}`, LineStyle.Solid, 2);
        if (activePlan.stopLoss !== null) {
          addLine(activePlan.stopLoss, '#EF4444', 'SL', LineStyle.Dashed, 1);
        }
        if (activePlan.tp1 !== null) {
          addLine(activePlan.tp1, '#10B981', 'TP1', LineStyle.Dashed, 1);
        }
        if (activePlan.tp2 !== null) {
          addLine(activePlan.tp2, '#10B981', 'TP2', LineStyle.Dotted, 1);
        }
        if (activePlan.tp3 !== null) {
          addLine(activePlan.tp3, '#34D399', 'TP3', LineStyle.Dotted, 1);
        }
      }
    }

    if (smc && annotationVisibility.supportResistance) {
      const resLevels = smc.keyLevels.filter((k) => k.kind === 'RESISTANCE').slice(0, 2);
      const supLevels = smc.keyLevels.filter((k) => k.kind === 'SUPPORT').slice(0, 2);
      for (const lvl of resLevels) {
        addLine(lvl.price, 'rgba(248, 113, 113, 0.85)', lvl.label, LineStyle.Solid);
      }
      for (const lvl of supLevels) {
        addLine(lvl.price, 'rgba(52, 211, 153, 0.85)', lvl.label, LineStyle.Solid);
      }
    }

    if (smc && annotationVisibility.liquidity) {
      const bsl = smc.liquidityEvents.find((e) => e.kind === 'BSL' && e.status === 'ACTIVE');
      const ssl = smc.liquidityEvents.find((e) => e.kind === 'SSL' && e.status === 'ACTIVE');
      const eqh = smc.liquidityEvents.find((e) => e.kind === 'EQH' && e.status === 'ACTIVE');
      const eql = smc.liquidityEvents.find((e) => e.kind === 'EQL' && e.status === 'ACTIVE');
      if (bsl) addLine(bsl.price, 'rgba(56, 189, 248, 0.75)', 'BSL', LineStyle.Dotted);
      if (ssl) addLine(ssl.price, 'rgba(56, 189, 248, 0.75)', 'SSL', LineStyle.Dotted);
      if (eqh) addLine(eqh.price, 'rgba(245, 158, 11, 0.8)', 'EQH', LineStyle.Dashed);
      if (eql) addLine(eql.price, 'rgba(245, 158, 11, 0.8)', 'EQL', LineStyle.Dashed);
    }

    if (smc && annotationVisibility.pdhPdlEquilibrium) {
      for (const lvl of smc.keyLevels) {
        if (lvl.kind === 'PDH' || lvl.kind === 'PDL') {
          addLine(lvl.price, 'rgba(167, 139, 250, 0.85)', lvl.label, LineStyle.Dashed);
        } else if (lvl.kind === 'EQUILIBRIUM') {
          addLine(lvl.price, 'rgba(212, 175, 55, 0.7)', 'EQ 50%', LineStyle.Dotted);
        }
      }
    }
  }, [smc, analysis200, candles, annotationVisibility, activeSignal, signalHistory, timeframe]);

  // Synchronize SVG overlay coordinates for FVG, Order Block rectangles, and BOS/CHoCH break rays
  useEffect(() => {
    const chart = chartRef.current;
    const candleSeries = candleSeriesRef.current;
    if (!chart || !candleSeries || !smc || candles.length === 0) {
      setSvgShapes((prev) => (prev.boxes.length === 0 && prev.rays.length === 0 ? prev : { boxes: [], rays: [] }));
      return;
    }

    const priceScaleWidth = chart.priceScale('right').width();
    const containerW = chartDims.width || containerRef.current?.clientWidth || 0;
    const containerH = chartDims.height || containerRef.current?.clientHeight || 0;
    const plotRight = Math.max(40, containerW - priceScaleWidth);
    const firstTime = candles[0].time;
    const lastTime = candles[candles.length - 1].time;

    const resolveX = (timeSec: number, clampEnd = false): number | null => {
      const direct = chart.timeScale().timeToCoordinate(timeSec as Time);
      if (direct !== null) return Math.min(plotRight, Math.max(0, direct));
      if (timeSec <= firstTime) return 0;
      if (timeSec >= lastTime) return plotRight;

      let closestIdx = -1;
      for (let i = 0; i < candles.length; i++) {
        if (candles[i].time >= timeSec) {
          closestIdx = i;
          break;
        }
      }
      if (closestIdx >= 0) {
        const lx = chart.timeScale().logicalToCoordinate(closestIdx as Logical);
        if (lx !== null) return Math.min(plotRight, Math.max(0, lx));
      }
      return clampEnd ? plotRight : null;
    };

    const boxes: SvgBoxShape[] = [];
    const rays: SvgRayShape[] = [];

    if (annotationVisibility.fvg) {
      const activeFvgs = smc.fvgs.filter((z) => z.status !== 'INVALIDATED').slice(-6);
      for (const z of activeFvgs) {
        const x1 = resolveX(z.startTime);
        const x2 = resolveX(z.endTime, true);
        const y1 = candleSeries.priceToCoordinate(z.high);
        const y2 = candleSeries.priceToCoordinate(z.low);
        if (x1 === null || x2 === null || y1 === null || y2 === null) continue;
        if (x2 <= 2 || x1 >= plotRight - 2) continue;
        const isBull = z.direction === 'BULLISH';
        const isInverse = z.kind === 'INVERSE_FVG';
        boxes.push({
          id: z.id,
          x1: Math.min(x1, x2),
          x2: Math.max(x1 + 12, x2),
          y1: Math.min(y1, y2),
          y2: Math.max(y1, y2),
          fill: isBull ? 'rgba(16, 185, 129, 0.13)' : 'rgba(239, 68, 68, 0.13)',
          stroke: isBull ? 'rgba(16, 185, 129, 0.65)' : 'rgba(239, 68, 68, 0.65)',
          label: isInverse ? 'IFVG' : 'FVG',
          labelColor: isBull ? '#6EE7B7' : '#FCA5A5',
        });
      }
    }

    if (annotationVisibility.orderBlocks) {
      const activeObs = smc.orderBlocks.filter((z) => z.status !== 'INVALIDATED').slice(-4);
      for (const z of activeObs) {
        const x1 = resolveX(z.startTime);
        const x2 = resolveX(z.endTime, true);
        const y1 = candleSeries.priceToCoordinate(z.high);
        const y2 = candleSeries.priceToCoordinate(z.low);
        if (x1 === null || x2 === null || y1 === null || y2 === null) continue;
        if (x2 <= 2 || x1 >= plotRight - 2) continue;
        const isBreaker = z.kind === 'BREAKER_BLOCK';
        const isBull = z.direction === 'BULLISH';
        boxes.push({
          id: z.id,
          x1: Math.min(x1, x2),
          x2: Math.max(x1 + 16, x2),
          y1: Math.min(y1, y2),
          y2: Math.max(y1, y2),
          fill: isBreaker
            ? 'rgba(167, 139, 250, 0.14)'
            : isBull
              ? 'rgba(212, 175, 55, 0.15)'
              : 'rgba(244, 63, 94, 0.13)',
          stroke: isBreaker
            ? 'rgba(167, 139, 250, 0.75)'
            : isBull
              ? 'rgba(212, 175, 55, 0.8)'
              : 'rgba(244, 63, 94, 0.7)',
          label: isBreaker ? 'BRK' : z.kind === 'MITIGATION_BLOCK' ? 'MIT' : 'OB',
          labelColor: isBreaker ? '#DDD6FE' : isBull ? '#F5E096' : '#FDA4AF',
        });
      }
    }

    if (annotationVisibility.structure) {
      for (const sb of smc.structureBreaks.slice(-5)) {
        const x1 = resolveX(sb.brokenSwingTime);
        const x2 = resolveX(sb.breakTime, true);
        const y = candleSeries.priceToCoordinate(sb.brokenSwingPrice);
        if (x1 === null || x2 === null || y === null) continue;
        if (y < 0 || y > containerH) continue;
        rays.push({
          id: sb.id,
          x1: Math.min(x1, x2),
          x2: Math.max(x1 + 12, x2),
          y,
          stroke:
            sb.kind === 'BOS'
              ? sb.direction === 'BULLISH'
                ? '#10B981'
                : '#EF4444'
              : '#E8C968',
          label: sb.kind,
        });
      }
    }

    setSvgShapes({ boxes, rays });
  }, [candles, smc, annotationVisibility, visibleRange, chartDims]);

  const handleOscillatorRangeChange = useCallback((range: LogicalRange | null) => {
    if (!range || !chartRef.current) return;
    isSyncingRangeRef.current = true;
    ignoreRangeSyncUntilRef.current = performance.now() + 150;
    try {
      chartRef.current.timeScale().setVisibleLogicalRange(range);
      setVisibleRange((prev) => (rangesEqual(prev, range) ? prev : range));
    } catch {
      // Ignore transient range mismatches
    } finally {
      requestAnimationFrame(() => {
        isSyncingRangeRef.current = false;
      });
    }
  }, []);

  const handleFitContent = () => {
    const chart = chartRef.current;
    if (!chart || candles.length === 0) return;
    const visibleCount = Math.min(90, candles.length);
    const nextRange: LogicalRange = {
      from: Math.max(0, candles.length - visibleCount) as Logical,
      to: (candles.length + 4) as Logical,
    };
    chart.timeScale().setVisibleLogicalRange(nextRange);
    setVisibleRange((prev) => (rangesEqual(prev, nextRange) ? prev : nextRange));
  };

  const isDegraded =
    health?.status === 'STALE' ||
    health?.status === 'DISCONNECTED' ||
    health?.status === 'MARKET_CLOSED';

  const isUpBar = displayBar ? displayBar.close >= displayBar.open : true;

  const enabledOscillators = OSCILLATOR_META.filter((o) => activeOscillators[o.id]);

  return (
    <section
      className={`flex flex-col border gold-hairline bg-[#0D0F14] rounded-lg overflow-hidden ${
        isFullscreen ? 'fixed inset-2 z-50 shadow-2xl overflow-y-auto' : ''
      }`}
      aria-label="XAUUSD Candlestick Chart"
    >
      {/* Chart Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 border-b border-white/8 bg-[#10131A]">
        {/* Timeframe Selector */}
        <div className="flex items-center gap-1 overflow-x-auto no-scrollbar" role="tablist" aria-label="Chart timeframes">
          {TIMEFRAMES.map((tf) => {
            const active = timeframe === tf;
            return (
              <button
                key={tf}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => onSelectTimeframe(tf)}
                className={`px-2.5 py-1.5 min-h-[36px] text-xs font-tabular font-semibold rounded border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  active
                    ? 'gold-active-tab'
                    : 'border-transparent text-neutral-400 hover:text-neutral-100 hover:bg-white/5'
                }`}
              >
                {tf}
              </button>
            );
          })}
        </div>

        {/* Chart Controls */}
        <div className="flex items-center gap-1.5 shrink-0 flex-wrap">
          <button
            type="button"
            onClick={() => {
              setShowIndicatorDrawer((v) => !v);
              setShowSmcDrawer(false);
            }}
            className={`px-2.5 py-1.5 min-h-[36px] text-xs rounded border transition-colors flex items-center gap-1.5 whitespace-nowrap cursor-pointer ${
              showIndicatorDrawer || activeCount > 0
                ? 'border-[#D4AF37]/50 bg-[#D4AF37]/12 text-[#F5E096]'
                : 'border-white/10 text-neutral-400 hover:text-neutral-200'
            }`}
            title="Toggle Indicator Overlays and Oscillators"
          >
            <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Indicators ({activeCount})</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setShowSmcDrawer((v) => !v);
              setShowIndicatorDrawer(false);
            }}
            className={`px-2.5 py-1.5 min-h-[36px] text-xs rounded border transition-colors flex items-center gap-1.5 whitespace-nowrap cursor-pointer ${
              showSmcDrawer || activeAnnotationCount > 0
                ? 'border-[#D4AF37]/50 bg-[#D4AF37]/12 text-[#F5E096]'
                : 'border-white/10 text-neutral-400 hover:text-neutral-200'
            }`}
            title="Toggle SMC, Liquidity & Key S/R Chart Annotations"
          >
            <Layers className="h-3.5 w-3.5" aria-hidden="true" />
            <span>SMC / S&amp;R ({activeAnnotationCount})</span>
          </button>

          <button
            type="button"
            onClick={() => setMagnetCrosshair((v) => !v)}
            className={`px-2.5 py-1.5 min-h-[36px] text-xs rounded border transition-colors flex items-center gap-1.5 whitespace-nowrap cursor-pointer ${
              magnetCrosshair
                ? 'border-[#D4AF37]/40 bg-[#D4AF37]/10 text-[#F5E096]'
                : 'border-white/10 text-neutral-400 hover:text-neutral-200'
            }`}
            title="Toggle Magnet Crosshair"
          >
            <Crosshair className="h-3.5 w-3.5" aria-hidden="true" />
            <span className="hidden md:inline">Magnet</span>
          </button>

          <button
            type="button"
            onClick={onToggleBidAskLines}
            className={`px-2.5 py-1.5 min-h-[36px] text-xs rounded border transition-colors whitespace-nowrap cursor-pointer ${
              showBidAskLines
                ? 'border-[#D4AF37]/40 bg-[#D4AF37]/10 text-[#F5E096]'
                : 'border-white/10 text-neutral-400 hover:text-neutral-200'
            }`}
          >
            Bid/Ask
          </button>

          <button
            type="button"
            onClick={onToggleTickVolume}
            className={`px-2.5 py-1.5 min-h-[36px] text-xs rounded border transition-colors whitespace-nowrap cursor-pointer ${
              showTickVolume
                ? 'border-[#D4AF37]/40 bg-[#D4AF37]/10 text-[#F5E096]'
                : 'border-white/10 text-neutral-400 hover:text-neutral-200'
            }`}
          >
            Tick Vol
          </button>

          <button
            type="button"
            onClick={handleFitContent}
            className="p-2 min-h-[36px] min-w-[36px] rounded border border-white/10 text-neutral-400 hover:text-neutral-100 hover:bg-white/5 transition-colors flex items-center justify-center cursor-pointer"
            title="Reset Chart Zoom"
            aria-label="Reset Chart Zoom"
          >
            <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
          </button>

          <button
            type="button"
            onClick={onToggleFullscreen}
            className="p-2 min-h-[36px] min-w-[36px] rounded border border-white/10 text-neutral-400 hover:text-[#F5E096] hover:border-[#D4AF37]/40 transition-colors flex items-center justify-center cursor-pointer"
            title={isFullscreen ? 'Exit Full Screen' : 'Full Screen Chart'}
            aria-label={isFullscreen ? 'Exit Full Screen' : 'Full Screen Chart'}
          >
            {isFullscreen ? (
              <Minimize2 className="h-3.5 w-3.5" aria-hidden="true" />
            ) : (
              <Maximize2 className="h-3.5 w-3.5" aria-hidden="true" />
            )}
          </button>
        </div>
      </div>

      {/* Collapsible Indicator Overlay & Oscillator Drawer */}
      {showIndicatorDrawer && (
        <div className="px-3 py-2.5 border-b border-white/8 bg-[#0A0C10] space-y-2.5">
          <div>
            <div className="text-[11px] font-medium text-neutral-400 mb-1.5">
              Price Overlays
            </div>
            <div className="flex flex-wrap gap-1.5">
              {OVERLAY_META.map((ov) => {
                const active = activeOverlays[ov.id];
                return (
                  <button
                    key={ov.id}
                    type="button"
                    onClick={() => onToggleOverlay(ov.id)}
                    className={`px-2.5 py-1 min-h-[32px] text-[11px] rounded border flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap ${
                      active
                        ? 'border-[#D4AF37]/50 bg-[#D4AF37]/12 text-[#F5E096]'
                        : 'border-white/10 text-neutral-400 hover:text-neutral-200'
                    }`}
                  >
                    <span
                      className="inline-block h-2 w-2 rounded-xs"
                      style={{ backgroundColor: ov.color }}
                      aria-hidden="true"
                    />
                    <span>{ov.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="pt-2 border-t border-white/6">
            <div className="text-[11px] font-medium text-neutral-400 mb-1.5">
              Oscillator & Volatility Panels
            </div>
            <div className="flex flex-wrap gap-1.5">
              {OSCILLATOR_META.map((osc) => {
                const active = activeOscillators[osc.id];
                return (
                  <button
                    key={osc.id}
                    type="button"
                    onClick={() => onToggleOscillator(osc.id)}
                    className={`px-2.5 py-1 min-h-[32px] text-[11px] rounded border transition-colors cursor-pointer whitespace-nowrap ${
                      active
                        ? 'border-[#10B981]/50 bg-[#10B981]/12 text-[#A7F3D0]'
                        : 'border-white/10 text-neutral-400 hover:text-neutral-200'
                    }`}
                  >
                    {osc.label}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* Collapsible SMC & S/R Annotation Layer Drawer */}
      {showSmcDrawer && (
        <div className="px-3 py-2.5 border-b border-white/8 bg-[#0A0C10] space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-[11px] font-medium text-neutral-400">
              Chart Structure, Liquidity &amp; Key Level Annotations ({timeframe})
            </div>
            {smc && (
              <div className="text-[11px] font-tabular text-neutral-400">
                Internal:{' '}
                <span
                  className={
                    smc.internalTrend === 'BULLISH'
                      ? 'text-[#10B981] font-semibold'
                      : smc.internalTrend === 'BEARISH'
                        ? 'text-[#EF4444] font-semibold'
                        : 'text-neutral-200'
                  }
                >
                  {smc.internalTrend}
                </span>{' '}
                · {smc.fvgs.filter((f) => f.status === 'ACTIVE').length} active FVGs ·{' '}
                {smc.orderBlocks.filter((o) => o.status === 'ACTIVE').length} active OBs
              </div>
            )}
          </div>
          <div className="flex flex-wrap gap-1.5">
            {ANNOTATION_META.map((item) => {
              const active = annotationVisibility[item.id];
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onToggleAnnotation(item.id)}
                  className={`px-2.5 py-1 min-h-[32px] text-[11px] rounded border flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap ${
                    active
                      ? 'border-[#D4AF37]/50 bg-[#D4AF37]/12 text-[#F5E096]'
                      : 'border-white/10 text-neutral-400 hover:text-neutral-200'
                  }`}
                >
                  <span
                    className="inline-block h-2 w-2 rounded-xs"
                    style={{ backgroundColor: item.color }}
                    aria-hidden="true"
                  />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Warning banner when feed is degraded */}
      {isDegraded && health && (
        <div className="flex items-center justify-between gap-3 px-3 py-1.5 bg-[#EF4444]/12 border-b border-[#EF4444]/30 text-xs">
          <div className="flex items-center gap-2 text-[#FCA5A5]">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span className="font-medium">
              {health.status === 'MARKET_CLOSED'
                ? 'Market Closed — displaying last verified OTC quote. Live signals disabled.'
                : health.status === 'STALE'
                  ? 'Stale Data (>5s) — new signals blocked until fresh BiQuote ticks resume.'
                  : 'Feed Disconnected — preserving last known candles. Do not treat as live.'}
            </span>
          </div>
          <span className="font-tabular text-neutral-400 whitespace-nowrap hidden sm:inline">
            Last quote: {formatClockTime(health.providerTimestamp, timeMode)}
          </span>
        </div>
      )}

      {/* Chart Canvas + HUD */}
      <div className={`relative w-full bg-[#090B0E] ${isFullscreen ? 'min-h-[360px] flex-1' : heightClass}`}>
        <div ref={containerRef} className="w-full h-full" />

        {/* Synchronized SMC Zone Boxes (FVG / Order Block) & Structure Rays */}
        {(svgShapes.boxes.length > 0 || svgShapes.rays.length > 0) && (
          <svg
            className="pointer-events-none absolute inset-0 z-[5] w-full h-full overflow-hidden"
            aria-hidden="true"
          >
            {svgShapes.boxes.map((box) => {
              const h = Math.max(2, box.y2 - box.y1);
              const w = Math.max(8, box.x2 - box.x1);
              return (
                <g key={box.id}>
                  <rect
                    x={box.x1}
                    y={box.y1}
                    width={w}
                    height={h}
                    fill={box.fill}
                    stroke={box.stroke}
                    strokeWidth={1}
                  />
                  {h >= 9 && w >= 24 && (
                    <text
                      x={box.x2 - 4}
                      y={box.y1 + Math.min(11, Math.max(8, h - 2))}
                      textAnchor="end"
                      fill={box.labelColor}
                      fontSize="9"
                      fontFamily="JetBrains Mono, monospace"
                      fontWeight="600"
                    >
                      {box.label}
                    </text>
                  )}
                </g>
              );
            })}
            {svgShapes.rays.map((ray) => (
              <g key={ray.id}>
                <line
                  x1={ray.x1}
                  y1={ray.y}
                  x2={ray.x2}
                  y2={ray.y}
                  stroke={ray.stroke}
                  strokeWidth={1}
                  strokeDasharray="4 3"
                />
                <text
                  x={(ray.x1 + ray.x2) / 2}
                  y={ray.y - 3}
                  textAnchor="middle"
                  fill={ray.stroke}
                  fontSize="9"
                  fontFamily="JetBrains Mono, monospace"
                  fontWeight="700"
                >
                  {ray.label}
                </text>
              </g>
            ))}
          </svg>
        )}

        {/* Top-left OHLC HUD */}
        <div className="pointer-events-none absolute top-2.5 left-3 z-10 flex flex-col gap-1 max-w-[calc(100%-6rem)]">
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-xs">
            <span className="font-display font-bold text-neutral-100">
              XAUUSD · {TIMEFRAME_MAP[timeframe].label}
            </span>
            <span className="text-neutral-500">
              {health?.source ?? 'ScoreCM.com'} OTC
            </span>
            {displayBar && (
              <span className="font-tabular text-neutral-400">
                {formatClockTime(displayBar.time, timeMode)} {timeMode.toUpperCase()}
              </span>
            )}
          </div>

          {displayBar && (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 font-tabular text-[11px] bg-[#090B0E]/80 px-1.5 py-0.5 rounded">
              <span className="text-neutral-400">
                O <span className={isUpBar ? 'text-[#10B981]' : 'text-[#EF4444]'}>{formatGoldPrice(displayBar.open)}</span>
              </span>
              <span className="text-neutral-400">
                H <span className={isUpBar ? 'text-[#10B981]' : 'text-[#EF4444]'}>{formatGoldPrice(displayBar.high)}</span>
              </span>
              <span className="text-neutral-400">
                L <span className={isUpBar ? 'text-[#10B981]' : 'text-[#EF4444]'}>{formatGoldPrice(displayBar.low)}</span>
              </span>
              <span className="text-neutral-400">
                C <span className={isUpBar ? 'text-[#10B981]' : 'text-[#EF4444]'}>{formatGoldPrice(displayBar.close)}</span>
              </span>
              <span className="text-neutral-400">
                TickVol (OTC) <span className="text-neutral-200">{displayBar.tickVolume}</span>
              </span>
            </div>
          )}

          {/* Active Overlays Legend */}
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 font-tabular text-[10px]">
            {OVERLAY_META.filter((ov) => activeOverlays[ov.id]).map((ov) => (
              <span key={ov.id} style={{ color: ov.color }}>
                {ov.label}
              </span>
            ))}
          </div>
        </div>

        {/* Top-right Live Analysis & Signal Action Callout HUD */}
        <div className="pointer-events-none absolute top-2.5 right-16 z-10 flex flex-wrap items-center justify-end gap-1.5 font-tabular">
          <div
            className={`px-2 py-1 rounded border text-[11px] font-bold backdrop-blur-md ${
              analysisHitAction === 'BUY'
                ? 'border-[#10B981]/60 bg-[#062319]/85 text-[#6EE7B7]'
                : analysisHitAction === 'SELL'
                  ? 'border-[#EF4444]/60 bg-[#290B0E]/85 text-[#FCA5A5]'
                  : 'border-white/15 bg-[#090B0E]/85 text-neutral-300'
            }`}
          >
            ANALYSIS: {analysisHitAction}
            {analysis200 ? ` (${analysis200.correlationAdjustedScore > 0 ? '+' : ''}${analysis200.correlationAdjustedScore}%)` : ''}
          </div>
          <div
            className={`px-2 py-1 rounded border text-[11px] font-extrabold backdrop-blur-md ${
              signalAction === 'BUY'
                ? 'border-[#10B981] bg-[#10B981]/25 text-[#A7F3D0] shadow-[0_0_14px_rgba(16,185,129,0.3)]'
                : signalAction === 'SELL'
                  ? 'border-[#EF4444] bg-[#EF4444]/25 text-[#FECACA] shadow-[0_0_14px_rgba(239,68,68,0.3)]'
                  : signalAction === 'WAIT'
                    ? 'border-[#D4AF37]/50 bg-[#1B170D]/85 text-[#F5E096]'
                    : 'border-white/15 bg-[#090B0E]/85 text-neutral-400'
            }`}
          >
            SIGNAL: {signalAction === 'BUY' ? 'BUY NOW' : signalAction === 'SELL' ? 'SELL NOW' : signalAction}
          </div>
        </div>

        {/* Loading / Error State Overlay */}
        {isLoadingTimeframe && (
          <div className="absolute inset-0 bg-[#090B0E]/75 flex items-center justify-center z-20">
            <span className="text-xs font-tabular text-[#E8C968]">
              Loading {timeframe} historical candles from BiQuote...
            </span>
          </div>
        )}

        {timeframeError && !isLoadingTimeframe && (
          <div className="absolute inset-0 bg-[#090B0E]/85 flex flex-col items-center justify-center gap-2 z-20 p-4 text-center">
            <AlertTriangle className="h-5 w-5 text-[#EF4444]" aria-hidden="true" />
            <p className="text-xs text-neutral-300">
              Unable to load {timeframe} candles: {timeframeError}
            </p>
            <button
              type="button"
              onClick={() => onSelectTimeframe(timeframe)}
              className="px-3 py-1.5 text-xs font-medium rounded border border-[#D4AF37]/40 text-[#F5E096] hover:bg-[#D4AF37]/10 cursor-pointer"
            >
              Retry
            </button>
          </div>
        )}
      </div>

      {/* Live Chart Analysis & Signal Action Feed Bar */}
      <div className="px-3 py-2 border-t border-white/8 bg-[#0B0D12] flex flex-wrap items-center justify-between gap-2 text-xs font-tabular">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[11px] uppercase tracking-wider text-neutral-400">Analysis Hit:</span>
          <span
            className={`px-2 py-0.5 rounded font-bold border ${
              analysisHitAction === 'BUY'
                ? 'border-[#10B981]/50 bg-[#10B981]/15 text-[#10B981]'
                : analysisHitAction === 'SELL'
                  ? 'border-[#EF4444]/50 bg-[#EF4444]/15 text-[#EF4444]'
                  : 'border-white/10 bg-white/[0.04] text-neutral-300'
            }`}
          >
            {analysisHitAction}
          </span>
          <span className="text-neutral-600">→</span>
          <span className="text-[11px] uppercase tracking-wider text-neutral-400">Live Signal:</span>
          <span
            className={`px-2 py-0.5 rounded font-extrabold border ${
              signalAction === 'BUY'
                ? 'border-[#10B981] bg-[#10B981]/20 text-[#6EE7B7]'
                : signalAction === 'SELL'
                  ? 'border-[#EF4444] bg-[#EF4444]/20 text-[#FCA5A5]'
                  : signalAction === 'WAIT'
                    ? 'border-[#D4AF37]/45 bg-[#D4AF37]/12 text-[#F5E096]'
                    : 'border-white/10 bg-white/[0.04] text-neutral-400'
            }`}
          >
            {signalAction === 'BUY' && activeSignal?.entryPrice !== null && activeSignal?.entryPrice !== undefined
              ? `BUY @ ${formatGoldPrice(activeSignal.entryPrice)}`
              : signalAction === 'SELL' && activeSignal?.entryPrice !== null && activeSignal?.entryPrice !== undefined
                ? `SELL @ ${formatGoldPrice(activeSignal.entryPrice)}`
                : signalAction}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-[11px]">
          {recentChartSignals.length > 0 ? (
            recentChartSignals.map((rec) => (
              <span
                key={rec.id}
                className={`px-1.5 py-0.5 rounded border ${
                  rec.decision === 'BUY'
                    ? 'border-[#10B981]/35 bg-[#10B981]/10 text-[#6EE7B7]'
                    : 'border-[#EF4444]/35 bg-[#EF4444]/10 text-[#FCA5A5]'
                }`}
              >
                {rec.decision} {rec.entryPrice !== null ? formatGoldPrice(rec.entryPrice) : ''} · {formatClockTime(rec.timestamp, timeMode)}
              </span>
            ))
          ) : (
            <span className="text-neutral-500">Following {timeframe} signals live</span>
          )}
        </div>
      </div>

      {/* Synchronized Oscillator Sub-Panels */}
      {enabledOscillators.map((osc) => (
        <OscillatorSubChart
          key={osc.id}
          panelId={osc.id}
          series={indicatorSeries}
          params={indicatorParams}
          visibleRange={visibleRange}
          onVisibleRangeChange={handleOscillatorRangeChange}
          onClose={onToggleOscillator}
        />
      ))}
    </section>
  );
}
