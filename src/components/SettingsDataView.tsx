import { CheckCircle2, RefreshCw, Save } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import type {
  BiQuoteSymbolMeta,
  ConnectionHealth,
  FreshnessPolicyUpdateInput,
} from '../shared/marketTypes';
import { StatusBadge } from './StatusBadge';

interface SettingsDataViewProps {
  health: ConnectionHealth | null;
  symbolMeta: BiQuoteSymbolMeta | null;
  timeMode: 'local' | 'utc';
  onChangeTimeMode: (mode: 'local' | 'utc') => void;
  showBidAskLines: boolean;
  onToggleBidAskLines: () => void;
  showTickVolume: boolean;
  onToggleTickVolume: () => void;
  onUpdatePolicy: (input: FreshnessPolicyUpdateInput) => Promise<ConnectionHealth>;
  onResync: () => Promise<void>;
}

export function SettingsDataView({
  health,
  symbolMeta,
  timeMode,
  onChangeTimeMode,
  showBidAskLines,
  onToggleBidAskLines,
  showTickVolume,
  onToggleTickVolume,
  onUpdatePolicy,
  onResync,
}: SettingsDataViewProps) {
  const [targetSec, setTargetSec] = useState(
    health ? String(health.policy.targetLiveAgeMs / 1000) : '2'
  );
  const [warnSec, setWarnSec] = useState(
    health ? String(health.policy.warnAfterMs / 1000) : '2'
  );
  const [blockSec, setBlockSec] = useState(
    health ? String(health.policy.blockSignalsAfterMs / 1000) : '5'
  );
  const [saving, setSaving] = useState(false);
  const [resyncing, setResyncing] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);

  useEffect(() => {
    if (health) {
      setTargetSec(String(health.policy.targetLiveAgeMs / 1000));
      setWarnSec(String(health.policy.warnAfterMs / 1000));
      setBlockSec(String(health.policy.blockSignalsAfterMs / 1000));
    }
  }, [health]);

  const handleSavePolicy = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setFeedback(null);
    try {
      await onUpdatePolicy({
        targetLiveAgeMs: Math.round(Number(targetSec) * 1000),
        warnAfterMs: Math.round(Number(warnSec) * 1000),
        blockSignalsAfterMs: Math.round(Number(blockSec) * 1000),
      });
      setFeedback('Freshness policy updated and applied to live feed gate.');
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Failed to update policy');
    } finally {
      setSaving(false);
    }
  };

  const handleResync = async () => {
    setResyncing(true);
    setFeedback(null);
    try {
      await onResync();
      setFeedback('BiQuote symbol metadata and M1 historical candles resynchronized.');
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Resync failed');
    } finally {
      setResyncing(false);
    }
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
      {/* Freshness Policy & Preferences */}
      <section className="rounded-lg border gold-hairline bg-[#0D0F14] p-4 sm:p-5">
        <h2 className="font-display text-base font-semibold text-neutral-100">
          Freshness Policy & Display Preferences
        </h2>
        <p className="mt-1 text-xs text-neutral-400">
          Configure quote-age safety thresholds enforced by the Node.js market validation engine.
        </p>

        <form onSubmit={handleSavePolicy} className="mt-4 space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <label className="block">
              <span className="block text-xs text-neutral-300 mb-1">Target Live Age (s)</span>
              <input
                type="number"
                step="0.5"
                min="0.5"
                max="10"
                value={targetSec}
                onChange={(e) => setTargetSec(e.target.value)}
                className="w-full px-3 py-2 min-h-[40px] rounded border border-white/15 bg-[#090B0E] font-tabular text-sm text-neutral-100 focus:outline-none focus:border-[#D4AF37]"
              />
            </label>
            <label className="block">
              <span className="block text-xs text-neutral-300 mb-1">Warning After (s)</span>
              <input
                type="number"
                step="0.5"
                min="0.5"
                max="15"
                value={warnSec}
                onChange={(e) => setWarnSec(e.target.value)}
                className="w-full px-3 py-2 min-h-[40px] rounded border border-white/15 bg-[#090B0E] font-tabular text-sm text-neutral-100 focus:outline-none focus:border-[#D4AF37]"
              />
            </label>
            <label className="block">
              <span className="block text-xs text-neutral-300 mb-1">Block Signals After (s)</span>
              <input
                type="number"
                step="0.5"
                min="1"
                max="30"
                value={blockSec}
                onChange={(e) => setBlockSec(e.target.value)}
                className="w-full px-3 py-2 min-h-[40px] rounded border border-white/15 bg-[#090B0E] font-tabular text-sm text-neutral-100 focus:outline-none focus:border-[#D4AF37]"
              />
            </label>
          </div>

          <div className="pt-3 border-t border-white/8 flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="text-xs font-medium text-neutral-200">Timestamp Display</div>
              <div className="text-[11px] text-neutral-400">
                Switch chart and tick tape timestamps between Local and UTC
              </div>
            </div>
            <div className="flex items-center gap-1 p-1 rounded bg-[#090B0E] border border-white/10">
              <button
                type="button"
                onClick={() => onChangeTimeMode('local')}
                className={`px-3 py-1.5 min-h-[34px] text-xs font-medium rounded transition-colors cursor-pointer ${
                  timeMode === 'local' ? 'gold-active-tab border' : 'text-neutral-400 hover:text-white'
                }`}
              >
                Local
              </button>
              <button
                type="button"
                onClick={() => onChangeTimeMode('utc')}
                className={`px-3 py-1.5 min-h-[34px] text-xs font-medium rounded transition-colors cursor-pointer ${
                  timeMode === 'utc' ? 'gold-active-tab border' : 'text-neutral-400 hover:text-white'
                }`}
              >
                UTC
              </button>
            </div>
          </div>

          <div className="pt-3 border-t border-white/8 flex flex-wrap items-center justify-between gap-3">
            <span className="text-xs text-neutral-200">Show Bid / Ask Price Lines on Chart</span>
            <button
              type="button"
              onClick={onToggleBidAskLines}
              className={`px-3 py-1.5 min-h-[36px] text-xs rounded border cursor-pointer ${
                showBidAskLines
                  ? 'border-[#10B981]/50 bg-[#10B981]/15 text-[#A7F3D0]'
                  : 'border-white/15 text-neutral-400'
              }`}
            >
              {showBidAskLines ? 'Enabled' : 'Disabled'}
            </button>
          </div>

          <div className="pt-3 border-t border-white/8 flex flex-wrap items-center justify-between gap-3">
            <span className="text-xs text-neutral-200">Show Tick Volume Histogram (OTC)</span>
            <button
              type="button"
              onClick={onToggleTickVolume}
              className={`px-3 py-1.5 min-h-[36px] text-xs rounded border cursor-pointer ${
                showTickVolume
                  ? 'border-[#10B981]/50 bg-[#10B981]/15 text-[#A7F3D0]'
                  : 'border-white/15 text-neutral-400'
              }`}
            >
              {showTickVolume ? 'Enabled' : 'Disabled'}
            </button>
          </div>

          <div className="pt-3 flex flex-wrap items-center gap-3">
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 min-h-[40px] rounded border border-[#D4AF37]/60 bg-[#D4AF37]/15 text-[#F5E096] text-xs font-semibold hover:bg-[#D4AF37]/25 transition-colors flex items-center gap-2 cursor-pointer disabled:opacity-50"
            >
              <Save className="h-3.5 w-3.5" aria-hidden="true" />
              {saving ? 'Saving...' : 'Save Freshness Policy'}
            </button>

            <button
              type="button"
              disabled={resyncing}
              onClick={handleResync}
              className="px-4 py-2 min-h-[40px] rounded border border-white/15 text-neutral-200 text-xs font-medium hover:bg-white/5 transition-colors flex items-center gap-2 cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${resyncing ? 'animate-spin' : ''}`} aria-hidden="true" />
              {resyncing ? 'Resyncing...' : 'Resync BiQuote Feed'}
            </button>
          </div>

          {feedback && (
            <p className="text-xs text-[#E8C968]" role="status">
              {feedback}
            </p>
          )}
        </form>
      </section>

      {/* Provider Diagnostics & Verification */}
      <section className="rounded-lg border gold-hairline bg-[#0D0F14] p-4 sm:p-5">
        <div className="flex items-center justify-between gap-2 pb-3 border-b border-white/8">
          <div>
            <h2 className="font-display text-base font-semibold text-neutral-100">
              BiQuote Data Source Verification
            </h2>
            <p className="text-xs text-neutral-400">
              Live schema and instrument verification for XAUUSD
            </p>
          </div>
          {health && <StatusBadge status={health.status} quoteAgeMs={health.quoteAgeMs} />}
        </div>

        <dl className="divide-y divide-white/6 text-xs mt-2">
          <div className="py-2.5 flex items-center justify-between gap-2">
            <dt className="text-neutral-400">Primary Data Provider</dt>
            <dd className="text-neutral-100 font-medium">BiQuote Public Market Data</dd>
          </div>
          <div className="py-2.5 flex items-center justify-between gap-2">
            <dt className="text-neutral-400">Streaming Hub</dt>
            <dd className="font-tabular text-neutral-300">https://biquote.io/hubs/tick</dd>
          </div>
          <div className="py-2.5 flex items-center justify-between gap-2">
            <dt className="text-neutral-400">XAUUSD Symbol Verified</dt>
            <dd className="flex items-center gap-1.5 text-neutral-200">
              <CheckCircle2
                className={`h-3.5 w-3.5 ${health?.symbolVerified ? 'text-[#10B981]' : 'text-[#EF4444]'}`}
                aria-hidden="true"
              />
              <span>{health?.symbolVerified ? 'Verified (/api/symbols/XAUUSD)' : 'Unverified'}</span>
            </dd>
          </div>
          <div className="py-2.5 flex items-center justify-between gap-2">
            <dt className="text-neutral-400">Active Instrument List</dt>
            <dd className="text-neutral-200">
              {health?.xauusdInActiveList ? 'Confirmed in /api/active' : 'Not currently listed'}
            </dd>
          </div>
          <div className="py-2.5 flex items-center justify-between gap-2">
            <dt className="text-neutral-400">Feed Source / Exchange</dt>
            <dd className="font-tabular text-neutral-200">
              {symbolMeta?.source ?? health?.source ?? '—'} · {symbolMeta?.exchange ?? health?.exchange ?? 'OTC'}
            </dd>
          </div>
          <div className="py-2.5 flex items-center justify-between gap-2">
            <dt className="text-neutral-400">Contract Specifications</dt>
            <dd className="font-tabular text-neutral-200">
              {symbolMeta
                ? `${symbolMeta.contractSize} oz/lot · Tick ${symbolMeta.tickSize} ($${symbolMeta.tickValue})`
                : 'Loading...'}
            </dd>
          </div>
          <div className="py-2.5 flex items-center justify-between gap-2">
            <dt className="text-neutral-400">Diagnostics Counters</dt>
            <dd className="font-tabular text-neutral-300">
              {health?.ticksReceived ?? 0} valid · {health?.duplicatesRejected ?? 0} dup ·{' '}
              {health?.outOfOrderRejected ?? 0} ooo · {health?.invalidPayloadsRejected ?? 0} err ·{' '}
              {health?.reconnectCount ?? 0} reconnects
            </dd>
          </div>
          {health?.lastError && (
            <div className="py-2.5 flex items-start justify-between gap-2">
              <dt className="text-neutral-400 shrink-0">Last Notice</dt>
              <dd className="text-right text-[#F59E0B] break-all">{health.lastError}</dd>
            </div>
          )}
        </dl>

        <div className="mt-4 pt-3 border-t border-white/8 text-[11px] text-neutral-400 leading-relaxed">
          Data Integrity Policy: BiQuote provides indicative OTC broker quotes (volume = 0; tick
          volume represents broker tick updates, not centralized COMEX exchange volume). Delayed or
          cached quotes are never presented as live prices.
        </div>
      </section>
    </div>
  );
}
