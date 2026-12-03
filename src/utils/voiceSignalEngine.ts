import {
  DEFAULT_VOICE_SETTINGS,
  type VoiceAnnouncementEvent,
  type VoiceDetailLevel,
  type VoiceGenderPreference,
  type VoiceLanguage,
  type VoiceSettingsConfig,
} from '../shared/multiAiTypes';

function fmtPx(value: number | null | undefined): string {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 'unavailable';
  return value.toFixed(2);
}

function fmtNum(value: number | null | undefined, digits = 1): string {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '0';
  return value.toFixed(digits);
}

export function isWithinQuietHours(
  settings: VoiceSettingsConfig,
  nowDate = new Date()
): boolean {
  if (!settings.quietHoursEnabled) return false;
  const parseMin = (hhmm: string): number | null => {
    const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm.trim());
    if (!m) return null;
    const h = Number(m[1]);
    const min = Number(m[2]);
    if (h < 0 || h > 23 || min < 0 || min > 59) return null;
    return h * 60 + min;
  };
  const start = parseMin(settings.quietHoursStart);
  const end = parseMin(settings.quietHoursEnd);
  if (start === null || end === null || start === end) return false;
  const cur = nowDate.getHours() * 60 + nowDate.getMinutes();
  if (start < end) return cur >= start && cur < end;
  return cur >= start || cur < end;
}

export function shouldPlayVoiceEvent(
  event: VoiceAnnouncementEvent,
  settings: VoiceSettingsConfig,
  nowDate = new Date()
): boolean {
  if (!settings.enabled && !settings.soundAlertsEnabled && !settings.vibrationEnabled) {
    return false;
  }
  if (isWithinQuietHours(settings, nowDate)) return false;
  if (event.type === 'TRADE_EXECUTED' && !event.mt5ConfirmedOnly) return false;

  switch (event.type) {
    case 'BUY_CONFIRMED':
    case 'SELL_CONFIRMED':
      return settings.announceConfirmedSignals;
    case 'SIGNAL_INVALIDATED':
      return settings.announceInvalidated;
    case 'SIGNAL_EXPIRED':
      return settings.announceExpired;
    case 'TRADE_EXECUTED':
      return settings.announceTradeExecuted;
    case 'TRADE_REJECTED':
      return settings.announceTradeRejected;
    case 'SL_HIT':
    case 'TP_HIT':
      return settings.announceSlTpHits;
    case 'CONNECTION_LOST':
      return settings.announceConnectionLost;
    default:
      return true;
  }
}

export function formatVoiceScript(
  event: VoiceAnnouncementEvent,
  language: VoiceLanguage = 'en',
  detailLevel: VoiceDetailLevel = 'DETAILED'
): string {
  const entry = fmtPx(event.entryPrice);
  const sl = fmtPx(event.stopLoss);
  const tp = fmtPx(event.takeProfit);
  const pips = fmtNum(event.projectedPips, 1);
  const score = fmtNum(event.qualityScore, 1);

  if (detailLevel === 'QUICK') {
    if (language === 'sw') {
      switch (event.type) {
        case 'BUY_CONFIRMED':
          return 'NUNUA SASA! NUNUA SASA!';
        case 'SELL_CONFIRMED':
          return 'UZA SASA! UZA SASA!';
        case 'TRADE_EXECUTED':
          return `${event.decision} imethibitishwa.`;
        case 'TRADE_REJECTED':
          return 'Agizo limekataliwa.';
        case 'SL_HIT':
          return 'Stop loss imefikiwa.';
        case 'TP_HIT':
          return 'Take profit imefikiwa.';
        case 'CONNECTION_LOST':
          return 'Muunganisho umepotea.';
        case 'SIGNAL_INVALIDATED':
          return 'Ishara imebatilishwa.';
        case 'SIGNAL_EXPIRED':
          return 'Muda wa ishara umeisha.';
      }
    }
    switch (event.type) {
      case 'BUY_CONFIRMED':
        return 'BUY NOW! BUY NOW!';
      case 'SELL_CONFIRMED':
        return 'SELL NOW! SELL NOW!';
      case 'TRADE_EXECUTED':
        return `${event.decision} executed.`;
      case 'TRADE_REJECTED':
        return 'Order rejected.';
      case 'SL_HIT':
        return 'Stop loss hit.';
      case 'TP_HIT':
        return 'Take profit hit.';
      case 'CONNECTION_LOST':
        return 'Connection lost.';
      case 'SIGNAL_INVALIDATED':
        return 'Signal invalidated.';
      case 'SIGNAL_EXPIRED':
        return 'Signal expired.';
    }
  }

  if (language === 'sw') {
    switch (event.type) {
      case 'BUY_CONFIRMED':
        return `GOLD INTELLIGENCE PRO. NUNUA SASA! NUNUA SASA! XAUUSD bei ya kuingia ${entry}. Stop loss ${sl}. Take profit ${tp}. Lengo la pips ${pips}. Ubora wa ishara ${score} kati ya 10.`;
      case 'SELL_CONFIRMED':
        return `GOLD INTELLIGENCE PRO. UZA SASA! UZA SASA! XAUUSD bei ya kuingia ${entry}. Stop loss ${sl}. Take profit ${tp}. Lengo la pips ${pips}. Ubora wa ishara ${score} kati ya 10.`;
      case 'SIGNAL_INVALIDATED':
        return `GOLD INTELLIGENCE PRO. Ishara ya ${event.timeframe} imebatilishwa. ${event.reason}`;
      case 'SIGNAL_EXPIRED':
        return `GOLD INTELLIGENCE PRO. Muda wa ishara ya ${event.timeframe} umeisha kabla ya kuingia.`;
      case 'TRADE_EXECUTED':
        return `GOLD INTELLIGENCE PRO. Agizo la ${event.decision} limethibitishwa kwenye MT5${event.ticketId ? `, tiketi namba ${event.ticketId}` : ''}. Bei ${entry}.`;
      case 'TRADE_REJECTED':
        return `GOLD INTELLIGENCE PRO. Agizo limekataliwa. ${event.reason}`;
      case 'SL_HIT':
        return `GOLD INTELLIGENCE PRO. Tahadhari: Stop loss imefikiwa${event.ticketId ? ` kwa tiketi ${event.ticketId}` : ''}.`;
      case 'TP_HIT':
        return `GOLD INTELLIGENCE PRO. Hongera: Take profit imefikiwa${event.ticketId ? ` kwa tiketi ${event.ticketId}` : ''}.`;
      case 'CONNECTION_LOST':
        return `GOLD INTELLIGENCE PRO. Tahadhari: Muunganisho wa bei za XAUUSD umepotea.`;
    }
  }

  switch (event.type) {
    case 'BUY_CONFIRMED':
      return `GOLD INTELLIGENCE PRO. BUY NOW! BUY NOW! XAUUSD entry ${entry}. Stop loss ${sl}. Take profit ${tp}. Projected target ${pips} pips. Signal quality ${score} out of 10.`;
    case 'SELL_CONFIRMED':
      return `GOLD INTELLIGENCE PRO. SELL NOW! SELL NOW! XAUUSD entry ${entry}. Stop loss ${sl}. Take profit ${tp}. Projected target ${pips} pips. Signal quality ${score} out of 10.`;
    case 'SIGNAL_INVALIDATED':
      return `GOLD INTELLIGENCE PRO. Signal invalidated on ${event.timeframe}. ${event.reason}`;
    case 'SIGNAL_EXPIRED':
      return `GOLD INTELLIGENCE PRO. ${event.timeframe} signal expired before execution.`;
    case 'TRADE_EXECUTED':
      return `GOLD INTELLIGENCE PRO. ${event.decision} trade confirmed executed on MT5${event.ticketId ? `, ticket ${event.ticketId}` : ''}, at ${entry}. Stop loss ${sl}, take profit ${tp}.`;
    case 'TRADE_REJECTED':
      return `GOLD INTELLIGENCE PRO. Order rejected. ${event.reason}`;
    case 'SL_HIT':
      return `GOLD INTELLIGENCE PRO. Stop loss hit${event.ticketId ? ` on ticket ${event.ticketId}` : ''}.`;
    case 'TP_HIT':
      return `GOLD INTELLIGENCE PRO. Take profit hit${event.ticketId ? ` on ticket ${event.ticketId}` : ''}.`;
    case 'CONNECTION_LOST':
      return `GOLD INTELLIGENCE PRO. Warning: Live XAUUSD market connection lost.`;
  }
}

export function selectMatchingBrowserVoice(
  voices: SpeechSynthesisVoice[],
  language: VoiceLanguage,
  gender: VoiceGenderPreference
): SpeechSynthesisVoice | null {
  if (voices.length === 0) return null;
  const langPrefix = language === 'sw' ? 'sw' : 'en';
  const langVoices = voices.filter((v) => v.lang.toLowerCase().startsWith(langPrefix));
  const pool = langVoices.length > 0 ? langVoices : voices;

  if (gender === 'any') {
    return pool.find((v) => v.default) ?? pool[0] ?? null;
  }

  const femaleHints = /(female|samantha|victoria|karen|zira|hazel|susan|aria|jenny|natasha|google uk english female)/i;
  const maleHints = /(male|daniel|alex|david|mark|george|ryan|guy|christopher|google uk english male)/i;
  const matcher = gender === 'female' ? femaleHints : maleHints;
  return pool.find((v) => matcher.test(v.name)) ?? pool[0] ?? null;
}

class VoiceSignalEngine {
  private audioCtx: AudioContext | null = null;
  private activeRunToken = 0;

  private ensureAudioContext(): AudioContext | null {
    if (typeof window === 'undefined') return null;
    const Ctor =
      window.AudioContext ??
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return null;
    if (!this.audioCtx) {
      this.audioCtx = new Ctor();
    }
    if (this.audioCtx.state === 'suspended') {
      void this.audioCtx.resume().catch(() => undefined);
    }
    return this.audioCtx;
  }

  async playAlertPattern(
    kind: 'BUY' | 'SELL' | 'ALERT',
    beepFrequencyHz: number,
    volume: number
  ): Promise<void> {
    const ctx = this.ensureAudioContext();
    if (!ctx) return;

    const safeFreq = Math.max(300, Math.min(2400, beepFrequencyHz));
    const safeGain = Math.max(0.05, Math.min(0.65, volume * 0.45));
    const pattern: Array<{ freq: number; delayMs: number; durMs: number }> =
      kind === 'BUY'
        ? [
            { freq: safeFreq, delayMs: 0, durMs: 110 },
            { freq: Math.min(2400, safeFreq * 1.25), delayMs: 150, durMs: 120 },
            { freq: Math.min(2400, safeFreq * 1.5), delayMs: 310, durMs: 160 },
          ]
        : kind === 'SELL'
          ? [
              { freq: safeFreq, delayMs: 0, durMs: 120 },
              { freq: Math.max(300, safeFreq * 0.8), delayMs: 160, durMs: 120 },
              { freq: Math.max(300, safeFreq * 0.65), delayMs: 320, durMs: 180 },
            ]
          : [{ freq: safeFreq, delayMs: 0, durMs: 150 }];

    const now = ctx.currentTime;
    for (const p of pattern) {
      const start = now + p.delayMs / 1000;
      const stop = start + p.durMs / 1000;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = kind === 'SELL' ? 'sawtooth' : 'triangle';
      osc.frequency.setValueAtTime(p.freq, start);
      gain.gain.setValueAtTime(0.001, start);
      gain.gain.exponentialRampToValueAtTime(safeGain, start + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.001, stop);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(start);
      osc.stop(stop + 0.01);
    }

    await new Promise((r) => setTimeout(r, 520));
  }

  stopAnnouncement(): void {
    this.activeRunToken += 1;
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
  }

  private speakSingleUtterance(
    text: string,
    settings: VoiceSettingsConfig,
    runToken: number
  ): Promise<void> {
    return new Promise((resolve) => {
      if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
        resolve();
        return;
      }
      if (this.activeRunToken !== runToken) {
        resolve();
        return;
      }

      const utter = new SpeechSynthesisUtterance(text);
      utter.lang = settings.language === 'sw' ? 'sw-KE' : 'en-US';
      utter.rate = Math.max(0.6, Math.min(2.0, settings.speed));
      utter.volume = Math.max(0, Math.min(1, settings.volume));

      const voices = window.speechSynthesis.getVoices();
      const chosen = selectMatchingBrowserVoice(voices, settings.language, settings.voiceGender);
      if (chosen) {
        utter.voice = chosen;
      }

      utter.onend = () => resolve();
      utter.onerror = () => resolve();
      window.speechSynthesis.speak(utter);
    });
  }

  async announceEvent(
    event: VoiceAnnouncementEvent,
    settings: VoiceSettingsConfig = DEFAULT_VOICE_SETTINGS,
    options?: { bypassPolicyCheck?: boolean }
  ): Promise<boolean> {
    if (!options?.bypassPolicyCheck && !shouldPlayVoiceEvent(event, settings)) {
      return false;
    }

    this.stopAnnouncement();
    const token = this.activeRunToken;
    const beepKind =
      event.type === 'BUY_CONFIRMED'
        ? 'BUY'
        : event.type === 'SELL_CONFIRMED'
          ? 'SELL'
          : 'ALERT';

    const script = formatVoiceScript(
      event,
      settings.language,
      settings.detailLevel ?? 'QUICK'
    );
    const repeatCount =
      event.type === 'BUY_CONFIRMED' || event.type === 'SELL_CONFIRMED'
        ? Math.max(1, Math.min(5, settings.repetitions))
        : 1;

    if (
      settings.vibrationEnabled &&
      typeof navigator !== 'undefined' &&
      typeof navigator.vibrate === 'function'
    ) {
      navigator.vibrate(
        beepKind === 'BUY' ? [120, 60, 180] : beepKind === 'SELL' ? [200, 80, 200] : [140]
      );
    }

    if (options?.bypassPolicyCheck || settings.soundAlertsEnabled !== false) {
      await this.playAlertPattern(beepKind, settings.beepFrequencyHz, settings.volume);
    }

    if (options?.bypassPolicyCheck || settings.enabled) {
      for (let i = 0; i < repeatCount; i += 1) {
        if (this.activeRunToken !== token) break;
        await this.speakSingleUtterance(script, settings, token);
        if (i < repeatCount - 1 && this.activeRunToken === token) {
          await new Promise((r) => setTimeout(r, 250));
        }
      }
    }
    return true;
  }

  async testVoice(settings: VoiceSettingsConfig): Promise<void> {
    this.stopAnnouncement();
    const token = this.activeRunToken;
    const isQuick = (settings.detailLevel ?? 'QUICK') === 'QUICK';
    const text =
      settings.language === 'sw'
        ? isQuick
          ? 'Sauti iko tayari.'
          : 'GOLD INTELLIGENCE PRO. Jaribio la sauti linafanya kazi kikamilifu.'
        : isQuick
          ? 'Voice alerts active.'
          : 'GOLD INTELLIGENCE PRO. Voice alert engine test is active and calibrated.';
    await this.speakSingleUtterance(text, settings, token);
  }

  async testBuyAlert(settings: VoiceSettingsConfig): Promise<void> {
    await this.announceEvent(
      {
        id: `test-buy-${Date.now()}`,
        type: 'BUY_CONFIRMED',
        timestamp: new Date().toISOString(),
        timeframe: 'M1',
        symbol: 'XAUUSD',
        decision: 'BUY',
        entryPrice: 3872.4,
        stopLoss: 3869.8,
        takeProfit: 3877.6,
        projectedPips: 52.0,
        qualityScore: 8.6,
        ticketId: null,
        reason: 'Manual Voice BUY Test',
        mt5ConfirmedOnly: false,
      },
      settings,
      { bypassPolicyCheck: true }
    );
  }

  async testSellAlert(settings: VoiceSettingsConfig): Promise<void> {
    await this.announceEvent(
      {
        id: `test-sell-${Date.now()}`,
        type: 'SELL_CONFIRMED',
        timestamp: new Date().toISOString(),
        timeframe: 'M1',
        symbol: 'XAUUSD',
        decision: 'SELL',
        entryPrice: 3870.1,
        stopLoss: 3872.7,
        takeProfit: 3864.9,
        projectedPips: 52.0,
        qualityScore: 8.4,
        ticketId: null,
        reason: 'Manual Voice SELL Test',
        mt5ConfirmedOnly: false,
      },
      settings,
      { bypassPolicyCheck: true }
    );
  }
}

export const voiceSignalEngine = new VoiceSignalEngine();
