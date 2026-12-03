import {
  ColorType,
  CrosshairMode,
  HistogramSeries,
  LineSeries,
  LineStyle,
  createChart,
  type IChartApi,
  type ISeriesApi,
  type LogicalRange,
  type Time,
} from 'lightweight-charts';
import { X } from 'lucide-react';
import { useEffect, useRef } from 'react';
import type {
  IndicatorParams,
  IndicatorSeriesBundle,
  OscillatorPanelId,
} from '../shared/indicatorTypes';

interface OscillatorSubChartProps {
  panelId: OscillatorPanelId;
  series: IndicatorSeriesBundle;
  params: IndicatorParams;
  visibleRange: LogicalRange | null;
  onVisibleRangeChange: (range: LogicalRange | null) => void;
  onClose: (id: OscillatorPanelId) => void;
}

function rangesEqual(a: LogicalRange | null, b: LogicalRange | null): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return Math.abs(a.from - b.from) < 0.05 && Math.abs(a.to - b.to) < 0.05;
}

export function OscillatorSubChart({
  panelId,
  series,
  params,
  visibleRange,
  onVisibleRangeChange,
  onClose,
}: OscillatorSubChartProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const s1Ref = useRef<ISeriesApi<'Line'> | null>(null);
  const s2Ref = useRef<ISeriesApi<'Line'> | null>(null);
  const s3Ref = useRef<ISeriesApi<'Line'> | null>(null);
  const histRef = useRef<ISeriesApi<'Histogram'> | null>(null);
  const isApplyingExternalRangeRef = useRef(false);
  const ignoreLocalUntilRef = useRef(0);
  const lastExternalRangeRef = useRef<LogicalRange | null>(null);
  const onVisibleRangeChangeRef = useRef(onVisibleRangeChange);
  onVisibleRangeChangeRef.current = onVisibleRangeChange;

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const chart = createChart(el, {
      layout: {
        background: { type: ColorType.Solid, color: '#090B0E' },
        textColor: '#9CA3AF',
        fontFamily: '"JetBrains Mono", monospace',
        fontSize: 10,
      },
      grid: {
        vertLines: { color: 'rgba(255, 255, 255, 0.03)' },
        horzLines: { color: 'rgba(255, 255, 255, 0.03)' },
      },
      crosshair: {
        mode: CrosshairMode.Normal,
        vertLine: {
          color: 'rgba(212, 175, 55, 0.35)',
          width: 1,
          style: LineStyle.Dashed,
          labelVisible: false,
        },
        horzLine: {
          color: 'rgba(212, 175, 55, 0.35)',
          width: 1,
          style: LineStyle.Dashed,
        },
      },
      rightPriceScale: {
        borderColor: 'rgba(212, 175, 55, 0.16)',
        scaleMargins: { top: 0.12, bottom: 0.12 },
      },
      timeScale: {
        borderColor: 'rgba(212, 175, 55, 0.16)',
        timeVisible: true,
        visible: false,
        rightOffset: 6,
      },
      handleScroll: { mouseWheel: true, pressedMouseMove: true, horzTouchDrag: true },
      handleScale: { mouseWheel: true, pinch: true },
    });

    if (panelId === 'macd') {
      const hist = chart.addSeries(HistogramSeries, {
        priceLineVisible: false,
        lastValueVisible: false,
      });
      const macdLine = chart.addSeries(LineSeries, {
        color: '#38BDF8',
        lineWidth: 2,
        priceLineVisible: false,
      });
      const sigLine = chart.addSeries(LineSeries, {
        color: '#F59E0B',
        lineWidth: 1,
        priceLineVisible: false,
      });
      macdLine.createPriceLine({
        price: 0,
        color: 'rgba(255,255,255,0.18)',
        lineWidth: 1,
        lineStyle: LineStyle.Dotted,
        axisLabelVisible: false,
      });
      histRef.current = hist;
      s1Ref.current = macdLine;
      s2Ref.current = sigLine;
    } else if (panelId === 'rsi') {
      const line = chart.addSeries(LineSeries, {
        color: '#A78BFA',
        lineWidth: 2,
        priceLineVisible: false,
      });
      line.createPriceLine({
        price: params.rsiOverbought,
        color: 'rgba(239, 68, 68, 0.45)',
        lineWidth: 1,
        lineStyle: LineStyle.Dashed,
        axisLabelVisible: true,
        title: 'OB',
      });
      line.createPriceLine({
        price: params.rsiOversold,
        color: 'rgba(16, 185, 129, 0.45)',
        lineWidth: 1,
        lineStyle: LineStyle.Dashed,
        axisLabelVisible: true,
        title: 'OS',
      });
      s1Ref.current = line;
    } else if (panelId === 'stochastic') {
      const kLine = chart.addSeries(LineSeries, {
        color: '#38BDF8',
        lineWidth: 2,
        priceLineVisible: false,
      });
      const dLine = chart.addSeries(LineSeries, {
        color: '#F59E0B',
        lineWidth: 1,
        priceLineVisible: false,
      });
      kLine.createPriceLine({
        price: 80,
        color: 'rgba(239, 68, 68, 0.4)',
        lineWidth: 1,
        lineStyle: LineStyle.Dashed,
        axisLabelVisible: false,
      });
      kLine.createPriceLine({
        price: 20,
        color: 'rgba(16, 185, 129, 0.4)',
        lineWidth: 1,
        lineStyle: LineStyle.Dashed,
        axisLabelVisible: false,
      });
      s1Ref.current = kLine;
      s2Ref.current = dLine;
    } else if (panelId === 'adx') {
      const adxLine = chart.addSeries(LineSeries, {
        color: '#E8C968',
        lineWidth: 2,
        priceLineVisible: false,
      });
      const plusLine = chart.addSeries(LineSeries, {
        color: '#10B981',
        lineWidth: 1,
        priceLineVisible: false,
      });
      const minusLine = chart.addSeries(LineSeries, {
        color: '#EF4444',
        lineWidth: 1,
        priceLineVisible: false,
      });
      adxLine.createPriceLine({
        price: 25,
        color: 'rgba(212, 175, 55, 0.35)',
        lineWidth: 1,
        lineStyle: LineStyle.Dotted,
        axisLabelVisible: false,
      });
      s1Ref.current = adxLine;
      s2Ref.current = plusLine;
      s3Ref.current = minusLine;
    } else if (panelId === 'atr') {
      const atrLine = chart.addSeries(LineSeries, {
        color: '#F59E0B',
        lineWidth: 2,
        priceLineVisible: false,
      });
      s1Ref.current = atrLine;
    } else if (panelId === 'choppiness') {
      const chopLine = chart.addSeries(LineSeries, {
        color: '#2DD4BF',
        lineWidth: 2,
        priceLineVisible: false,
      });
      chopLine.createPriceLine({
        price: 61.8,
        color: 'rgba(239, 68, 68, 0.4)',
        lineWidth: 1,
        lineStyle: LineStyle.Dashed,
        axisLabelVisible: false,
      });
      chopLine.createPriceLine({
        price: 38.2,
        color: 'rgba(16, 185, 129, 0.4)',
        lineWidth: 1,
        lineStyle: LineStyle.Dashed,
        axisLabelVisible: false,
      });
      s1Ref.current = chopLine;
    }

    chart.timeScale().subscribeVisibleLogicalRangeChange((range) => {
      if (
        isApplyingExternalRangeRef.current ||
        performance.now() < ignoreLocalUntilRef.current ||
        rangesEqual(range, lastExternalRangeRef.current)
      ) {
        return;
      }
      onVisibleRangeChangeRef.current(range);
    });

    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const { width, height } = entry.contentRect;
        if (width > 0 && height > 0) {
          chart.applyOptions({ width, height });
        }
      }
    });
    ro.observe(el);

    chartRef.current = chart;

    return () => {
      ro.disconnect();
      chart.remove();
      chartRef.current = null;
      s1Ref.current = null;
      s2Ref.current = null;
      s3Ref.current = null;
      histRef.current = null;
    };
  }, [panelId, params.rsiOverbought, params.rsiOversold]);

  // Update series data
  useEffect(() => {
    if (panelId === 'rsi') {
      s1Ref.current?.setData(series.rsi.map((d) => ({ time: d.time as Time, value: d.value })));
    } else if (panelId === 'macd') {
      histRef.current?.setData(
        series.macdHist.map((d) => ({ time: d.time as Time, value: d.value, color: d.color }))
      );
      s1Ref.current?.setData(
        series.macdLine.map((d) => ({ time: d.time as Time, value: d.value }))
      );
      s2Ref.current?.setData(
        series.macdSignal.map((d) => ({ time: d.time as Time, value: d.value }))
      );
    } else if (panelId === 'stochastic') {
      s1Ref.current?.setData(series.stochK.map((d) => ({ time: d.time as Time, value: d.value })));
      s2Ref.current?.setData(series.stochD.map((d) => ({ time: d.time as Time, value: d.value })));
    } else if (panelId === 'adx') {
      s1Ref.current?.setData(series.adx.map((d) => ({ time: d.time as Time, value: d.value })));
      s2Ref.current?.setData(series.plusDi.map((d) => ({ time: d.time as Time, value: d.value })));
      s3Ref.current?.setData(series.minusDi.map((d) => ({ time: d.time as Time, value: d.value })));
    } else if (panelId === 'atr') {
      s1Ref.current?.setData(series.atr.map((d) => ({ time: d.time as Time, value: d.value })));
    } else if (panelId === 'choppiness') {
      s1Ref.current?.setData(
        series.choppiness.map((d) => ({ time: d.time as Time, value: d.value }))
      );
    }
  }, [panelId, series]);

  // Sync visible logical range from main chart
  useEffect(() => {
    if (!visibleRange || !chartRef.current) return;
    if (rangesEqual(visibleRange, lastExternalRangeRef.current)) return;
    lastExternalRangeRef.current = visibleRange;
    isApplyingExternalRangeRef.current = true;
    ignoreLocalUntilRef.current = performance.now() + 150;
    try {
      chartRef.current.timeScale().setVisibleLogicalRange(visibleRange);
    } catch {
      // Ignore transient range mismatches during timeframe switches
    } finally {
      requestAnimationFrame(() => {
        isApplyingExternalRangeRef.current = false;
      });
    }
  }, [visibleRange]);

  const headerInfo = (() => {
    if (panelId === 'rsi') {
      const last = series.rsi[series.rsi.length - 1]?.value;
      return {
        title: `RSI (${params.rsiPeriod})`,
        readout: last !== undefined ? last.toFixed(1) : '—',
        colorClass: 'text-[#A78BFA]',
      };
    }
    if (panelId === 'macd') {
      const m = series.macdLine[series.macdLine.length - 1]?.value;
      const s = series.macdSignal[series.macdSignal.length - 1]?.value;
      return {
        title: `MACD (${params.macdFast},${params.macdSlow},${params.macdSignal})`,
        readout: m !== undefined && s !== undefined ? `${m.toFixed(2)} / ${s.toFixed(2)}` : '—',
        colorClass: 'text-[#38BDF8]',
      };
    }
    if (panelId === 'stochastic') {
      const k = series.stochK[series.stochK.length - 1]?.value;
      const d = series.stochD[series.stochD.length - 1]?.value;
      return {
        title: `Stoch (${params.stochK},${params.stochSmooth},${params.stochD})`,
        readout: k !== undefined && d !== undefined ? `%K ${k.toFixed(1)} · %D ${d.toFixed(1)}` : '—',
        colorClass: 'text-[#38BDF8]',
      };
    }
    if (panelId === 'adx') {
      const a = series.adx[series.adx.length - 1]?.value;
      const p = series.plusDi[series.plusDi.length - 1]?.value;
      const m = series.minusDi[series.minusDi.length - 1]?.value;
      return {
        title: `ADX / DMI (${params.adxPeriod})`,
        readout:
          a !== undefined && p !== undefined && m !== undefined
            ? `ADX ${a.toFixed(1)} · +${p.toFixed(1)} / -${m.toFixed(1)}`
            : '—',
        colorClass: 'text-[#E8C968]',
      };
    }
    if (panelId === 'atr') {
      const a = series.atr[series.atr.length - 1]?.value;
      return {
        title: `ATR (${params.atrPeriod})`,
        readout: a !== undefined ? `$${a.toFixed(2)}` : '—',
        colorClass: 'text-[#F59E0B]',
      };
    }
    const c = series.choppiness[series.choppiness.length - 1]?.value;
    return {
      title: `Choppiness (${params.choppinessPeriod})`,
      readout: c !== undefined ? c.toFixed(1) : '—',
      colorClass: 'text-[#2DD4BF]',
    };
  })();

  return (
    <div className="border-t border-white/8 bg-[#090B0E]">
      <div className="flex items-center justify-between px-3 py-1 bg-[#0D0F14]/90 border-b border-white/5 text-[11px]">
        <div className="flex items-center gap-2 font-tabular">
          <span className={`font-semibold ${headerInfo.colorClass}`}>{headerInfo.title}</span>
          <span className="text-neutral-300">{headerInfo.readout}</span>
        </div>
        <button
          type="button"
          onClick={() => onClose(panelId)}
          className="p-1 text-neutral-500 hover:text-neutral-200 cursor-pointer"
          aria-label={`Hide ${headerInfo.title}`}
        >
          <X className="h-3 w-3" aria-hidden="true" />
        </button>
      </div>
      <div ref={containerRef} className="w-full h-[108px]" />
    </div>
  );
}
