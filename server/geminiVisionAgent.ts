import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import type {
  MobileAgentObservation,
  MobileAgentScreenType,
  MobileAgentUiNode,
} from '../src/shared/signalTypes.ts';

const GEMINI_VISION_MODEL = 'gemini-4-hydrogen';

const OBSERVATION_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    screenType: {
      type: Type.STRING,
      description:
        'One of: UNKNOWN, HOME_OR_OTHER_APP, LOGIN_OR_LOCKED, QUOTES, CHART, NEW_ORDER, TRADE_POSITIONS, HISTORY, DIALOG_RESULT',
    },
    accountLabel: {
      type: Type.STRING,
      nullable: true,
      description: 'Visible account login/server/title string or null if not shown.',
    },
    accountType: {
      type: Type.STRING,
      description: 'DEMO, REAL, or UNKNOWN strictly based on visible text.',
    },
    symbolVisible: {
      type: Type.STRING,
      nullable: true,
      description: 'Visible gold symbol such as XAUUSD or XAUUSDm, else null.',
    },
    visibleBid: {
      type: Type.NUMBER,
      nullable: true,
      description: 'Visible Bid price for XAUUSD or null.',
    },
    visibleAsk: {
      type: Type.NUMBER,
      nullable: true,
      description: 'Visible Ask price for XAUUSD or null.',
    },
    visibleVolumeText: {
      type: Type.STRING,
      nullable: true,
      description: 'Visible lot size text on order screen or null.',
    },
    visibleSlText: {
      type: Type.STRING,
      nullable: true,
      description: 'Visible Stop Loss input/value text or null.',
    },
    visibleTpText: {
      type: Type.STRING,
      nullable: true,
      description: 'Visible Take Profit input/value text or null.',
    },
    orderResultText: {
      type: Type.STRING,
      nullable: true,
      description: 'Exact visible order status/rejection message if shown, else null.',
    },
    ticketNumberVisible: {
      type: Type.STRING,
      nullable: true,
      description: 'Exact visible MT5 order/position ticket digits if shown, else null.',
    },
    openPositionSummary: {
      type: Type.STRING,
      nullable: true,
      description: 'Summary of visible open XAUUSD position(s) on Trade tab, else null.',
    },
    safetyAlert: {
      type: Type.STRING,
      nullable: true,
      description: 'Security or error dialog notice if screen is locked or rejected.',
    },
  },
  required: ['screenType', 'accountType'],
};

function sanitizeScreenType(raw: string | undefined): MobileAgentScreenType {
  const valid: MobileAgentScreenType[] = [
    'UNKNOWN',
    'HOME_OR_OTHER_APP',
    'LOGIN_OR_LOCKED',
    'QUOTES',
    'CHART',
    'NEW_ORDER',
    'TRADE_POSITIONS',
    'HISTORY',
    'DIALOG_RESULT',
  ];
  return valid.includes(raw as MobileAgentScreenType) ? (raw as MobileAgentScreenType) : 'UNKNOWN';
}

function extractPlausibleXauusdPrices(texts: string[]): { bid: number | null; ask: number | null } {
  const joined = texts.join(' ');
  const matches = joined.match(/\b([2-9]\d{3}\.\d{1,3})\b/g) ?? [];
  const nums = matches
    .map((m) => Number(m))
    .filter((n) => Number.isFinite(n) && n >= 1500 && n <= 10000);

  if (nums.length >= 2) {
    // Look for adjacent quote pair within realistic gold spread (<= $25)
    for (let i = 0; i < nums.length - 1; i++) {
      const a = nums[i];
      const b = nums[i + 1];
      if (b >= a && b - a <= 25) {
        return { bid: Number(a.toFixed(2)), ask: Number(b.toFixed(2)) };
      }
      if (a >= b && a - b <= 25) {
        return { bid: Number(b.toFixed(2)), ask: Number(a.toFixed(2)) };
      }
    }
  }
  if (nums.length === 1) {
    return { bid: Number(nums[0].toFixed(2)), ask: null };
  }
  return { bid: null, ask: null };
}

export function parseAccessibilityObservation(params: {
  detectedAppPackage: string | null;
  uiNodes: MobileAgentUiNode[];
  nowIso?: string;
}): MobileAgentObservation {
  const nowIso = params.nowIso ?? new Date().toISOString();
  const texts = params.uiNodes.map((n) => n.text.trim()).filter(Boolean);
  const lower = texts.join(' | ').toLowerCase();

  let screenType: MobileAgentScreenType = 'UNKNOWN';
  const isMt5Pkg =
    params.detectedAppPackage === 'net.metaquotes.metatrader5' ||
    lower.includes('metatrader') ||
    lower.includes('exness');

  if (
    lower.includes('pin') ||
    lower.includes('unlock') ||
    lower.includes('biometric') ||
    lower.includes('sign in') ||
    lower.includes('master password')
  ) {
    screenType = 'LOGIN_OR_LOCKED';
  } else if (!isMt5Pkg && params.detectedAppPackage) {
    screenType = 'HOME_OR_OTHER_APP';
  } else if (
    lower.includes('done') ||
    lower.includes('order is open') ||
    lower.includes('invalid stops') ||
    lower.includes('no money') ||
    lower.includes('not enough money') ||
    lower.includes('market is closed') ||
    lower.includes('requote') ||
    lower.includes('rejected')
  ) {
    screenType = 'DIALOG_RESULT';
  } else if (
    (lower.includes('buy') && lower.includes('sell')) &&
    (lower.includes('stop loss') || lower.includes('take profit') || lower.includes('market execution') || lower.includes('sl') || lower.includes('tp'))
  ) {
    screenType = 'NEW_ORDER';
  } else if (
    (lower.includes('balance') && lower.includes('equity')) ||
    lower.includes('positions') ||
    lower.includes('free margin')
  ) {
    screenType = 'TRADE_POSITIONS';
  } else if (lower.includes('history') && (lower.includes('profit') || lower.includes('deals'))) {
    screenType = 'HISTORY';
  } else if (lower.includes('quotes') || (lower.includes('spread') && lower.includes('xauusd'))) {
    screenType = 'QUOTES';
  } else if (lower.includes('chart') || (lower.includes('m1') && lower.includes('xauusd'))) {
    screenType = 'CHART';
  }

  let accountType: 'DEMO' | 'REAL' | 'UNKNOWN' = 'UNKNOWN';
  if (lower.includes('demo') || lower.includes('trial') || lower.includes('exness-mt5trial')) {
    accountType = 'DEMO';
  } else if (lower.includes('real') || lower.includes('exness-mt5real')) {
    accountType = 'REAL';
  }

  const accountLine =
    texts.find((t) => /exness|demo|real|trial|\b\d{6,10}\b/i.test(t) && !/xauusd/i.test(t)) ?? null;
  const symbolMatch = texts.join(' ').match(/\b(XAUUSD[a-z]?)\b/i);
  const symbolVisible = symbolMatch ? symbolMatch[1].toUpperCase() : null;

  const quoteTexts = texts.filter(
    (t) => !/^(?:sl|tp|stop\s*loss|take\s*profit|s\/l|t\/p)\b/i.test(t)
  );
  const { bid, ask } = extractPlausibleXauusdPrices(quoteTexts.length > 0 ? quoteTexts : texts);
  const visibleSpreadUsd =
    bid !== null && ask !== null && ask >= bid ? Number((ask - bid).toFixed(2)) : null;

  const ticketMatch = texts.join(' ').match(/(?:ticket|#|order)\s*[:#]?\s*(\d{5,14})/i);
  const ticketNumberVisible = ticketMatch ? ticketMatch[1] : null;

  const lotNode = texts.find((t) => /^\d+\.\d{2}$/.test(t) && Number(t) <= 50) ?? null;
  const slNode = texts.find((t) => /\bsl\b|stop loss/i.test(t)) ?? null;
  const tpNode = texts.find((t) => /\btp\b|take profit/i.test(t)) ?? null;

  const resultNode =
    texts.find((t) =>
      /(done|accepted|rejected|invalid stops|no money|not enough money|market closed|requote|open)/i.test(t)
    ) ?? null;

  const warnings: string[] = [];
  if (screenType === 'LOGIN_OR_LOCKED') {
    warnings.push('MT5 or phone authentication screen detected — user must unlock manually.');
  }

  return {
    observedAt: nowIso,
    source: 'ACCESSIBILITY_ONLY',
    detectedAppPackage: params.detectedAppPackage,
    screenType,
    accountLabel: accountLine,
    accountType,
    symbolVisible,
    visibleBid: bid,
    visibleAsk: ask,
    visibleSpreadUsd,
    visibleVolumeText: lotNode,
    visibleSlText: slNode,
    visibleTpText: tpNode,
    orderResultText: resultNode,
    ticketNumberVisible,
    openPositionSummary:
      screenType === 'TRADE_POSITIONS' && symbolVisible
        ? texts.filter((t) => /xauusd|buy|sell|\d+\.\d{2}/i.test(t)).slice(0, 5).join(' · ')
        : null,
    safetyAlert:
      screenType === 'LOGIN_OR_LOCKED'
        ? 'Authentication or lock screen visible — agent paused.'
        : null,
    warnings,
  };
}

export async function observeMt5Screen(params: {
  detectedAppPackage: string | null;
  uiNodes: MobileAgentUiNode[];
  screenshotBase64?: string;
  screenshotMimeType?: 'image/jpeg' | 'image/png';
  useGeminiVision?: boolean;
}): Promise<MobileAgentObservation> {
  const nowIso = new Date().toISOString();
  const baseObs = parseAccessibilityObservation({
    detectedAppPackage: params.detectedAppPackage,
    uiNodes: params.uiNodes,
    nowIso,
  });

  if (!params.screenshotBase64 || !params.useGeminiVision) {
    return baseObs;
  }

  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    return {
      ...baseObs,
      warnings: [
        ...baseObs.warnings,
        'GEMINI_API_KEY not configured; used Android Accessibility node extraction only.',
      ],
    };
  }

  const ai = new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });

  const prompt = [
    'You are inspecting an authorized Android MediaProjection screenshot + Accessibility node dump of MetaTrader 5 (Exness).',
    'STRICT ANTI-HALLUCINATION RULES:',
    '- Return ONLY facts directly visible on the screen image or Accessibility text list.',
    '- NEVER guess or invent missing Bid/Ask prices, account type, ticket numbers, SL/TP values, or order confirmations.',
    '- If the screen shows a PIN, biometric prompt, login password, or Android security dialog, set screenType="LOGIN_OR_LOCKED" and safetyAlert accordingly.',
    `Detected package: ${params.detectedAppPackage ?? 'unknown'}`,
    `Accessibility text nodes: ${JSON.stringify(params.uiNodes.slice(0, 60).map((n) => n.text))}`,
  ].join('\n');

  const response = await ai.models.generateContent({
    model: GEMINI_VISION_MODEL,
    contents: {
      parts: [
        {
          inlineData: {
            mimeType: params.screenshotMimeType ?? 'image/jpeg',
            data: params.screenshotBase64,
          },
        },
        { text: prompt },
      ],
    },
    config: {
      responseMimeType: 'application/json',
      responseSchema: OBSERVATION_SCHEMA,
      thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
    },
  });

  const rawText = (response.text ?? '').trim();
  if (!rawText) {
    throw new Error('Gemini Vision observer returned an empty response.');
  }

  const parsed = JSON.parse(rawText) as {
    screenType?: string;
    accountLabel?: string | null;
    accountType?: 'DEMO' | 'REAL' | 'UNKNOWN';
    symbolVisible?: string | null;
    visibleBid?: number | null;
    visibleAsk?: number | null;
    visibleVolumeText?: string | null;
    visibleSlText?: string | null;
    visibleTpText?: string | null;
    orderResultText?: string | null;
    ticketNumberVisible?: string | null;
    openPositionSummary?: string | null;
    safetyAlert?: string | null;
  };

  const bid =
    typeof parsed.visibleBid === 'number' && Number.isFinite(parsed.visibleBid)
      ? Number(parsed.visibleBid.toFixed(2))
      : baseObs.visibleBid;
  const ask =
    typeof parsed.visibleAsk === 'number' && Number.isFinite(parsed.visibleAsk)
      ? Number(parsed.visibleAsk.toFixed(2))
      : baseObs.visibleAsk;
  const spread = bid !== null && ask !== null && ask >= bid ? Number((ask - bid).toFixed(2)) : null;

  return {
    observedAt: nowIso,
    source: 'ACCESSIBILITY_PLUS_GEMINI_VISION',
    detectedAppPackage: params.detectedAppPackage,
    screenType: sanitizeScreenType(parsed.screenType),
    accountLabel: parsed.accountLabel ?? baseObs.accountLabel,
    accountType:
      parsed.accountType === 'DEMO' || parsed.accountType === 'REAL'
        ? parsed.accountType
        : baseObs.accountType,
    symbolVisible: parsed.symbolVisible ?? baseObs.symbolVisible,
    visibleBid: bid,
    visibleAsk: ask,
    visibleSpreadUsd: spread,
    visibleVolumeText: parsed.visibleVolumeText ?? baseObs.visibleVolumeText,
    visibleSlText: parsed.visibleSlText ?? baseObs.visibleSlText,
    visibleTpText: parsed.visibleTpText ?? baseObs.visibleTpText,
    orderResultText: parsed.orderResultText ?? baseObs.orderResultText,
    ticketNumberVisible: parsed.ticketNumberVisible ?? baseObs.ticketNumberVisible,
    openPositionSummary: parsed.openPositionSummary ?? baseObs.openPositionSummary,
    safetyAlert: parsed.safetyAlert ?? baseObs.safetyAlert,
    warnings: baseObs.warnings,
  };
}
