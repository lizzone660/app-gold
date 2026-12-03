let sharedAudioCtx: AudioContext | null = null;

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const AudioCtor =
    window.AudioContext ??
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtor) return null;
  if (!sharedAudioCtx) {
    sharedAudioCtx = new AudioCtor();
  }
  return sharedAudioCtx;
}

export async function unlockAlertAudio(): Promise<boolean> {
  try {
    const ctx = getAudioContext();
    if (!ctx) return false;
    if (ctx.state === 'suspended') {
      await ctx.resume();
    }
    return ctx.state === 'running';
  } catch {
    return false;
  }
}

function playBeepSequence(tones: Array<{ freq: number; delayMs: number; durationMs: number; type: OscillatorType }>): boolean {
  try {
    const ctx = getAudioContext();
    if (!ctx) return false;
    if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => undefined);
    }
    const baseTime = ctx.currentTime + 0.01;
    for (const t of tones) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = t.type;
      osc.frequency.setValueAtTime(t.freq, baseTime + t.delayMs / 1000);

      const startSec = baseTime + t.delayMs / 1000;
      const endSec = startSec + t.durationMs / 1000;
      gain.gain.setValueAtTime(0.001, startSec);
      gain.gain.exponentialRampToValueAtTime(0.18, startSec + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.001, endSec);

      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(startSec);
      osc.stop(endSec + 0.02);
    }
    return true;
  } catch {
    return false;
  }
}

/**
 * Distinct ascending triple chime for qualified BUY NOW setups.
 */
export function playBuyConfirmTone(): boolean {
  return playBeepSequence([
    { freq: 784, delayMs: 0, durationMs: 95, type: 'triangle' },
    { freq: 988, delayMs: 115, durationMs: 95, type: 'triangle' },
    { freq: 1318, delayMs: 230, durationMs: 150, type: 'sine' },
  ]);
}

/**
 * Distinct descending sharp alert chime for qualified SELL NOW setups.
 */
export function playSellConfirmTone(): boolean {
  return playBeepSequence([
    { freq: 659, delayMs: 0, durationMs: 95, type: 'sawtooth' },
    { freq: 523, delayMs: 115, durationMs: 95, type: 'sawtooth' },
    { freq: 392, delayMs: 230, durationMs: 160, type: 'triangle' },
  ]);
}

export function triggerAlertVibration(side: 'BUY' | 'SELL'): void {
  try {
    if (typeof navigator === 'undefined' || typeof navigator.vibrate !== 'function') return;
    if (side === 'BUY') {
      navigator.vibrate([110, 50, 110, 50, 180]);
    } else {
      navigator.vibrate([180, 60, 180, 60, 240]);
    }
  } catch {
    // Vibration not permitted or unavailable
  }
}
