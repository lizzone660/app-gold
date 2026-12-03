import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { parseAccessibilityObservation } from '../server/geminiVisionAgent.ts';
import { MobileAgentService } from '../server/mobileAgentService.ts';
import type { ConnectionHealth, NormalizedTick } from '../src/shared/marketTypes.ts';
import { DEFAULT_RISK_CONFIG, type SignalDecisionSnapshot } from '../src/shared/signalTypes.ts';

function makeTick(bid = 3870.0, ask = 3870.3): NormalizedTick {
  return {
    id: 'tk-1',
    symbol: 'XAUUSD',
    description: 'Gold vs US Dollar',
    bid,
    ask,
    mid: Number(((bid + ask) / 2).toFixed(2)),
    spread: Number((ask - bid).toFixed(2)),
    high: ask + 2,
    low: bid - 2,
    direction: 'UP',
    dayDiffPercent: 0.4,
    source: 'ScoreCM.com',
    exchange: 'OTC',
    providerTimestamp: new Date().toISOString(),
    providerTimestampMs: Date.now(),
    localReceiveTimestamp: new Date().toISOString(),
    localReceiveTimestampMs: Date.now(),
    quoteAgeMs: 120,
    marketState: 'open',
    transport: 'signalr',
  };
}

function makeHealth(status: ConnectionHealth['status'] = 'LIVE'): ConnectionHealth {
  return {
    status,
    transport: 'signalr',
    signalGate: status === 'LIVE' ? 'READY_PHASE1_MONITORING' : 'BLOCKED_STALE',
    provider: 'BiQuote',
    source: 'ScoreCM.com',
    exchange: 'OTC',
    symbolVerified: true,
    xauusdInActiveList: true,
    quoteAgeMs: 120,
    providerTimestamp: new Date().toISOString(),
    localReceiveTimestamp: new Date().toISOString(),
    clockSkewMs: 20,
    marketState: 'open',
    ticksReceived: 100,
    duplicatesRejected: 0,
    outOfOrderRejected: 0,
    invalidPayloadsRejected: 0,
    reconnectCount: 0,
    restFallbackActive: false,
    lastError: null,
    lastCheckedAt: new Date().toISOString(),
    policy: { targetLiveAgeMs: 2000, warnAfterMs: 2000, blockSignalsAfterMs: 5000 },
  };
}

function makeConfirmedBuySignal(nowMs = Date.now()): SignalDecisionSnapshot {
  return {
    id: `sig-${nowMs}`,
    alertId: `alert-${nowMs}-BUY`,
    timestamp: new Date(nowMs).toISOString(),
    barTime: Math.floor(nowMs / 1000),
    barOpenTime: new Date(nowMs).toISOString(),
    expiresAt: new Date(nowMs + 90_000).toISOString(),
    timeframe: 'M1',
    decision: 'BUY',
    buttonState: 'CONFIRMED',
    marketPower: {
      buyPowerPct: 76,
      sellPowerPct: 24,
      netAdvantagePct: 52,
      advantageLabel: 'BUY ADVANTAGE',
      confluenceScore: 8.2,
      adaptiveThreshold: 6.2,
      regime: 'TRENDING_BULL',
      mtfScore: 80,
      mtfAlignedCount: 5,
      mtfTotalCount: 5,
      familyScores: [],
    },
    entryPrice: 3870.3,
    stopLoss: 3868.3,
    tp1: 3872.3,
    tp2: 3874.8,
    tp3: 3876.8,
    slDistanceUsd: 2.0,
    pipConvention: '1 XAUUSD pip = $0.10',
    projectedMovePips: 45,
    stopLossPips: 20,
    tp1Pips: 20,
    tp2Pips: 45,
    tp3Pips: 65,
    riskRewardTp1: 1.0,
    riskRewardTp2: 2.25,
    riskRewardTp3: 3.25,
    recommendedLots: 0.2,
    riskUsd: 40,
    spreadUsd: 0.3,
    quoteAgeMs: 120,
    volatilityLabel: 'HIGH',
    qualificationChecklist: [],
    rationale: ['Strong bullish alignment'],
    invalidationCondition: 'Close below 3868.30',
    blockedReasons: [],
    blackoutStatus: {
      active: false,
      reason: null,
      triggerEvent: null,
      minutesRemaining: null,
      nextUpcomingEvent: null,
      minutesToNextEvent: null,
    },
    mtfSummary: [],
  };
}

test('MobileAgentService runs Exness MT5 DEMO workflow, blocks REAL account in DEMO guard, and requires 12/12 DEMO checks before LIVE_AUTHORIZED', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gip-mobile-'));
  try {
    const agent = new MobileAgentService(tmpDir);
    const tick = makeTick();
    const health = makeHealth('LIVE');
    const signal = makeConfirmedBuySignal();

    // Attempt LIVE_AUTHORIZED before 12 DEMO checks -> MUST be blocked
    const prematureLive = agent.startTradingOnPhone({
      safetyMode: 'LIVE_AUTHORIZED',
      confirmLivePhrase: 'AUTHORIZE_LIVE_MOBILE_TRADING',
    });
    assert.equal(prematureLive.ok, false);
    assert.ok(prematureLive.error?.includes('12 Exness MT5 DEMO verification tests'));

    // Start in DEMO mode
    const started = agent.startTradingOnPhone({
      safetyMode: 'DEMO',
      autoExecutePhoneOrders: true,
    });
    assert.equal(started.ok, true);
    assert.equal(started.status.currentStep, 'LAUNCH_MT5');
    assert.equal(started.status.pendingCommand?.actionType, 'LAUNCH_PACKAGE');

    // REAL account guard: if Exness REAL account detected while safetyMode=DEMO -> block execution
    const realObs = parseAccessibilityObservation({
      detectedAppPackage: 'net.metaquotes.metatrader5',
      uiNodes: [
        { text: 'Exness-MT5Real7' },
        { text: 'XAUUSD' },
        { text: 'Quotes' },
        { text: '3870.00' },
        { text: '3870.30' },
      ],
    });
    assert.equal(realObs.accountType, 'REAL');
    const blockedReal = agent.processObservation({
      observation: realObs,
      tick,
      health,
      signal,
      riskConfig: DEFAULT_RISK_CONFIG,
      openPositionsCount: 0,
    });
    assert.equal(blockedReal.nextCommand, null);

    // Exness DEMO Quotes screen -> navigate to New Order
    const demoQuotesObs = parseAccessibilityObservation({
      detectedAppPackage: 'net.metaquotes.metatrader5',
      uiNodes: [
        { text: 'Exness-MT5Trial8 Demo' },
        { text: 'Quotes' },
        { text: 'XAUUSD' },
        { text: 'Spread 30' },
        { text: '3870.00' },
        { text: '3870.30' },
      ],
    });
    assert.equal(demoQuotesObs.accountType, 'DEMO');
    assert.equal(demoQuotesObs.visibleBid, 3870.0);
    assert.equal(demoQuotesObs.visibleAsk, 3870.3);

    const step1 = agent.processObservation({
      observation: demoQuotesObs,
      tick,
      health,
      signal,
      riskConfig: DEFAULT_RISK_CONFIG,
      openPositionsCount: 0,
    });
    assert.equal(step1.nextCommand?.step, 'OPEN_ORDER_SCREEN');

    // New Order screen -> verify SL/TP & submit BUY
    const newOrderObs = parseAccessibilityObservation({
      detectedAppPackage: 'net.metaquotes.metatrader5',
      uiNodes: [
        { text: 'Exness-MT5Trial8 Demo' },
        { text: 'XAUUSD' },
        { text: 'Market Execution' },
        { text: '0.20' },
        { text: '3870.00' },
        { text: '3870.30' },
        { text: 'SL 3868.30' },
        { text: 'TP 3874.80' },
        { text: 'BUY' },
        { text: 'SELL' },
      ],
    });
    assert.equal(newOrderObs.screenType, 'NEW_ORDER');
    assert.equal(newOrderObs.visibleSpreadUsd, 0.3);

    const step2 = agent.processObservation({
      observation: newOrderObs,
      tick,
      health,
      signal,
      riskConfig: DEFAULT_RISK_CONFIG,
      openPositionsCount: 0,
    });
    assert.equal(step2.nextCommand?.step, 'SUBMIT_ORDER');
    assert.equal(step2.nextCommand?.side, 'BUY');

    // Uncertain dispatch result -> flags PENDING_VERIFICATION and blocks new trades until reconciled
    agent.reportActionDispatchResult({
      commandId: step2.nextCommand!.commandId,
      dispatched: false,
      uncertainReason: 'Tap uncertain before dialog loaded',
      alertId: signal.alertId,
      side: 'BUY',
      lots: 0.2,
    });
    assert.equal(agent.getStatus().currentStep, 'RECONCILE_UNCERTAIN_ORDER');
    assert.equal(agent.getStatus().uncertainOrders.length, 1);

    // Trade Positions tab with visible ticket resolves uncertain order
    const tradeTabObs = parseAccessibilityObservation({
      detectedAppPackage: 'net.metaquotes.metatrader5',
      uiNodes: [
        { text: 'Exness-MT5Trial8 Demo' },
        { text: 'Balance 10000.00' },
        { text: 'Equity 10005.00' },
        { text: 'XAUUSD buy 0.20 #99182736' },
      ],
    });
    const reconciled = agent.processObservation({
      observation: tradeTabObs,
      tick,
      health,
      signal,
      riskConfig: DEFAULT_RISK_CONFIG,
      openPositionsCount: 1,
    });
    assert.equal(reconciled.status.uncertainOrders[0].reconciliationStatus, 'CONFIRMED_FILLED');

    // Screen lock / PIN pauses agent safely
    const lockObs = parseAccessibilityObservation({
      detectedAppPackage: 'com.android.systemui',
      uiNodes: [{ text: 'Enter PIN to unlock' }],
    });
    assert.equal(lockObs.screenType, 'LOGIN_OR_LOCKED');
    const lockRes = agent.processObservation({
      observation: lockObs,
      tick,
      health,
      signal,
      riskConfig: DEFAULT_RISK_CONFIG,
      openPositionsCount: 1,
    });
    assert.equal(lockRes.status.currentStep, 'PAUSED_DISCONNECTED');
    assert.equal(lockRes.nextCommand, null);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
