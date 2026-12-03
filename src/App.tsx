import {
  Bot,
  CandlestickChart,
  Cpu,
  Crown,
  Home,
  Layers,
  PanelRightClose,
  PanelRightOpen,
  Radar,
  Settings,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AdminAiVoiceView } from './components/AdminAiVoiceView';
import { AiNewsAnalystView } from './components/AiNewsAnalystView';
import { Analysis200View } from './components/Analysis200View';
import { GoldCandlestickChart } from './components/GoldCandlestickChart';
import { LiveScalpingSignalDeck } from './components/LiveScalpingSignalDeck';
import { MarketTelemetryRail } from './components/MarketTelemetryRail';
import { SettingsDataView } from './components/SettingsDataView';
import { SignalsScannerView } from './components/SignalsScannerView';
import { StatusBadge } from './components/StatusBadge';
import { TechnicalIndicatorsView } from './components/TechnicalIndicatorsView';
import { TickTapePanel } from './components/TickTapePanel';
import { DEFAULT_VOICE_SETTINGS } from './shared/multiAiTypes';
import { voiceSignalEngine } from './utils/voiceSignalEngine';
import { useXauusdStream } from './hooks/useXauusdStream';
import { evaluate200Methods } from './shared/analysis200Registry';
import type {
  ChartAnnotationVisibility,
  MacroCrossMarketContext,
} from './shared/analysisTypes';
import { computeAllIndicators } from './shared/indicators';
import {
  DEFAULT_INDICATOR_PARAMS,
  type IndicatorParams,
  type OscillatorPanelId,
  type OverlayIndicatorId,
} from './shared/indicatorTypes';
import { evaluateSmcAndStructure } from './shared/smcEngine';
import { formatGoldPrice, formatSignedPercent } from './utils/marketFormat';

type NavSection = 'home' | 'chart' | 'analysis' | 'signals' | 'ai' | 'admin' | 'settings';

const NAV_ITEMS: Array<{
  id: NavSection;
  label: string;
  Icon: typeof Home;
}> = [
  { id: 'home', label: 'Home', Icon: Home },
  { id: 'chart', label: 'Chart', Icon: CandlestickChart },
  { id: 'analysis', label: 'Analysis', Icon: Layers },
  { id: 'signals', label: 'Signals', Icon: Radar },
  { id: 'ai', label: 'AI & News', Icon: Bot },
  { id: 'admin', label: 'AI & Voice', Icon: Cpu },
  { id: 'settings', label: 'Settings', Icon: Settings },
];

const DEFAULT_OVERLAYS: Record<OverlayIndicatorId, boolean> = {
  ema9: true,
  ema20: true,
  ema50: true,
  ema100: false,
  ema200: false,
  sma20: false,
  sma50: false,
  wma20: false,
  twap: false,
  supertrend: false,
  bollinger: false,
  keltner: false,
  donchian: false,
  ichimoku: false,
  psar: false,
};

const DEFAULT_OSCILLATORS: Record<OscillatorPanelId, boolean> = {
  rsi: true,
  macd: false,
  stochastic: false,
  adx: false,
  atr: false,
  choppiness: false,
};

const DEFAULT_ANNOTATIONS: ChartAnnotationVisibility = {
  signals: true,
  structure: true,
  fvg: true,
  orderBlocks: true,
  liquidity: true,
  supportResistance: true,
  pdhPdlEquilibrium: false,
};

export default function App() {
  const {
    tick,
    recentTicks,
    candles,
    timeframe,
    setTimeframe,
    isLoadingTimeframe,
    timeframeError,
    candleGapsDetected,
    symbolMeta,
    health,
    signalSnapshot,
    signalAuditHistory,
    riskConfig,
    blackoutConfig,
    signalLoading,
    signalError,
    mt5Status,
    mobileAgentStatus,
    multiAiSnapshot,
    latestVoiceEvent,
    androidOverlaySettings,
    adminAuthStatus,
    credentialStatuses,
    quotaPolicy,
    refreshSignal,
    updatePolicy,
    updateRiskConfig,
    updateBlackoutConfig,
    updateMt5Controls,
    executeMt5Trade,
    closeMt5Position,
    triggerEmergencyStop,
    resetDemoAccount,
    startTradingOnPhone,
    stopPhoneAgent,
    setExecutionEngineMode,
    clearMobileEmergencyStop,
    resetMobileDemoChecklist,
    reconcileUncertainOrder,
    updateMultiAiConfig,
    updateVoiceSettings,
    evaluateMultiAiNow,
    testAiProvider,
    refreshAiCatalogs,
    updateAndroidOverlaySettings,
    claimAdminPasscode,
    loginAdmin,
    logoutAdmin,
    saveApiCredential,
    revokeApiCredential,
    testApiCredential,
    updateQuotaPolicy,
    resync,
  } = useXauusdStream();

  const spokenVoiceIdsRef = useRef<Set<string>>(new Set());
  const [activeNav, setActiveNav] = useState<NavSection>('home');
  const [analysisSubTab, setAnalysisSubTab] = useState<'framework200' | 'indicators'>('framework200');
  const [timeMode, setTimeMode] = useState<'local' | 'utc'>('local');
  const [showBidAskLines, setShowBidAskLines] = useState(true);
  const [showTickVolume, setShowTickVolume] = useState(true);
  const [isFullscreenChart, setIsFullscreenChart] = useState(false);
  const [chartSidePanelOpen, setChartSidePanelOpen] = useState(true);
  const [indicatorParams, setIndicatorParams] = useState<IndicatorParams>(DEFAULT_INDICATOR_PARAMS);
  const [activeOverlays, setActiveOverlays] =
    useState<Record<OverlayIndicatorId, boolean>>(DEFAULT_OVERLAYS);
  const [activeOscillators, setActiveOscillators] =
    useState<Record<OscillatorPanelId, boolean>>(DEFAULT_OSCILLATORS);
  const [annotationVisibility, setAnnotationVisibility] =
    useState<ChartAnnotationVisibility>(DEFAULT_ANNOTATIONS);

  const [macroContext, setMacroContext] = useState<MacroCrossMarketContext | null>(null);
  const [macroLoading, setMacroLoading] = useState(false);
  const [macroError, setMacroError] = useState<string | null>(null);

  const fetchMacro = useCallback(async () => {
    setMacroLoading(true);
    setMacroError(null);
    try {
      const res = await fetch('/api/xauusd/macro');
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as MacroCrossMarketContext;
      setMacroContext(data);
    } catch (err) {
      setMacroError(err instanceof Error ? err.message : 'Failed to load macro context');
    } finally {
      setMacroLoading(false);
    }
  }, []);

  useEffect(() => {
    void fetchMacro();
    const id = setInterval(() => {
      void fetchMacro();
    }, 45_000);
    return () => clearInterval(id);
  }, [fetchMacro]);

  const toggleOverlay = useCallback((id: OverlayIndicatorId) => {
    setActiveOverlays((prev) => ({ ...prev, [id]: !prev[id] }));
  }, []);

  const toggleOscillator = useCallback((id: OscillatorPanelId) => {
    setActiveOscillators((prev) => ({ ...prev, [id]: !prev[id] }));
  }, []);

  const toggleAnnotation = useCallback((id: keyof ChartAnnotationVisibility) => {
    setAnnotationVisibility((prev) => ({ ...prev, [id]: !prev[id] }));
  }, []);

  const barInputs = useMemo(
    () =>
      candles.map((c) => ({
        time: c.time,
        openTime: c.openTime,
        open: c.open,
        high: c.high,
        low: c.low,
        close: c.close,
        volume: 0,
        tickVolume: c.tickVolume,
        isOpen: c.isOpen,
      })),
    [candles]
  );

  const indicatorEval = useMemo(() => {
    return computeAllIndicators(barInputs, indicatorParams);
  }, [barInputs, indicatorParams]);

  const smcEval = useMemo(() => {
    return evaluateSmcAndStructure(
      barInputs,
      timeframe,
      macroContext?.xauusdD1Bars ?? []
    );
  }, [barInputs, timeframe, macroContext]);

  const analysis200Eval = useMemo(() => {
    return evaluate200Methods({
      bars: barInputs,
      timeframe,
      tick,
      indicators: indicatorEval,
      smc: smcEval,
      macro: macroContext,
      health,
    });
  }, [barInputs, timeframe, tick, indicatorEval, smcEval, macroContext, health]);

  const latestRsi =
    indicatorEval.snapshots.find((s) => s.id === 'rsi')?.numericValue ?? null;
  const latestAtr =
    indicatorEval.snapshots.find((s) => s.id === 'atr')?.numericValue ?? null;

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && isFullscreenChart) {
        setIsFullscreenChart(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isFullscreenChart]);

  useEffect(() => {
    if (!latestVoiceEvent) return;
    if (spokenVoiceIdsRef.current.has(latestVoiceEvent.id)) return;
    spokenVoiceIdsRef.current.add(latestVoiceEvent.id);
    if (spokenVoiceIdsRef.current.size > 200) {
      const oldest = spokenVoiceIdsRef.current.values().next().value;
      if (oldest) spokenVoiceIdsRef.current.delete(oldest);
    }
    const settings = multiAiSnapshot?.voiceSettings ?? DEFAULT_VOICE_SETTINGS;
    if (mt5Status?.settings.signalAlertsEnabled === false) return;
    void voiceSignalEngine.announceEvent(latestVoiceEvent, settings);
  }, [latestVoiceEvent, multiAiSnapshot?.voiceSettings, mt5Status?.settings.signalAlertsEnabled]);

  const handleOpenMt5OverlayPanel = useCallback(() => {
    setActiveNav('signals');
    setTimeout(() => {
      document.getElementById('mt5-overlay-panel')?.scrollIntoView({ behavior: 'smooth' });
    }, 80);
  }, []);

  return (
    <div className="min-h-dvh flex flex-col bg-[#060709] text-neutral-100">
      {/* Top Institutional Header (non-sticky on mobile to preserve viewport height) */}
      <header className="lg:sticky lg:top-0 z-30 border-b gold-hairline bg-[#090B0E]/95 backdrop-blur-md">
        <div className="px-3 sm:px-5 h-14 flex items-center justify-between gap-4">
          {/* Zone 1: Brand Lockup */}
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="h-8 w-8 rounded border border-[#D4AF37]/45 bg-[#D4AF37]/10 flex items-center justify-center shrink-0">
              <Crown className="h-4 w-4 text-[#E8C968]" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <h1 className="font-display text-sm sm:text-base font-bold tracking-wide gold-gradient-text truncate">
                GOLD INTELLIGENCE PRO
              </h1>
              <p className="hidden sm:block text-[11px] text-neutral-400 truncate">
                Understand Gold. Read the Market. Trade with Evidence.
              </p>
            </div>
          </div>

          {/* Zone 2: Live XAUUSD Quote & Connection Status */}
          <div className="flex items-center gap-3 sm:gap-5 shrink-0">
            <div className="text-right">
              <div className="flex items-center justify-end gap-2">
                <span className="hidden md:inline text-[11px] font-medium text-neutral-400">
                  XAUUSD
                </span>
                <span className="font-tabular text-sm sm:text-lg font-bold text-[#F5E096]">
                  {formatGoldPrice(tick?.mid)}
                </span>
                {tick && (
                  <span
                    className={`hidden sm:inline font-tabular text-xs font-medium ${
                      tick.dayDiffPercent > 0
                        ? 'text-[#10B981]'
                        : tick.dayDiffPercent < 0
                          ? 'text-[#EF4444]'
                          : 'text-neutral-400'
                    }`}
                  >
                    {formatSignedPercent(tick.dayDiffPercent)}
                  </span>
                )}
              </div>
              <div className="hidden sm:block text-[10px] text-neutral-500">
                BiQuote · {health?.source ?? 'ScoreCM.com'} OTC
              </div>
            </div>

            {health && (
              <div className="pl-3 border-l border-white/10">
                <StatusBadge
                  status={health.status}
                  quoteAgeMs={health.quoteAgeMs}
                  compact={false}
                />
              </div>
            )}
          </div>
        </div>
      </header>

      {/* Main Workspace Shell */}
      <div className="flex-1 flex min-h-0">
        {/* Desktop Sidebar */}
        <nav
          className="hidden lg:flex w-52 shrink-0 flex-col justify-between border-r gold-hairline bg-[#090B0E] p-3"
          aria-label="Primary Navigation"
        >
          <div className="space-y-1">
            {NAV_ITEMS.map((item) => {
              const Icon = item.Icon;
              const active = activeNav === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveNav(item.id)}
                  className={`w-full flex items-center justify-between gap-2 px-3 py-2.5 min-h-[42px] rounded-md border text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                    active
                      ? 'gold-active-tab'
                      : 'border-transparent text-neutral-400 hover:text-neutral-100 hover:bg-white/[0.03]'
                  }`}
                >
                  <span className="flex items-center gap-2.5">
                    <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                    <span>{item.label}</span>
                  </span>
                </button>
              );
            })}
          </div>

          <div className="pt-3 border-t border-white/8 text-[11px] text-neutral-500 space-y-1 px-1">
            <div className="text-neutral-300 font-medium">Intelligence Stack Active</div>
            <div>BiQuote M1–D1 Stream</div>
            <div>44 Indicators · 200 Methods</div>
            <div>Adaptive Signals · AI News</div>
          </div>
        </nav>

        {/* Scrollable Content Viewport */}
        <main className="flex-1 min-w-0 p-3 sm:p-4 lg:p-5 pb-20 lg:pb-6">
          {activeNav === 'home' && (
            <div className="space-y-4">
              <LiveScalpingSignalDeck
                signal={signalSnapshot}
                health={health}
                riskConfig={riskConfig}
                mt5Status={mt5Status}
                mobileAgentStatus={mobileAgentStatus}
                onToggleSignalAlerts={(enabled) => updateMt5Controls({ signalAlertsEnabled: enabled })}
                onToggleAutoExecution={(enabled) => updateMt5Controls({ autoExecutionEnabled: enabled })}
                onEmergencyStop={triggerEmergencyStop}
                onExecuteTrade={(side) => executeMt5Trade(side)}
                onStartTradingOnPhone={() => startTradingOnPhone({ safetyMode: 'DEMO' })}
                onOpenMt5OverlayPanel={handleOpenMt5OverlayPanel}
              />

              <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-start">
                <div className="xl:col-span-8 flex flex-col gap-4 min-w-0">
                  <GoldCandlestickChart
                    candles={candles}
                    tick={tick}
                    health={health}
                    timeframe={timeframe}
                    onSelectTimeframe={setTimeframe}
                    isLoadingTimeframe={isLoadingTimeframe}
                    timeframeError={timeframeError}
                    timeMode={timeMode}
                    showBidAskLines={showBidAskLines}
                    onToggleBidAskLines={() => setShowBidAskLines((v) => !v)}
                    showTickVolume={showTickVolume}
                    onToggleTickVolume={() => setShowTickVolume((v) => !v)}
                    isFullscreen={isFullscreenChart}
                    onToggleFullscreen={() => setIsFullscreenChart((v) => !v)}
                    indicatorSeries={indicatorEval.series}
                    indicatorParams={indicatorParams}
                    activeOverlays={activeOverlays}
                    onToggleOverlay={toggleOverlay}
                    activeOscillators={activeOscillators}
                    onToggleOscillator={toggleOscillator}
                    smc={smcEval}
                    analysis200={analysis200Eval}
                    annotationVisibility={annotationVisibility}
                    onToggleAnnotation={toggleAnnotation}
                    activeSignal={signalSnapshot}
                    signalHistory={signalAuditHistory}
                  />
                  <TickTapePanel ticks={recentTicks} timeMode={timeMode} maxRows={12} />
                </div>

                <div className="xl:col-span-4 min-w-0">
                  <MarketTelemetryRail
                    tick={tick}
                    health={health}
                    symbolMeta={symbolMeta}
                    candleGapsDetected={candleGapsDetected}
                    timeframe={timeframe}
                    timeMode={timeMode}
                    agreement={indicatorEval.agreement}
                    rsiValue={latestRsi}
                    atrValue={latestAtr}
                    smc={smcEval}
                    analysis200={analysis200Eval}
                    signalSnapshot={signalSnapshot}
                    onOpenAnalysis={() => setActiveNav('analysis')}
                    onOpenSignals={() => setActiveNav('signals')}
                    onOpenSettings={() => setActiveNav('settings')}
                  />
                </div>
              </div>
            </div>
          )}

          {activeNav === 'chart' && (
            <div className="flex flex-col gap-3">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h2 className="font-display text-sm sm:text-base font-semibold text-neutral-100">
                    Advanced XAUUSD Chart Workspace
                  </h2>
                  <p className="text-xs text-neutral-400">
                    Live M1 scalping feed with SMC structure, FVG, Order Blocks &amp; S/R annotations
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setChartSidePanelOpen((v) => !v)}
                  className="px-3 py-1.5 min-h-[36px] rounded border border-white/15 text-xs text-neutral-200 hover:border-[#D4AF37]/40 flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                >
                  {chartSidePanelOpen ? (
                    <>
                      <PanelRightClose className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Hide Panel</span>
                    </>
                  ) : (
                    <>
                      <PanelRightOpen className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Show Panel</span>
                    </>
                  )}
                </button>
              </div>

              <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-start">
                <div className={chartSidePanelOpen ? 'xl:col-span-8 min-w-0' : 'xl:col-span-12 min-w-0'}>
                  <GoldCandlestickChart
                    candles={candles}
                    tick={tick}
                    health={health}
                    timeframe={timeframe}
                    onSelectTimeframe={setTimeframe}
                    isLoadingTimeframe={isLoadingTimeframe}
                    timeframeError={timeframeError}
                    timeMode={timeMode}
                    showBidAskLines={showBidAskLines}
                    onToggleBidAskLines={() => setShowBidAskLines((v) => !v)}
                    showTickVolume={showTickVolume}
                    onToggleTickVolume={() => setShowTickVolume((v) => !v)}
                    isFullscreen={isFullscreenChart}
                    onToggleFullscreen={() => setIsFullscreenChart((v) => !v)}
                    indicatorSeries={indicatorEval.series}
                    indicatorParams={indicatorParams}
                    activeOverlays={activeOverlays}
                    onToggleOverlay={toggleOverlay}
                    activeOscillators={activeOscillators}
                    onToggleOscillator={toggleOscillator}
                    smc={smcEval}
                    analysis200={analysis200Eval}
                    annotationVisibility={annotationVisibility}
                    onToggleAnnotation={toggleAnnotation}
                    activeSignal={signalSnapshot}
                    signalHistory={signalAuditHistory}
                    heightClass="h-[420px] sm:h-[520px] lg:h-[580px]"
                  />
                </div>

                {chartSidePanelOpen && (
                  <div className="xl:col-span-4 flex flex-col gap-4 min-w-0">
                    <MarketTelemetryRail
                      tick={tick}
                      health={health}
                      symbolMeta={symbolMeta}
                      candleGapsDetected={candleGapsDetected}
                      timeframe={timeframe}
                      timeMode={timeMode}
                      agreement={indicatorEval.agreement}
                      rsiValue={latestRsi}
                      atrValue={latestAtr}
                      smc={smcEval}
                      analysis200={analysis200Eval}
                      signalSnapshot={signalSnapshot}
                      onOpenAnalysis={() => setActiveNav('analysis')}
                      onOpenSignals={() => setActiveNav('signals')}
                      onOpenSettings={() => setActiveNav('settings')}
                    />
                    <TickTapePanel ticks={recentTicks} timeMode={timeMode} maxRows={8} />
                  </div>
                )}
              </div>
            </div>
          )}

          {activeNav === 'analysis' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center gap-2 border-b border-white/8 pb-2.5">
                <button
                  type="button"
                  onClick={() => setAnalysisSubTab('framework200')}
                  className={`px-3.5 py-2 min-h-[38px] rounded border text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                    analysisSubTab === 'framework200'
                      ? 'gold-active-tab'
                      : 'border-white/10 text-neutral-400 hover:text-neutral-100'
                  }`}
                >
                  200-Method Analysis &amp; SMC
                </button>
                <button
                  type="button"
                  onClick={() => setAnalysisSubTab('indicators')}
                  className={`px-3.5 py-2 min-h-[38px] rounded border text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                    analysisSubTab === 'indicators'
                      ? 'gold-active-tab'
                      : 'border-white/10 text-neutral-400 hover:text-neutral-100'
                  }`}
                >
                  Technical Indicators ({indicatorEval.snapshots.length}) &amp; MTF Matrix
                </button>
              </div>

              {analysisSubTab === 'framework200' ? (
                <Analysis200View
                  evaluation={analysis200Eval}
                  smc={smcEval}
                  macro={macroContext}
                  macroLoading={macroLoading}
                  macroError={macroError}
                  onRefreshMacro={() => void fetchMacro()}
                  timeframe={timeframe}
                  onSelectTimeframe={setTimeframe}
                  health={health}
                  timeMode={timeMode}
                  signalSnapshot={signalSnapshot}
                  signalHistory={signalAuditHistory}
                />
              ) : (
                <TechnicalIndicatorsView
                  evaluation={indicatorEval}
                  timeframe={timeframe}
                  onSelectTimeframe={setTimeframe}
                  params={indicatorParams}
                  onUpdateParams={setIndicatorParams}
                  health={health}
                  timeMode={timeMode}
                />
              )}
            </div>
          )}

          {activeNav === 'signals' && (
            <div className="space-y-4">
              <LiveScalpingSignalDeck
                signal={signalSnapshot}
                health={health}
                riskConfig={riskConfig}
                mt5Status={mt5Status}
                mobileAgentStatus={mobileAgentStatus}
                onToggleSignalAlerts={(enabled) => updateMt5Controls({ signalAlertsEnabled: enabled })}
                onToggleAutoExecution={(enabled) => updateMt5Controls({ autoExecutionEnabled: enabled })}
                onEmergencyStop={triggerEmergencyStop}
                onExecuteTrade={(side) => executeMt5Trade(side)}
                onStartTradingOnPhone={() => startTradingOnPhone({ safetyMode: 'DEMO' })}
                onOpenMt5OverlayPanel={handleOpenMt5OverlayPanel}
              />
              <SignalsScannerView
                signal={signalSnapshot}
                auditHistory={signalAuditHistory}
                riskConfig={riskConfig}
                timeframe={timeframe}
                health={health}
                tick={tick}
                mt5Status={mt5Status}
                mobileAgentStatus={mobileAgentStatus}
                timeMode={timeMode}
                loading={signalLoading}
                error={signalError}
                onRefresh={() => void refreshSignal(timeframe)}
                onSaveRiskConfig={updateRiskConfig}
                onUpdateMt5Controls={updateMt5Controls}
                onCloseMt5Position={closeMt5Position}
                onEmergencyStop={triggerEmergencyStop}
                onResetDemo={resetDemoAccount}
                onStartTradingOnPhone={startTradingOnPhone}
                onStopPhoneAgent={stopPhoneAgent}
                onSetExecutionMode={setExecutionEngineMode}
                onClearMobileEmergencyStop={clearMobileEmergencyStop}
                onResetDemoChecklist={resetMobileDemoChecklist}
                onReconcileUncertainOrder={reconcileUncertainOrder}
                androidOverlaySettings={androidOverlaySettings}
                onUpdateAndroidOverlaySettings={updateAndroidOverlaySettings}
              />
            </div>
          )}

          {activeNav === 'ai' && (
            <AiNewsAnalystView
              timeframe={timeframe}
              timeMode={timeMode}
              blackoutConfig={blackoutConfig}
              onSaveBlackoutConfig={updateBlackoutConfig}
              analysis200={analysis200Eval}
              signalSnapshot={signalSnapshot}
            />
          )}

          {activeNav === 'admin' && (
            <AdminAiVoiceView
              timeframe={timeframe}
              timeMode={timeMode}
              snapshot={multiAiSnapshot}
              health={health}
              mobileAgentStatus={mobileAgentStatus}
              signalSnapshot={signalSnapshot}
              androidOverlaySettings={androidOverlaySettings}
              adminAuthStatus={adminAuthStatus}
              credentialStatuses={credentialStatuses}
              quotaPolicy={quotaPolicy}
              onSaveMultiAiConfig={updateMultiAiConfig}
              onSaveVoiceSettings={updateVoiceSettings}
              onEvaluateNow={evaluateMultiAiNow}
              onTestProvider={testAiProvider}
              onRefreshCatalogs={refreshAiCatalogs}
              onUpdateAndroidOverlaySettings={updateAndroidOverlaySettings}
              onClaimAdminPasscode={claimAdminPasscode}
              onLoginAdmin={loginAdmin}
              onLogoutAdmin={logoutAdmin}
              onSaveApiCredential={saveApiCredential}
              onRevokeApiCredential={revokeApiCredential}
              onTestApiCredential={testApiCredential}
              onUpdateQuotaPolicy={updateQuotaPolicy}
            />
          )}

          {activeNav === 'settings' && (
            <SettingsDataView
              health={health}
              symbolMeta={symbolMeta}
              timeMode={timeMode}
              onChangeTimeMode={setTimeMode}
              showBidAskLines={showBidAskLines}
              onToggleBidAskLines={() => setShowBidAskLines((v) => !v)}
              showTickVolume={showTickVolume}
              onToggleTickVolume={() => setShowTickVolume((v) => !v)}
              onUpdatePolicy={updatePolicy}
              onResync={resync}
            />
          )}
        </main>
      </div>

      {/* Mobile Bottom Navigation */}
      <nav
        className="lg:hidden fixed bottom-0 left-0 right-0 z-40 h-14 bg-[#090B0E]/95 backdrop-blur-md border-t gold-hairline grid grid-cols-7 items-center"
        aria-label="Mobile Bottom Navigation"
      >
        {NAV_ITEMS.map((item) => {
          const Icon = item.Icon;
          const active = activeNav === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setActiveNav(item.id)}
              className={`h-full min-h-[44px] flex flex-col items-center justify-center gap-0.5 transition-colors cursor-pointer ${
                active ? 'text-[#F5E096]' : 'text-neutral-500 hover:text-neutral-200'
              }`}
            >
              <Icon className="h-4 w-4" aria-hidden="true" />
              <span className="text-[10px] font-medium tracking-tight truncate max-w-full px-0.5">
                {item.label}
              </span>
            </button>
          );
        })}
      </nav>
    </div>
  );
}
