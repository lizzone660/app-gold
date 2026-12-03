import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { ConnectionHealth, NormalizedTick } from '../src/shared/marketTypes.ts';
import type {
  Mt5BridgeStatus,
  Mt5ControlSettings,
  Mt5ExecutionMode,
  Mt5ExecutionReceipt,
  Mt5Position,
  RiskManagementConfig,
  SignalDecisionSnapshot,
} from '../src/shared/signalTypes.ts';

interface PendingEaOrder {
  orderRefId: string;
  alertId: string;
  side: 'BUY' | 'SELL';
  symbol: string;
  lots: number;
  maxPrice: number;
  stopLoss: number;
  takeProfit: number;
  maxSlippageUsd: number;
  expiresAt: string;
  createdAt: string;
}

interface PersistedMt5State {
  settings: Mt5ControlSettings;
  demoBalanceUsd: number;
  positions: Mt5Position[];
  receipts: Mt5ExecutionReceipt[];
  executedAlertIds: string[];
  nextTicketSeq: number;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

export class Mt5ExecutionService {
  private readonly filePath: string;
  private settings: Mt5ControlSettings = {
    executionMode: 'DEMO',
    signalAlertsEnabled: true,
    autoExecutionEnabled: false,
    emergencyStop: false,
    brokerName: 'Exness (MT5 Bridge)',
    symbol: 'XAUUSD',
    leverage: 200,
    contractSizeOz: 100,
  };
  private demoBalanceUsd = 10_000;
  private positions: Mt5Position[] = [];
  private receipts: Mt5ExecutionReceipt[] = [];
  private executedAlertIds = new Set<string>();
  private nextTicketSeq = 100_001;

  // Live Exness EA telemetry (in-memory runtime heartbeat)
  private eaLastHeartbeatMs = 0;
  private eaAccountLogin: string | null = null;
  private eaAccountServer: string | null = null;
  private eaBid: number | null = null;
  private eaAsk: number | null = null;
  private eaBalanceUsd = 0;
  private eaEquityUsd = 0;
  private eaFreeMarginUsd = 0;
  private pendingEaOrders: PendingEaOrder[] = [];

  constructor(dataDir = path.resolve(process.cwd(), 'data')) {
    this.filePath = path.join(dataDir, 'mt5-state.json');
    this.load();
  }

  private load(): void {
    try {
      if (!fs.existsSync(this.filePath)) return;
      const raw = fs.readFileSync(this.filePath, 'utf8');
      const parsed = JSON.parse(raw) as Partial<PersistedMt5State>;
      if (parsed.settings) {
        // Always boot safely into DEMO unless user explicitly re-authorizes LIVE_EA
        this.settings = {
          ...this.settings,
          ...parsed.settings,
          executionMode: 'DEMO',
          autoExecutionEnabled: false,
        };
      }
      if (typeof parsed.demoBalanceUsd === 'number' && Number.isFinite(parsed.demoBalanceUsd)) {
        this.demoBalanceUsd = parsed.demoBalanceUsd;
      }
      if (Array.isArray(parsed.positions)) {
        this.positions = parsed.positions.slice(0, 200);
      }
      if (Array.isArray(parsed.receipts)) {
        this.receipts = parsed.receipts.slice(0, 100);
      }
      if (Array.isArray(parsed.executedAlertIds)) {
        this.executedAlertIds = new Set(parsed.executedAlertIds.slice(-300));
      }
      if (typeof parsed.nextTicketSeq === 'number' && Number.isFinite(parsed.nextTicketSeq)) {
        this.nextTicketSeq = parsed.nextTicketSeq;
      }
    } catch {
      // Fall back to clean defaults
    }
  }

  private save(): void {
    try {
      const dir = path.dirname(this.filePath);
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
      }
      const state: PersistedMt5State = {
        settings: this.settings,
        demoBalanceUsd: this.demoBalanceUsd,
        positions: this.positions.slice(0, 200),
        receipts: this.receipts.slice(0, 100),
        executedAlertIds: Array.from(this.executedAlertIds).slice(-300),
        nextTicketSeq: this.nextTicketSeq,
      };
      fs.writeFileSync(this.filePath, JSON.stringify(state, null, 2), 'utf8');
    } catch {
      // Non-fatal persistence error
    }
  }

  verifyEaSecret(bearerHeader: string | undefined): boolean {
    const expected = (process.env.MT5_EA_BRIDGE_SECRET ?? '').trim();
    if (!expected) return false;
    const token = (bearerHeader ?? '').replace(/^Bearer\s+/i, '').trim();
    if (!token) return false;
    const a = Buffer.from(token, 'utf8');
    const b = Buffer.from(expected, 'utf8');
    if (a.length !== b.length) return false;
    return crypto.timingSafeEqual(a, b);
  }

  hasLiveEaSecretConfigured(): boolean {
    return Boolean((process.env.MT5_EA_BRIDGE_SECRET ?? '').trim());
  }

  updateControlSettings(input: {
    signalAlertsEnabled?: boolean;
    autoExecutionEnabled?: boolean;
    executionMode?: Mt5ExecutionMode;
    confirmLiveAuthorization?: string;
    emergencyStop?: boolean;
    tick?: NormalizedTick | null;
  }): { ok: boolean; error?: string; status: Mt5BridgeStatus } {
    if (input.executionMode === 'LIVE_EA') {
      if (!this.hasLiveEaSecretConfigured()) {
        return {
          ok: false,
          error: 'MT5_EA_BRIDGE_SECRET is not configured in server secrets. Stay in DEMO mode until configured.',
          status: this.getStatus(input.tick ?? null),
        };
      }
      if (input.confirmLiveAuthorization !== 'AUTHORIZE_LIVE_EXNESS_EA') {
        return {
          ok: false,
          error: 'Explicit authorization confirmation is required before enabling LIVE_EA mode.',
          status: this.getStatus(input.tick ?? null),
        };
      }
      this.settings.executionMode = 'LIVE_EA';
    } else if (input.executionMode === 'DEMO') {
      this.settings.executionMode = 'DEMO';
    }

    if (typeof input.signalAlertsEnabled === 'boolean') {
      this.settings.signalAlertsEnabled = input.signalAlertsEnabled;
    }

    if (input.emergencyStop === true) {
      return {
        ok: true,
        status: this.triggerEmergencyStop(input.tick ?? null),
      };
    } else if (input.emergencyStop === false) {
      this.settings.emergencyStop = false;
    }

    if (typeof input.autoExecutionEnabled === 'boolean') {
      if (input.autoExecutionEnabled && this.settings.emergencyStop) {
        return {
          ok: false,
          error: 'Clear Emergency Stop before enabling Auto Execution.',
          status: this.getStatus(input.tick ?? null),
        };
      }
      this.settings.autoExecutionEnabled = input.autoExecutionEnabled;
    }

    this.save();
    return { ok: true, status: this.getStatus(input.tick ?? null) };
  }

  triggerEmergencyStop(tick: NormalizedTick | null): Mt5BridgeStatus {
    this.settings.emergencyStop = true;
    this.settings.autoExecutionEnabled = false;
    this.pendingEaOrders = [];

    const nowIso = new Date().toISOString();
    for (const pos of this.positions) {
      if (pos.status === 'OPEN' && pos.mode === 'DEMO') {
        const closePx =
          pos.side === 'BUY'
            ? (tick?.bid ?? pos.entryPrice)
            : (tick?.ask ?? pos.entryPrice);
        const diff = pos.side === 'BUY' ? closePx - pos.entryPrice : pos.entryPrice - closePx;
        const pnl = round2(diff * pos.lots * this.settings.contractSizeOz);
        pos.status = 'CLOSED';
        pos.closePrice = round2(closePx);
        pos.closedAt = nowIso;
        pos.realizedPnlUsd = pnl;
        pos.unrealizedPnlUsd = 0;
        this.demoBalanceUsd = round2(this.demoBalanceUsd + pnl);
      }
    }

    const stopReceipt: Mt5ExecutionReceipt = {
      id: `rcpt-estop-${Date.now()}`,
      timestamp: nowIso,
      alertId: 'EMERGENCY_STOP',
      side: 'BUY',
      mode: this.settings.executionMode,
      status: 'REJECTED',
      ticketId: null,
      requestedLots: 0,
      executedPrice: null,
      stopLoss: 0,
      takeProfit: 0,
      spreadUsd: tick?.spread ?? null,
      slippageUsd: null,
      message: 'EMERGENCY KILL SWITCH ACTIVATED: Auto-execution disabled, queue cleared, DEMO positions flattened.',
    };
    this.receipts = [stopReceipt, ...this.receipts].slice(0, 100);

    this.save();
    return this.getStatus(tick);
  }

  resetDemoAccount(balanceUsd = 10_000, tick: NormalizedTick | null = null): Mt5BridgeStatus {
    this.demoBalanceUsd = Math.max(100, round2(balanceUsd));
    this.positions = this.positions.filter((p) => p.mode !== 'DEMO');
    this.executedAlertIds.clear();
    this.settings.emergencyStop = false;
    this.save();
    return this.getStatus(tick);
  }

  markToMarket(tick: NormalizedTick | null): { closedSl: Mt5Position[]; closedTp: Mt5Position[] } {
    const closedSl: Mt5Position[] = [];
    const closedTp: Mt5Position[] = [];
    if (!tick) return { closedSl, closedTp };
    let changed = false;
    const nowIso = new Date().toISOString();

    for (const pos of this.positions) {
      if (pos.status !== 'OPEN' || pos.mode !== 'DEMO') continue;
      const markPx = pos.side === 'BUY' ? tick.bid : tick.ask;
      const diff = pos.side === 'BUY' ? markPx - pos.entryPrice : pos.entryPrice - markPx;
      pos.unrealizedPnlUsd = round2(diff * pos.lots * this.settings.contractSizeOz);

      const hitSl = pos.side === 'BUY' ? markPx <= pos.stopLoss : markPx >= pos.stopLoss;
      const hitTp = pos.side === 'BUY' ? markPx >= pos.takeProfit : markPx <= pos.takeProfit;

      if (hitSl || hitTp) {
        const fillPx = hitSl ? pos.stopLoss : pos.takeProfit;
        const closedDiff = pos.side === 'BUY' ? fillPx - pos.entryPrice : pos.entryPrice - fillPx;
        const pnl = round2(closedDiff * pos.lots * this.settings.contractSizeOz);
        pos.status = 'CLOSED';
        pos.closePrice = round2(fillPx);
        pos.closedAt = nowIso;
        pos.realizedPnlUsd = pnl;
        pos.unrealizedPnlUsd = 0;
        this.demoBalanceUsd = round2(this.demoBalanceUsd + pnl);
        changed = true;
        if (hitSl) {
          closedSl.push({ ...pos });
        } else {
          closedTp.push({ ...pos });
        }
      }
    }

    if (changed) {
      this.save();
    }
    return { closedSl, closedTp };
  }

  closeDemoPosition(ticketId: string, tick: NormalizedTick | null): { ok: boolean; error?: string; status: Mt5BridgeStatus } {
    const pos = this.positions.find((p) => p.ticketId === ticketId && p.status === 'OPEN');
    if (!pos) {
      return {
        ok: false,
        error: `Open position ${ticketId} not found.`,
        status: this.getStatus(tick),
      };
    }
    if (pos.mode !== 'DEMO') {
      return {
        ok: false,
        error: 'Live MT5 positions must be closed directly by the authenticated MT5 Expert Advisor.',
        status: this.getStatus(tick),
      };
    }
    const closePx = pos.side === 'BUY' ? (tick?.bid ?? pos.entryPrice) : (tick?.ask ?? pos.entryPrice);
    const diff = pos.side === 'BUY' ? closePx - pos.entryPrice : pos.entryPrice - closePx;
    const pnl = round2(diff * pos.lots * this.settings.contractSizeOz);
    pos.status = 'CLOSED';
    pos.closePrice = round2(closePx);
    pos.closedAt = new Date().toISOString();
    pos.realizedPnlUsd = pnl;
    pos.unrealizedPnlUsd = 0;
    this.demoBalanceUsd = round2(this.demoBalanceUsd + pnl);
    this.save();
    return { ok: true, status: this.getStatus(tick) };
  }

  getDailyRealizedPnlUsd(utcDate = new Date().toISOString().slice(0, 10)): number {
    return this.positions
      .filter((p) => p.status === 'CLOSED' && (p.closedAt ?? '').startsWith(utcDate))
      .reduce((sum, p) => sum + (p.realizedPnlUsd ?? 0), 0);
  }

  /**
   * Executes a qualified signal in DEMO or queues it for authenticated LIVE_EA execution
   * after applying all deterministic risk, freshness, spread, slippage, expiry, and margin checks.
   */
  executeSignalOrder(params: {
    snapshot: SignalDecisionSnapshot;
    tick: NormalizedTick | null;
    health: ConnectionHealth | null;
    riskConfig: RiskManagementConfig;
    requestedSide?: 'BUY' | 'SELL';
    requestedLots?: number;
    nowMs?: number;
  }): Mt5ExecutionReceipt {
    const {
      snapshot,
      tick,
      health,
      riskConfig,
      requestedSide,
      requestedLots,
      nowMs = Date.now(),
    } = params;
    const nowIso = new Date(nowMs).toISOString();
    const mode = this.settings.executionMode;
    const side: 'BUY' | 'SELL' =
      requestedSide ?? (snapshot.decision === 'SELL' ? 'SELL' : 'BUY');
    const lots = Math.max(
      0.01,
      Math.min(50, round2(requestedLots ?? snapshot.recommendedLots ?? 0.01))
    );
    const stopLoss = snapshot.stopLoss ?? 0;
    const takeProfit = snapshot.tp2 ?? snapshot.tp1 ?? 0;

    const reject = (message: string, spreadUsd: number | null = tick?.spread ?? null): Mt5ExecutionReceipt => {
      const receipt: Mt5ExecutionReceipt = {
        id: `rcpt-${nowMs}-${Math.floor(Math.random() * 1000)}`,
        timestamp: nowIso,
        alertId: snapshot.alertId,
        side,
        mode,
        status: 'REJECTED',
        ticketId: null,
        requestedLots: lots,
        executedPrice: null,
        stopLoss,
        takeProfit,
        spreadUsd,
        slippageUsd: null,
        message,
      };
      this.receipts = [receipt, ...this.receipts].slice(0, 100);
      this.save();
      return receipt;
    };

    if (this.settings.emergencyStop) {
      return reject('Blocked by Emergency Kill Switch.');
    }

    if (snapshot.buttonState !== 'CONFIRMED' || (snapshot.decision !== 'BUY' && snapshot.decision !== 'SELL')) {
      return reject(
        `Signal not confirmed (status: ${snapshot.buttonState} / ${snapshot.decision}). Strict 40-pip & 9-gate criteria required.`
      );
    }

    if (snapshot.decision !== side) {
      return reject(`Requested side ${side} does not match confirmed ${snapshot.decision} setup.`);
    }

    if (this.executedAlertIds.has(snapshot.alertId)) {
      return reject(`Duplicate-order protection: alert ${snapshot.alertId} already executed.`);
    }

    if (snapshot.expiresAt && nowMs > Date.parse(snapshot.expiresAt)) {
      return reject(`Signal expired at ${snapshot.expiresAt}. Re-evaluation required.`);
    }

    if (!health || health.status !== 'LIVE' || health.signalGate !== 'READY_PHASE1_MONITORING') {
      return reject(`Feed freshness gate rejected order (feed status: ${health?.status ?? 'DISCONNECTED'}).`);
    }

    const openCount = this.positions.filter((p) => p.status === 'OPEN').length;
    if (openCount >= riskConfig.maxOpenPositions) {
      return reject(`Max open positions reached (${openCount}/${riskConfig.maxOpenPositions}).`);
    }

    const activeBalance = mode === 'LIVE_EA' ? this.eaBalanceUsd : this.demoBalanceUsd;
    const dailyLossLimit = activeBalance * (riskConfig.maxDailyLossPct / 100);
    const realizedToday = this.getDailyRealizedPnlUsd(nowIso.slice(0, 10));
    if (dailyLossLimit > 0 && realizedToday <= -dailyLossLimit) {
      return reject(`Max daily loss limit reached ($${Math.abs(realizedToday).toFixed(2)}).`);
    }

    const eaFresh = this.eaLastHeartbeatMs > 0 && nowMs - this.eaLastHeartbeatMs < 15_000;
    const execBid = mode === 'LIVE_EA' && eaFresh && this.eaBid ? this.eaBid : tick?.bid ?? null;
    const execAsk = mode === 'LIVE_EA' && eaFresh && this.eaAsk ? this.eaAsk : tick?.ask ?? null;

    if (mode === 'LIVE_EA' && !eaFresh) {
      return reject('Exness MT5 Expert Advisor heartbeat is offline (>15s). Cannot submit live order.');
    }

    if (execBid === null || execAsk === null) {
      return reject('Live XAUUSD Bid/Ask price unavailable for execution validation.');
    }

    const liveSpread = round2(execAsk - execBid);
    if (liveSpread > riskConfig.maxSpreadUsd) {
      return reject(
        `Spread check failed: $${liveSpread.toFixed(2)} exceeds max $${riskConfig.maxSpreadUsd.toFixed(2)}.`,
        liveSpread
      );
    }

    const liveEntryPrice = side === 'BUY' ? execAsk : execBid;
    const slippageUsd =
      snapshot.entryPrice !== null
        ? round2(Math.abs(liveEntryPrice - snapshot.entryPrice))
        : 0;
    if (slippageUsd > riskConfig.maxSlippageUsd) {
      return reject(
        `Slippage protection: market moved $${slippageUsd.toFixed(2)} since signal (${snapshot.entryPrice} vs ${liveEntryPrice}), max $${riskConfig.maxSlippageUsd.toFixed(2)}.`,
        liveSpread
      );
    }

    if (
      stopLoss <= 0 ||
      takeProfit <= 0 ||
      (side === 'BUY' && (stopLoss >= liveEntryPrice - 0.3 || takeProfit <= liveEntryPrice + 0.3)) ||
      (side === 'SELL' && (stopLoss <= liveEntryPrice + 0.3 || takeProfit >= liveEntryPrice - 0.3))
    ) {
      return reject('Invalid broker-side SL/TP geometry relative to current Bid/Ask.', liveSpread);
    }

    const marginRequired = round2(
      (lots * this.settings.contractSizeOz * liveEntryPrice) / this.settings.leverage
    );
    const freeMargin =
      mode === 'LIVE_EA'
        ? this.eaFreeMarginUsd
        : Math.max(0, this.demoBalanceUsd - this.getDemoUsedMargin());

    if (marginRequired > freeMargin) {
      return reject(
        `Insufficient free margin: requires $${marginRequired.toFixed(2)}, available $${freeMargin.toFixed(2)}.`,
        liveSpread
      );
    }

    this.executedAlertIds.add(snapshot.alertId);

    if (mode === 'DEMO') {
      const ticketId = `MT5-DEMO-${this.nextTicketSeq++}`;
      const pos: Mt5Position = {
        ticketId,
        alertId: snapshot.alertId,
        side,
        lots,
        entryPrice: round2(liveEntryPrice),
        stopLoss: round2(stopLoss),
        takeProfit: round2(takeProfit),
        openedAt: nowIso,
        mode: 'DEMO',
        status: 'OPEN',
        unrealizedPnlUsd: round2(-liveSpread * lots * this.settings.contractSizeOz),
      };
      this.positions = [pos, ...this.positions].slice(0, 200);

      const receipt: Mt5ExecutionReceipt = {
        id: `rcpt-${nowMs}`,
        timestamp: nowIso,
        alertId: snapshot.alertId,
        side,
        mode: 'DEMO',
        status: 'FILLED_DEMO',
        ticketId,
        requestedLots: lots,
        executedPrice: round2(liveEntryPrice),
        stopLoss: round2(stopLoss),
        takeProfit: round2(takeProfit),
        spreadUsd: liveSpread,
        slippageUsd,
        message: `DEMO filled ${side} ${lots.toFixed(2)} XAUUSD @ $${liveEntryPrice.toFixed(2)} (SL $${stopLoss.toFixed(2)} / TP $${takeProfit.toFixed(2)}).`,
      };
      this.receipts = [receipt, ...this.receipts].slice(0, 100);
      this.save();
      return receipt;
    }

    // LIVE_EA mode: Queue authenticated order — NEVER mark filled until Exness EA returns MT5 ticket
    const orderRefId = `EA-REQ-${this.nextTicketSeq++}`;
    this.pendingEaOrders.push({
      orderRefId,
      alertId: snapshot.alertId,
      side,
      symbol: this.settings.symbol,
      lots,
      maxPrice: round2(liveEntryPrice),
      stopLoss: round2(stopLoss),
      takeProfit: round2(takeProfit),
      maxSlippageUsd: riskConfig.maxSlippageUsd,
      expiresAt: snapshot.expiresAt ?? new Date(nowMs + riskConfig.signalExpirySeconds * 1000).toISOString(),
      createdAt: nowIso,
    });

    const receipt: Mt5ExecutionReceipt = {
      id: `rcpt-${nowMs}`,
      timestamp: nowIso,
      alertId: snapshot.alertId,
      side,
      mode: 'LIVE_EA',
      status: 'QUEUED_FOR_EA',
      ticketId: null,
      requestedLots: lots,
      executedPrice: null,
      stopLoss: round2(stopLoss),
      takeProfit: round2(takeProfit),
      spreadUsd: liveSpread,
      slippageUsd,
      message: `Queued (${orderRefId}) for Exness MT5 EA confirmation. Awaiting MT5 ticket receipt.`,
    };
    this.receipts = [receipt, ...this.receipts].slice(0, 100);
    this.save();
    return receipt;
  }

  recordEaHeartbeat(payload: {
    login: string;
    server: string;
    bid: number;
    ask: number;
    balanceUsd: number;
    equityUsd: number;
    freeMarginUsd: number;
  }): void {
    this.eaLastHeartbeatMs = Date.now();
    this.eaAccountLogin = payload.login;
    this.eaAccountServer = payload.server;
    this.eaBid = payload.bid;
    this.eaAsk = payload.ask;
    this.eaBalanceUsd = payload.balanceUsd;
    this.eaEquityUsd = payload.equityUsd;
    this.eaFreeMarginUsd = payload.freeMarginUsd;
  }

  consumePendingEaOrders(): PendingEaOrder[] {
    if (this.settings.emergencyStop) {
      this.pendingEaOrders = [];
      return [];
    }
    const nowMs = Date.now();
    const valid = this.pendingEaOrders.filter((o) => Date.parse(o.expiresAt) > nowMs);
    this.pendingEaOrders = [];
    return valid;
  }

  confirmEaExecution(payload: {
    orderRefId: string;
    alertId: string;
    mt5TicketId: string | null;
    success: boolean;
    executedPrice: number | null;
    side: 'BUY' | 'SELL';
    lots: number;
    stopLoss: number;
    takeProfit: number;
    message: string;
  }): Mt5ExecutionReceipt {
    const nowIso = new Date().toISOString();
    if (payload.success && payload.mt5TicketId && payload.executedPrice !== null) {
      const pos: Mt5Position = {
        ticketId: payload.mt5TicketId,
        alertId: payload.alertId,
        side: payload.side,
        lots: payload.lots,
        entryPrice: payload.executedPrice,
        stopLoss: payload.stopLoss,
        takeProfit: payload.takeProfit,
        openedAt: nowIso,
        mode: 'LIVE_EA',
        status: 'OPEN',
        unrealizedPnlUsd: 0,
      };
      this.positions = [pos, ...this.positions].slice(0, 200);
    }

    const receipt: Mt5ExecutionReceipt = {
      id: `rcpt-ea-${Date.now()}`,
      timestamp: nowIso,
      alertId: payload.alertId,
      side: payload.side,
      mode: 'LIVE_EA',
      status: payload.success && payload.mt5TicketId ? 'FILLED_MT5' : 'REJECTED',
      ticketId: payload.mt5TicketId,
      requestedLots: payload.lots,
      executedPrice: payload.executedPrice,
      stopLoss: payload.stopLoss,
      takeProfit: payload.takeProfit,
      spreadUsd: null,
      slippageUsd: null,
      message: payload.message,
    };
    this.receipts = [receipt, ...this.receipts].slice(0, 100);
    this.save();
    return receipt;
  }

  private getDemoUsedMargin(): number {
    return this.positions
      .filter((p) => p.status === 'OPEN' && p.mode === 'DEMO')
      .reduce(
        (sum, p) =>
          sum + (p.lots * this.settings.contractSizeOz * p.entryPrice) / this.settings.leverage,
        0
      );
  }

  getStatus(tick: NormalizedTick | null): Mt5BridgeStatus {
    this.markToMarket(tick);
    const eaConnected = this.eaLastHeartbeatMs > 0 && Date.now() - this.eaLastHeartbeatMs < 15_000;
    const demoUnrealized = this.positions
      .filter((p) => p.status === 'OPEN' && p.mode === 'DEMO')
      .reduce((sum, p) => sum + p.unrealizedPnlUsd, 0);
    const demoEquityUsd = round2(this.demoBalanceUsd + demoUnrealized);
    const demoFreeMarginUsd = round2(Math.max(0, demoEquityUsd - this.getDemoUsedMargin()));

    return {
      settings: { ...this.settings },
      eaConnected,
      eaLastHeartbeatAt: this.eaLastHeartbeatMs > 0 ? new Date(this.eaLastHeartbeatMs).toISOString() : null,
      eaAccountLogin: this.eaAccountLogin,
      eaAccountServer: this.eaAccountServer,
      eaBid: this.eaBid,
      eaAsk: this.eaAsk,
      eaBalanceUsd: this.eaBalanceUsd,
      eaEquityUsd: this.eaEquityUsd,
      eaFreeMarginUsd: this.eaFreeMarginUsd,
      demoBalanceUsd: this.demoBalanceUsd,
      demoEquityUsd,
      demoFreeMarginUsd,
      openPositions: this.positions.filter((p) => p.status === 'OPEN'),
      recentReceipts: this.receipts.slice(0, 30),
      pendingEaOrdersCount: this.pendingEaOrders.length,
    };
  }
}
