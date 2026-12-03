import {
  AiModelResponseSchema,
  type AiStructuredAssessment,
  type GroqProviderConfig,
  type ModelCatalogEntry,
  type ProviderRuntimeMetrics,
} from '../src/shared/multiAiTypes.ts';
import type { CredentialVault } from './credentialVault.ts';

const GROQ_CHAT_URL = 'https://api.groq.com/openai/v1/chat/completions';
const GROQ_MODELS_URL = 'https://api.groq.com/openai/v1/models';

const NON_CHAT_PREFIXES = ['whisper-', 'distil-whisper-', 'playai-tts', 'canopylabs/orpheus'];

function isChatCapableGroqModel(id: string): boolean {
  const lower = id.toLowerCase();
  if (NON_CHAT_PREFIXES.some((p) => lower.startsWith(p))) return false;
  if (lower.includes('guard') && !lower.includes('llama')) return false;
  return true;
}

function estimateGroqCostUsd(modelId: string, promptTokens: number, completionTokens: number): number {
  const lower = modelId.toLowerCase();
  // Conservative public list-tier estimates ($ per 1M tokens)
  const inPerM = lower.includes('70b') || lower.includes('120b') ? 0.59 : 0.15;
  const outPerM = lower.includes('70b') || lower.includes('120b') ? 0.79 : 0.30;
  return Number((((promptTokens * inPerM) + (completionTokens * outPerM)) / 1_000_000).toFixed(6));
}

function extractJsonObject(raw: string): unknown {
  const trimmed = raw.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : trimmed;
  try {
    return JSON.parse(candidate);
  } catch {
    const first = candidate.indexOf('{');
    const last = candidate.lastIndexOf('}');
    if (first >= 0 && last > first) {
      return JSON.parse(candidate.slice(first, last + 1));
    }
    throw new Error('Groq output did not contain a valid JSON object.');
  }
}

export class GroqService {
  private catalog: ModelCatalogEntry[] = [];
  private catalogFetchedAtMs = 0;
  private latencySamples: number[] = [];
  private cooldownUntilMs = 0;

  private readonly vault?: CredentialVault;

  private metrics: ProviderRuntimeMetrics = {
    provider: 'groq',
    keyConfigured: Boolean(process.env.GROQ_API_KEY?.trim()),
    status: Boolean(process.env.GROQ_API_KEY?.trim()) ? 'degraded' : 'offline',
    lastCheckedAt: null,
    lastSuccessAt: null,
    lastLatencyMs: null,
    avgLatencyMs: null,
    requestCount: 0,
    successCount: 0,
    errorCount: 0,
    rateLimitCount: 0,
    cooldownUntil: null,
    totalPromptTokens: 0,
    totalCompletionTokens: 0,
    totalTokens: 0,
    estimatedTotalCostUsd: 0,
    activeModelId: null,
    lastError: null,
    availableModelsCount: 0,
  };

  constructor(vault?: CredentialVault) {
    this.vault = vault;
    const key = this.resolveKey();
    if (key) {
      this.metrics.keyConfigured = true;
      this.metrics.status = 'degraded';
    }
  }

  private resolveKey(): string | null {
    if (this.vault) {
      return this.vault.resolveSecret('groq').secret;
    }
    const raw = process.env.GROQ_API_KEY?.trim();
    return raw && raw.length > 0 ? raw : null;
  }

  private getApiKey(): string | null {
    const key = this.resolveKey();
    this.metrics.keyConfigured = Boolean(key);
    return key;
  }

  private recordLatency(ms: number): void {
    this.metrics.lastLatencyMs = Math.round(ms);
    this.latencySamples = [ms, ...this.latencySamples].slice(0, 20);
    const avg = this.latencySamples.reduce((a, b) => a + b, 0) / this.latencySamples.length;
    this.metrics.avgLatencyMs = Math.round(avg);
  }

  getMetrics(enabled: boolean): ProviderRuntimeMetrics {
    const key = this.getApiKey();
    const now = Date.now();
    let status = this.metrics.status;
    if (!enabled) {
      status = 'disabled';
    } else if (!key) {
      status = 'offline';
    } else if (now < this.cooldownUntilMs) {
      status = 'rate_limited';
    }
    return {
      ...this.metrics,
      keyConfigured: Boolean(key),
      status,
      cooldownUntil: this.cooldownUntilMs > now ? new Date(this.cooldownUntilMs).toISOString() : null,
      availableModelsCount: this.catalog.length,
    };
  }

  getCatalog(): ModelCatalogEntry[] {
    return [...this.catalog];
  }

  async fetchAvailableModels(forceRefresh = false): Promise<ModelCatalogEntry[]> {
    const apiKey = this.getApiKey();
    if (!apiKey) {
      this.metrics.status = 'offline';
      this.metrics.lastError = 'GROQ_API_KEY is not configured in server secrets.';
      this.catalog = [];
      return [];
    }

    if (!forceRefresh && this.catalog.length > 0 && Date.now() - this.catalogFetchedAtMs < 10 * 60_000) {
      return [...this.catalog];
    }

    const started = Date.now();
    try {
      const res = await fetch(GROQ_MODELS_URL, {
        headers: {
          Authorization: `Bearer ${apiKey}`,
        },
        signal: AbortSignal.timeout(8000),
      });
      this.metrics.lastCheckedAt = new Date().toISOString();
      if (!res.ok) {
        const msg = `Groq /models HTTP ${res.status}`;
        if (res.status === 401 || res.status === 403) {
          this.metrics.status = 'invalid_key';
        } else if (res.status === 429) {
          this.metrics.status = 'rate_limited';
        } else {
          this.metrics.status = 'degraded';
        }
        this.metrics.lastError = msg;
        this.vault?.recordValidationResult('groq', this.metrics.status, msg);
        throw new Error(msg);
      }

      const json = (await res.json()) as {
        data?: Array<{
          id?: string;
          owned_by?: string;
          active?: boolean;
          context_window?: number;
        }>;
      };

      const entries: ModelCatalogEntry[] = (json.data ?? [])
        .filter((m) => typeof m.id === 'string' && m.active !== false && isChatCapableGroqModel(m.id))
        .map((m) => ({
          id: m.id!,
          provider: 'groq' as const,
          ownedBy: m.owned_by ?? 'Groq',
          contextWindow: typeof m.context_window === 'number' ? m.context_window : null,
          supportsStructuredJson: true,
          suitableForGoldAnalysis: true,
        }))
        .sort((a, b) => a.id.localeCompare(b.id));

      this.catalog = entries;
      this.catalogFetchedAtMs = Date.now();
      this.metrics.availableModelsCount = entries.length;
      this.metrics.status = entries.length > 0 ? 'connected' : 'degraded';
      this.metrics.lastError = null;
      this.vault?.recordValidationResult('groq', this.metrics.status, `Discovered ${entries.length} Groq chat models.`);
      this.recordLatency(Date.now() - started);
      return [...entries];
    } catch (err) {
      this.metrics.lastError = err instanceof Error ? err.message : String(err);
      if (this.metrics.status !== 'invalid_key' && this.metrics.status !== 'rate_limited') {
        this.metrics.status = 'degraded';
      }
      return [...this.catalog];
    }
  }

  async resolveModelId(preferredModelId: string): Promise<string> {
    const clean = preferredModelId.trim();
    const models = await this.fetchAvailableModels(false);
    if (clean && (models.length === 0 || models.some((m) => m.id === clean))) {
      return clean;
    }
    const ranked = [
      models.find((m) => m.id.toLowerCase().includes('llama-3.3-70b')),
      models.find((m) => m.id.toLowerCase().includes('qwen') || m.id.toLowerCase().includes('deepseek')),
      models.find((m) => m.id.toLowerCase().includes('llama-3.1-8b')),
      models[0],
    ].find(Boolean);
    if (!ranked) {
      throw new Error('No active Groq chat models returned from /openai/v1/models.');
    }
    return ranked.id;
  }

  async analyzeMarketContext(params: {
    config: GroqProviderConfig;
    maxRetries: number;
    cooldownOnRateLimitMs: number;
    systemPrompt: string;
    userPrompt: string;
    dataTimestamp: string;
    timeframe: string;
  }): Promise<AiStructuredAssessment> {
    const { config, maxRetries, cooldownOnRateLimitMs } = params;
    if (!config.enabled) {
      throw new Error('Groq provider is disabled by administrator.');
    }
    const apiKey = this.getApiKey();
    if (!apiKey) {
      this.metrics.status = 'offline';
      this.metrics.lastError = 'GROQ_API_KEY not configured on backend.';
      throw new Error('GROQ_API_KEY is not configured in server secrets.');
    }
    if (Date.now() < this.cooldownUntilMs) {
      throw new Error(`Groq rate-limit cooldown active until ${new Date(this.cooldownUntilMs).toISOString()}.`);
    }

    const modelId = await this.resolveModelId(config.modelId);
    this.metrics.activeModelId = modelId;

    let attempt = 0;
    let lastErr: Error | null = null;

    while (attempt <= maxRetries) {
      attempt += 1;
      const startMs = Date.now();
      this.metrics.requestCount += 1;
      this.metrics.lastCheckedAt = new Date().toISOString();

      try {
        const res = await fetch(GROQ_CHAT_URL, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${apiKey}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            model: modelId,
            temperature: config.temperature,
            max_tokens: config.maxTokens,
            response_format: { type: 'json_object' },
            messages: [
              { role: 'system', content: params.systemPrompt },
              { role: 'user', content: params.userPrompt },
            ],
          }),
          signal: AbortSignal.timeout(config.timeoutMs),
        });

        const latencyMs = Date.now() - startMs;

        if (res.status === 429) {
          this.metrics.rateLimitCount += 1;
          this.metrics.errorCount += 1;
          const retryAfterSec = Number(res.headers.get('retry-after') ?? 0);
          const waitMs = retryAfterSec > 0 ? retryAfterSec * 1000 : cooldownOnRateLimitMs;
          this.cooldownUntilMs = Date.now() + waitMs;
          this.metrics.status = 'rate_limited';
          this.metrics.lastError = `Groq HTTP 429 rate limited (cooldown ${Math.round(waitMs / 1000)}s)`;
          this.vault?.recordValidationResult('groq', 'rate_limited', this.metrics.lastError);
          if (attempt <= maxRetries) {
            await new Promise((r) => setTimeout(r, Math.min(2000 * attempt, 5000)));
            continue;
          }
          throw new Error(this.metrics.lastError);
        }

        if (!res.ok) {
          const errText = await res.text().catch(() => '');
          const safeMsg = `Groq API HTTP ${res.status}: ${errText.slice(0, 180)}`;
          this.metrics.errorCount += 1;
          if (res.status === 401 || res.status === 403) {
            this.metrics.status = 'invalid_key';
          } else {
            this.metrics.status = 'degraded';
          }
          this.metrics.lastError = safeMsg;
          this.vault?.recordValidationResult('groq', this.metrics.status, safeMsg);
          if (res.status >= 500 && attempt <= maxRetries) {
            await new Promise((r) => setTimeout(r, 800 * attempt));
            continue;
          }
          throw new Error(safeMsg);
        }

        const payload = (await res.json()) as {
          model?: string;
          choices?: Array<{ message?: { content?: string } }>;
          usage?: {
            prompt_tokens?: number;
            completion_tokens?: number;
            total_tokens?: number;
          };
        };

        const rawContent = payload.choices?.[0]?.message?.content ?? '';
        const parsedJson = extractJsonObject(rawContent);
        const validated = AiModelResponseSchema.safeParse(parsedJson);
        if (!validated.success) {
          throw new Error(
            `Groq JSON schema mismatch: ${validated.error.issues.map((i: { message: string }) => i.message).join('; ')}`
          );
        }

        const promptTokens = payload.usage?.prompt_tokens ?? 0;
        const completionTokens = payload.usage?.completion_tokens ?? 0;
        const totalTokens = payload.usage?.total_tokens ?? promptTokens + completionTokens;
        const estCost = estimateGroqCostUsd(payload.model ?? modelId, promptTokens, completionTokens);

        this.metrics.successCount += 1;
        this.metrics.status = 'connected';
        this.metrics.lastSuccessAt = new Date().toISOString();
        this.metrics.lastError = null;
        this.vault?.recordValidationResult('groq', 'connected', `Verified with ${payload.model ?? modelId}.`);
        this.metrics.totalPromptTokens += promptTokens;
        this.metrics.totalCompletionTokens += completionTokens;
        this.metrics.totalTokens += totalTokens;
        this.metrics.estimatedTotalCostUsd = Number((this.metrics.estimatedTotalCostUsd + estCost).toFixed(6));
        this.recordLatency(latencyMs);

        return {
          ...validated.data,
          relevantTimeframe: validated.data.relevantTimeframe || params.timeframe,
          dataTimestamp: validated.data.dataTimestamp || params.dataTimestamp,
          provider: 'groq',
          modelIdentifier: payload.model ?? modelId,
          providerRoute: 'groq-api',
          evaluatedAt: new Date().toISOString(),
          latencyMs,
          promptTokens,
          completionTokens,
          totalTokens,
          estimatedCostUsd: estCost,
          rawJsonValid: true,
          isProbabilityClaim: false,
          error: null,
        };
      } catch (err) {
        lastErr = err instanceof Error ? err : new Error(String(err));
        this.metrics.errorCount += 1;
        this.metrics.lastError = lastErr.message;
        if (
          attempt <= maxRetries &&
          !lastErr.message.includes('schema mismatch') &&
          !lastErr.message.includes('401') &&
          !lastErr.message.includes('403')
        ) {
          await new Promise((r) => setTimeout(r, 600 * attempt));
          continue;
        }
        break;
      }
    }

    if (this.metrics.status !== 'invalid_key' && this.metrics.status !== 'rate_limited') {
      this.metrics.status = this.metrics.successCount > 0 ? 'degraded' : 'offline';
    }
    throw lastErr ?? new Error('Groq analysis failed.');
  }

  async testConnection(config: GroqProviderConfig): Promise<{
    ok: boolean;
    metrics: ProviderRuntimeMetrics;
    modelsCount: number;
    sampleAssessment?: AiStructuredAssessment;
    error?: string;
  }> {
    try {
      const models = await this.fetchAvailableModels(true);
      const sample = await this.analyzeMarketContext({
        config,
        maxRetries: 1,
        cooldownOnRateLimitMs: 15_000,
        systemPrompt:
          'You are an institutional XAUUSD analyst. Return ONLY strict JSON matching the schema. Do not claim 100% probability.',
        userPrompt: JSON.stringify({
          task: 'Connection & structured JSON health check for XAUUSD M1.',
          symbol: 'XAUUSD',
          timeframe: 'M1',
          bid: 3870.10,
          ask: 3870.35,
          dataTimestamp: new Date().toISOString(),
          requiredFields: [
            'direction (BUY|SELL|WAIT)',
            'reasoningSummary',
            'supportingEvidence',
            'contradictoryEvidence',
            'invalidatingConditions',
            'suggestedEntryZone',
            'suggestedStopLoss',
            'suggestedTakeProfitLevels',
            'estimatedTargetDistancePips',
            'relevantTimeframe',
            'dataTimestamp',
            'missingInformation',
          ],
        }),
        dataTimestamp: new Date().toISOString(),
        timeframe: 'M1',
      });
      return {
        ok: true,
        metrics: this.getMetrics(config.enabled),
        modelsCount: models.length,
        sampleAssessment: sample,
      };
    } catch (err) {
      return {
        ok: false,
        metrics: this.getMetrics(config.enabled),
        modelsCount: this.catalog.length,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }
}
