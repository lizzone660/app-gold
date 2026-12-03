import { createHash } from 'node:crypto';
import type { EconomicCalendarEvent } from '../src/shared/analysisTypes.ts';
import type {
  GoldNewsArticle,
  GoldNewsIntelligencePayload,
  NewsRelevance,
  NewsSourceDiagnostic,
} from '../src/shared/newsTypes.ts';
import { evaluateNewsBlackout } from '../src/shared/signalEngine.ts';
import type { NewsBlackoutConfig } from '../src/shared/signalTypes.ts';

function makeArticleId(prefix: string, url: string, pubMs: number): string {
  const hash = createHash('sha256').update(`${url}|${pubMs}`).digest('hex').slice(0, 16);
  return `${prefix}-${hash}`;
}

const BIQUOTE_BASE = 'https://biquote.io';
const GOOGLE_NEWS_GOLD_RSS =
  'https://news.google.com/rss/search?q=XAUUSD+OR+%22gold+price%22+OR+%22Federal+Reserve%22+bullion&hl=en-US&gl=US&ceid=US:en';
const FED_PRESS_RSS = 'https://www.federalreserve.gov/feeds/press_all.xml';

function decodeXmlEntities(text: string): string {
  return text
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractTag(block: string, tag: string): string {
  const m = block.match(new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${tag}>`, 'i'));
  return m ? decodeXmlEntities(m[1]) : '';
}

function parseRssItems(
  xml: string,
  sourceFeed: GoldNewsArticle['sourceFeed'],
  defaultPublisher: string
): GoldNewsArticle[] {
  const items: GoldNewsArticle[] = [];
  const matches = xml.match(/<item\b[\s\S]*?<\/item>/gi) ?? [];

  for (const rawItem of matches.slice(0, 25)) {
    const title = extractTag(rawItem, 'title');
    const url = extractTag(rawItem, 'link');
    const pubRaw = extractTag(rawItem, 'pubDate');
    const desc = extractTag(rawItem, 'description');
    const sourceTag = extractTag(rawItem, 'source') || defaultPublisher;

    if (!title || !url || !url.startsWith('http')) continue;
    const pubMs = Date.parse(pubRaw);
    if (!Number.isFinite(pubMs)) continue;

    const cleanTitle =
      sourceFeed === 'GOOGLE_NEWS_RSS' && title.includes(' - ')
        ? title.slice(0, title.lastIndexOf(' - ')).trim()
        : title;

    const { relevance, tags } = classifyGoldNews(`${cleanTitle} ${desc}`);
    items.push({
      id: makeArticleId(sourceFeed, url, pubMs),
      title: cleanTitle,
      summary: desc.slice(0, 240),
      url,
      publisher: sourceTag,
      sourceFeed,
      publishedAt: new Date(pubMs).toISOString(),
      relevance,
      tags,
    });
  }
  return items;
}

export function classifyGoldNews(text: string): {
  relevance: NewsRelevance;
  tags: string[];
} {
  const lower = text.toLowerCase();
  const tags: string[] = [];

  if (/\b(gold|xauusd|xau|bullion|precious metal|silver|xagusd|comex)\b/.test(lower)) {
    tags.push('Gold/Metals');
  }
  if (/\b(fed|fomc|powell|federal reserve|rate cut|rate hike|interest rate|monetary policy)\b/.test(lower)) {
    tags.push('Fed/Rates');
  }
  if (/\b(cpi|pce|inflation|ppi|yield|treasury|10-year|dollar|dxy|payroll|nfp|jobs|unemployment)\b/.test(lower)) {
    tags.push('USD/Macro');
  }
  if (/\b(geopolit|tariff|war|sanction|central bank|reserve)\b/.test(lower)) {
    tags.push('Macro Risk');
  }

  let relevance: NewsRelevance = 'BROADER_MARKET';
  if (tags.includes('Gold/Metals')) {
    relevance = 'GOLD_DIRECT';
  } else if (tags.includes('Fed/Rates') || tags.includes('USD/Macro') || tags.includes('Macro Risk')) {
    relevance = 'FED_MACRO';
  }

  return { relevance, tags: tags.length > 0 ? tags : ['Markets'] };
}

export class GoldNewsService {
  private cache: {
    fetchedAt: number;
    articles: GoldNewsArticle[];
    diagnostics: NewsSourceDiagnostic[];
  } | null = null;

  async fetchLiveNews(): Promise<{
    fetchedAt: string;
    articles: GoldNewsArticle[];
    diagnostics: NewsSourceDiagnostic[];
  }> {
    if (this.cache && Date.now() - this.cache.fetchedAt < 60_000) {
      return {
        fetchedAt: new Date(this.cache.fetchedAt).toISOString(),
        articles: this.cache.articles,
        diagnostics: this.cache.diagnostics,
      };
    }

    const nowIso = new Date().toISOString();
    const diagnostics: NewsSourceDiagnostic[] = [];
    const combined: GoldNewsArticle[] = [];

    const [bqRes, gNewsRes, fedRes] = await Promise.allSettled([
      fetch(`${BIQUOTE_BASE}/api/news/market?symbol=XAUUSD&language=en&country=US&maxResults=25`, {
        signal: AbortSignal.timeout(6000),
      }),
      fetch(GOOGLE_NEWS_GOLD_RSS, {
        signal: AbortSignal.timeout(6000),
        headers: { 'User-Agent': 'GoldIntelligencePro/1.0' },
      }),
      fetch(FED_PRESS_RSS, {
        signal: AbortSignal.timeout(6000),
        headers: { 'User-Agent': 'GoldIntelligencePro/1.0' },
      }),
    ]);

    // 1. BiQuote Market News API
    if (bqRes.status === 'fulfilled' && bqRes.value.ok) {
      try {
        const json = (await bqRes.value.json()) as Array<Record<string, unknown>>;
        let count = 0;
        if (Array.isArray(json)) {
          for (const item of json) {
            const title = typeof item.title === 'string' ? item.title.trim() : '';
            const url = typeof item.url === 'string' ? item.url.trim() : '';
            const pubDate = typeof item.publishedDate === 'string' ? item.publishedDate : '';
            const pubMs = Date.parse(pubDate);
            if (!title || !url || !Number.isFinite(pubMs)) continue;
            const summary = typeof item.description === 'string' ? item.description.slice(0, 240) : '';
            const publisher = typeof item.publisher === 'string' && item.publisher ? item.publisher : 'BiQuote News';
            const { relevance, tags } = classifyGoldNews(`${title} ${summary}`);
            combined.push({
              id: makeArticleId('BQ', url, pubMs),
              title,
              summary,
              url,
              publisher,
              sourceFeed: 'BIQUOTE_NEWS',
              publishedAt: new Date(pubMs).toISOString(),
              relevance,
              tags,
            });
            count += 1;
          }
        }
        diagnostics.push({
          source: 'BiQuote /api/news/market',
          ok: true,
          articleCount: count,
          fetchedAt: nowIso,
          error: null,
        });
      } catch (err) {
        diagnostics.push({
          source: 'BiQuote /api/news/market',
          ok: false,
          articleCount: 0,
          fetchedAt: nowIso,
          error: err instanceof Error ? err.message : 'JSON parse error',
        });
      }
    } else {
      diagnostics.push({
        source: 'BiQuote /api/news/market',
        ok: false,
        articleCount: 0,
        fetchedAt: nowIso,
        error:
          bqRes.status === 'fulfilled'
            ? `HTTP ${bqRes.value.status}`
            : bqRes.reason instanceof Error
              ? bqRes.reason.message
              : 'Request failed',
      });
    }

    // 2. Google News Gold / XAUUSD RSS
    if (gNewsRes.status === 'fulfilled' && gNewsRes.value.ok) {
      try {
        const xml = await gNewsRes.value.text();
        const parsed = parseRssItems(xml, 'GOOGLE_NEWS_RSS', 'Google News');
        combined.push(...parsed);
        diagnostics.push({
          source: 'Google News Gold/FOMC RSS',
          ok: true,
          articleCount: parsed.length,
          fetchedAt: nowIso,
          error: null,
        });
      } catch (err) {
        diagnostics.push({
          source: 'Google News Gold/FOMC RSS',
          ok: false,
          articleCount: 0,
          fetchedAt: nowIso,
          error: err instanceof Error ? err.message : 'RSS parse error',
        });
      }
    } else {
      diagnostics.push({
        source: 'Google News Gold/FOMC RSS',
        ok: false,
        articleCount: 0,
        fetchedAt: nowIso,
        error:
          gNewsRes.status === 'fulfilled'
            ? `HTTP ${gNewsRes.value.status}`
            : gNewsRes.reason instanceof Error
              ? gNewsRes.reason.message
              : 'Request failed',
      });
    }

    // 3. Federal Reserve Official Press Releases RSS
    if (fedRes.status === 'fulfilled' && fedRes.value.ok) {
      try {
        const xml = await fedRes.value.text();
        const parsed = parseRssItems(xml, 'FEDERAL_RESERVE_RSS', 'Federal Reserve Board');
        combined.push(...parsed);
        diagnostics.push({
          source: 'Federal Reserve Official RSS',
          ok: true,
          articleCount: parsed.length,
          fetchedAt: nowIso,
          error: null,
        });
      } catch (err) {
        diagnostics.push({
          source: 'Federal Reserve Official RSS',
          ok: false,
          articleCount: 0,
          fetchedAt: nowIso,
          error: err instanceof Error ? err.message : 'RSS parse error',
        });
      }
    } else {
      diagnostics.push({
        source: 'Federal Reserve Official RSS',
        ok: false,
        articleCount: 0,
        fetchedAt: nowIso,
        error:
          fedRes.status === 'fulfilled'
            ? `HTTP ${fedRes.value.status}`
            : fedRes.reason instanceof Error
              ? fedRes.reason.message
              : 'Request failed',
      });
    }

    // Deduplicate by normalized lowercase title and article ID, then sort Gold/Fed relevant newest-first
    const dedup = new Map<string, GoldNewsArticle>();
    const seenIds = new Set<string>();
    for (const art of combined) {
      const key = art.title.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 64);
      if (!dedup.has(key) && !seenIds.has(art.id)) {
        dedup.set(key, art);
        seenIds.add(art.id);
      }
    }

    const relevanceRank: Record<NewsRelevance, number> = {
      GOLD_DIRECT: 0,
      FED_MACRO: 1,
      BROADER_MARKET: 2,
    };

    const sorted = Array.from(dedup.values())
      .sort((a, b) => {
        const dateDiff = Date.parse(b.publishedAt) - Date.parse(a.publishedAt);
        if (Math.abs(dateDiff) > 6 * 3600_000) return dateDiff;
        const rDiff = relevanceRank[a.relevance] - relevanceRank[b.relevance];
        return rDiff !== 0 ? rDiff : dateDiff;
      })
      .slice(0, 40);

    this.cache = {
      fetchedAt: Date.now(),
      articles: sorted,
      diagnostics,
    };

    return {
      fetchedAt: nowIso,
      articles: sorted,
      diagnostics,
    };
  }

  async buildIntelligencePayload(params: {
    calendarEvents: EconomicCalendarEvent[];
    calendarAvailable: boolean;
    calendarError: string | null;
    blackoutConfig: NewsBlackoutConfig;
  }): Promise<GoldNewsIntelligencePayload> {
    const news = await this.fetchLiveNews();
    const blackoutStatus = evaluateNewsBlackout(
      params.calendarEvents,
      params.blackoutConfig,
      Date.now()
    );
    return {
      fetchedAt: news.fetchedAt,
      articles: news.articles,
      calendarEvents: params.calendarEvents,
      calendarAvailable: params.calendarAvailable,
      calendarError: params.calendarError,
      blackoutConfig: params.blackoutConfig,
      blackoutStatus,
      sourceDiagnostics: news.diagnostics,
    };
  }
}
