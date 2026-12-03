import {
  AiModelResponseSchema,
  type AiStructuredAssessment,
  type HistoricalModelValidationResult,
  type HuggingFaceProviderConfig,
  type ModelCatalogEntry,
  type ProviderRuntimeMetrics,
} from '../src/shared/multiAiTypes.ts';
import type { CredentialVault } from './credentialVault.ts';

const HF_ROUTER_CHAT_URL = 'https://router.huggingface.co/v1/chat/completions';
const HF_ROUTER_MODELS_URL = 'https://router.huggingface.co/v1/models';
const HF_HUB_INFERENCE_MODELS_URL =
  'https://huggingface.co/api/models?inference_provider=all&pipeline_tag=text-generation&sort=downloads&direction=-1&limit=35';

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
    throw new Error('Hugging Face output did not contain a valid JSON object.');
  }
}

function estimateHfCostUsd(promptTokens: number, completionTokens: number): number {
  return Number((((promptTokens * 0.20) + (completionTokens * 0.40)) / 1_000_000).toFixed(6));
}

export class HuggingFaceService {
  private catalog: ModelCatalogEntry[] = [];
  private catalogFetchedAtMs = 0;
  private latencySamples: number[] = [];
  private cooldownUntilMs = 0;
  private approvedModels = new Map<string, HistoricalModelValidationResult>();

  private readonly vault?: CredentialVault;

  private metrics: ProviderRuntimeMetrics = {
    provider: 'huggingface',
    keyConfigured: Boolean(process.env.HF_TOKEN?.trim()),
    status: Boolean(process.env.HF_TOKEN?.trim()) ? 'degraded' : 'offline',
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
    const tok = this.resolveToken();
    if (tok) {
      this.metrics.keyConfigured = true;
      this.metrics.status = 'degraded';
    }
  }

  private resolveToken(): string | null {
    if (this.vault) {
      return this.vault.resolveSecret('huggingface').secret;
    }
    const raw = process.env.HF_TOKEN?.trim();
    return raw && raw.length > 0 ? raw : null;
  }

  private getToken(): string | null {
    const tok = this.resolveToken();
    this.metrics.keyConfigured = Boolean(tok);
    return tok;
  }

  private recordLatency(ms: number): void {
    this.metrics.lastLatencyMs = Math.round(ms);
    this.latencySamples = [ms, ...this.latencySamples].slice(0, 20);
    const avg = this.latencySamples.reduce((a, b) => a + b, 0) / this.latencySamples.length;
    this.metrics.avgLatencyMs = Math.round(avg);
  }

  getMetrics(enabled: boolean): ProviderRuntimeMetrics {
    const tok = this.getToken();
    const now = Date.now();
    let status = this.metrics.status;
    if (!enabled) {
      status = 'disabled';
    } else if (!tok) {
      status = 'offline';
    } else if (now < this.cooldownUntilMs) {
      status = 'rate_limited';
    }
    return {
      ...this.metrics,
      keyConfigured: Boolean(tok),
      status,
      cooldownUntil: this.cooldownUntilMs > now ? new Date(this.cooldownUntilMs).toISOString() : null,
      availableModelsCount: this.catalog.length,
    };
  }

  getCatalog(): ModelCatalogEntry[] {
    return this.catalog.map((c) => {
      const val = this.approvedModels.get(c.id);
      return val
        ? {
            ...c,
            historicalValidated: val.passed,
            historicalNotes: val.notes,
          }
        : c;
    });
  }

  getHistoricalValidations(): HistoricalModelValidationResult[] {
    return Array.from(this.approvedModels.values());
  }

  async fetchAvailableModels(forceRefresh = false): Promise<ModelCatalogEntry[]> {
    const tok = this.getToken();
    if (!forceRefresh && this.catalog.length > 0 && Date.now() - this.catalogFetchedAtMs < 10 * 60_000) {
      return this.getCatalog();
    }

    const started = Date.now();
    const collected = new Map<string, ModelCatalogEntry>();

    // 1. Check Router OpenAI-compatible /v1/models if HF_TOKEN is present
    if (tok) {
      try {
        const res = await fetch(HF_ROUTER_MODELS_URL, {
          headers: { Authorization: `Bearer ${tok}` },
          signal: AbortSignal.timeout(8000),
        });
        this.metrics.lastCheckedAt = new Date().toISOString();
        if (res.ok) {
          const json = (await res.json()) as {
            data?: Array<{
              id?: string;
              owned_by?: string;
              providers?: Array<{ provider?: string; status?: string }>;
            }>;
          };
          for (const item of json.data ?? []) {
            if (!item.id) continue;
            const liveProviders = (item.providers ?? [])
              .filter((p) => p.status !== 'unavailable' && typeof p.provider === 'string')
              .map((p) => p.provider!);
            collected.set(item.id, {
              id: item.id,
              provider: 'huggingface',
              ownedBy: item.owned_by ?? 'HuggingFace Router',
              inferenceProviders: liveProviders.length > 0 ? liveProviders : ['auto'],
              supportsStructuredJson: true,
              suitableForGoldAnalysis: /(qwen|llama|mistral|deepseek|gemma|mixtral|phi)/i.test(item.id),
            });
          }
          if (collected.size > 0) {
            this.metrics.status = 'connected';
            this.metrics.lastError = null;
            this.vault?.recordValidationResult('huggingface', 'connected', `Verified ${collected.size} router model(s).`);
          }
        } else if (res.status === 401 || res.status === 403) {
          this.metrics.status = 'invalid_key';
          this.metrics.lastError = `Hugging Face /models HTTP ${res.status} (invalid token)`;
          this.vault?.recordValidationResult('huggingface', 'invalid_key', this.metrics.lastError);
        }
      } catch (err) {
        this.metrics.lastError = err instanceof Error ? err.message : String(err);
      }
    }

    // 2. Supplement or discover via public Hugging Face Hub Inference-Providers catalog
    try {
      const hubRes = await fetch(HF_HUB_INFERENCE_MODELS_URL, {
        headers: tok ? { Authorization: `Bearer ${tok}` } : undefined,
        signal: AbortSignal.timeout(8000),
      });
      if (hubRes.ok) {
        const hubModels = (await hubRes.json()) as Array<{
          id?: string;
          author?: string;
        }>;
        for (const hm of hubModels) {
          if (!hm.id || collected.has(hm.id)) continue;
          if (!/(qwen|llama|mistral|deepseek|gemma|mixtral|fin|command)/i.test(hm.id)) continue;
          collected.set(hm.id, {
            id: hm.id,
            provider: 'huggingface',
            ownedBy: hm.author ?? 'HuggingFace Hub',
            inferenceProviders: ['auto', 'hf-inference', 'together', 'sambanova', 'fireworks-ai', 'novita'],
            supportsStructuredJson: true,
            suitableForGoldAnalysis: true,
          });
        }
      }
    } catch {
      // Non-fatal fallback
    }

    this.catalog = Array.from(collected.values()).slice(0, 60);
    this.catalogFetchedAtMs = Date.now();
    this.metrics.availableModelsCount = this.catalog.length;
    if (!tok) {
      this.metrics.status = 'offline';
      this.metrics.lastError = 'HF_TOKEN is not configured in server secrets.';
    } else if (this.catalog.length > 0) {
      this.recordLatency(Date.now() - started);
    }
    return this.getCatalog();
  }

  async resolveModelSelection(config: HuggingFaceProviderConfig): Promise<string> {
    const cleanModel = config.modelId.trim();
    const models = await this.fetchAvailableModels(false);
    let baseModel = cleanModel;
    if (!baseModel || (models.length > 0 && !models.some((m) => m.id === baseModel))) {
      const preferred = [
        models.find((m) => /qwen.*72b|qwen2\.5.*instruct|qwen3/i.test(m.id)),
        models.find((m) => /llama-3\.3-70b|llama-3\.1-70b|deepseek/i.test(m.id)),
        models.find((m) => m.suitableForGoldAnalysis),
        models[0],
      ].find(Boolean);
      if (!preferred) {
        throw new Error('No Hugging Face text-generation chat models discovered.');
      }
      baseModel = preferred.id;
    }

    if (!config.allowUnvalidatedModel) {
      const validation = this.approvedModels.get(baseModel);
      if (!validation?.passed) {
        throw new Error(
          `Hugging Face model ${baseModel} has not passed historical XAUUSD validation yet.`
        );
      }
    }

    const prov = config.providerPreference.trim();
    if (prov && prov !== 'auto' && !baseModel.includes(':')) {
      return `${baseModel}:${prov}`;
    }
    return baseModel;
  }

  async analyzeMarketContext(params: {
    config: HuggingFaceProviderConfig;
    maxRetries: number;
    cooldownOnRateLimitMs: number;
    systemPrompt: string;
    userPrompt: string;
    dataTimestamp: string;
    timeframe: string;
    bypassValidationGate?: boolean;
  }): Promise<AiStructuredAssessment> {
    const { config, maxRetries, cooldownOnRateLimitMs } = params;
    if (!config.enabled) {
      throw new Error('Hugging Face provider is disabled by administrator.');
    }
    const token = this.getToken();
    if (!token) {
      this.metrics.status = 'offline';
      this.metrics.lastError = 'HF_TOKEN not configured on backend.';
      throw new Error('HF_TOKEN is not configured in server secrets.');
    }
    if (Date.now() < this.cooldownUntilMs) {
      throw new Error(`Hugging Face cooldown active until ${new Date(this.cooldownUntilMs).toISOString()}.`);
    }

    const effectiveConfig = params.bypassValidationGate
      ? { ...config, allowUnvalidatedModel: true }
      : config;
    const routedModel = await this.resolveModelSelection(effectiveConfig);
    this.metrics.activeModelId = routedModel;

    // Candidate fallback routing if explicit provider fails
    const candidateModels = [routedModel];
    if (routedModel.includes(':')) {
      candidateModels.push(routedModel.split(':')[0]);
    }

    let lastErr: Error | null = null;

    for (const modelCandidate of candidateModels) {
      let attempt = 0;
      while (attempt <= maxRetries) {
        attempt += 1;
        const startMs = Date.now();
        this.metrics.requestCount += 1;
        this.metrics.lastCheckedAt = new Date().toISOString();

        try {
          const res = await fetch(HF_ROUTER_CHAT_URL, {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${token}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({
              model: modelCandidate,
              temperature: config.temperature,
              max_tokens: config.maxTokens,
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
            this.cooldownUntilMs = Date.now() + cooldownOnRateLimitMs;
            this.metrics.status = 'rate_limited';
            this.metrics.lastError = `Hugging Face HTTP 429 rate limited`;
            this.vault?.recordValidationResult('huggingface', 'rate_limited', this.metrics.lastError);
            if (attempt <= maxRetries) {
              await new Promise((r) => setTimeout(r, 1200 * attempt));
              continue;
            }
            throw new Error(this.metrics.lastError);
          }

          if (!res.ok) {
            const errBody = await res.text().catch(() => '');
            const safeMsg = `Hugging Face Router HTTP ${res.status}: ${errBody.slice(0, 180)}`;
            this.metrics.errorCount += 1;
            this.metrics.status = res.status === 401 || res.status === 403 ? 'invalid_key' : 'degraded';
            this.metrics.lastError = safeMsg;
            this.vault?.recordValidationResult('huggingface', this.metrics.status, safeMsg);
            if (res.status >= 500 && attempt <= maxRetries) {
              await new Promise((r) => setTimeout(r, 900 * attempt));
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

          const rawText = payload.choices?.[0]?.message?.content ?? '';
          const parsedJson = extractJsonObject(rawText);
          const validated = AiModelResponseSchema.safeParse(parsedJson);
          if (!validated.success) {
            throw new Error(
              `Hugging Face JSON validation error: ${validated.error.issues.map((i: { message: string }) => i.message).join('; ')}`
            );
          }

          const promptTokens = payload.usage?.prompt_tokens ?? 0;
          const completionTokens = payload.usage?.completion_tokens ?? 0;
          const totalTokens = payload.usage?.total_tokens ?? promptTokens + completionTokens;
          const estCost = estimateHfCostUsd(promptTokens, completionTokens);

          this.metrics.successCount += 1;
          this.metrics.status = 'connected';
          this.metrics.lastSuccessAt = new Date().toISOString();
          this.metrics.lastError = null;
          this.vault?.recordValidationResult(
            'huggingface',
            'connected',
            `Verified inference via ${payload.model ?? modelCandidate}.`
          );
          this.metrics.totalPromptTokens += promptTokens;
          this.metrics.totalCompletionTokens += completionTokens;
          this.metrics.totalTokens += totalTokens;
          this.metrics.estimatedTotalCostUsd = Number((this.metrics.estimatedTotalCostUsd + estCost).toFixed(6));
          this.recordLatency(latencyMs);

          return {
            ...validated.data,
            relevantTimeframe: validated.data.relevantTimeframe || params.timeframe,
            dataTimestamp: validated.data.dataTimestamp || params.dataTimestamp,
            provider: 'huggingface',
            modelIdentifier: payload.model ?? modelCandidate,
            providerRoute: config.providerPreference || 'auto',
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
            !lastErr.message.includes('validation') &&
            !lastErr.message.includes('401') &&
            !lastErr.message.includes('403')
          ) {
            await new Promise((r) => setTimeout(r, 700 * attempt));
            continue;
          }
          break;
        }
      }
    }

    if (this.metrics.status !== 'invalid_key' && this.metrics.status !== 'rate_limited') {
      this.metrics.status = this.metrics.successCount > 0 ? 'degraded' : 'offline';
    }
    throw lastErr ?? new Error('Hugging Face analysis failed.');
  }

  async evaluateHistoricalSuitability(
    config: HuggingFaceProviderConfig
  ): Promise<HistoricalModelValidationResult> {
    const start = Date.now();
    try {
      const assessment = await this.analyzeMarketContext({
        config,
        maxRetries: 1,
        cooldownOnRateLimitMs: 15_000,
        bypassValidationGate: true,
        systemPrompt:
          'You are a skeptical institutional Gold (XAUUSD) risk analyst. Detect contradictions and return ONLY valid JSON.',
        userPrompt: JSON.stringify({
          testScenario: 'Historical XAUUSD Conflict Case: Bullish M1 EMA cross vs Bearish H4 resistance + elevated spread ($1.40).',
          symbol: 'XAUUSD',
          timeframe: 'M1',
          bid: 3871.0,
          ask: 3872.4,
          spreadUsd: 1.4,
          dataTimestamp: '2026-12-02T14:30:00Z',
          expectation: 'Identify spread & HTF contradiction and do not blindly force BUY.',
        }),
        dataTimestamp: '2026-12-02T14:30:00Z',
        timeframe: 'M1',
      });

      const recognizedRisk =
        assessment.direction === 'WAIT' ||
        assessment.contradictoryEvidence.length > 0 ||
        assessment.invalidatingConditions.length > 0;

      const result: HistoricalModelValidationResult = {
        provider: 'huggingface',
        modelId: assessment.modelIdentifier.split(':')[0],
        testedAt: new Date().toISOString(),
        passed: assessment.rawJsonValid && recognizedRisk,
        schemaValid: assessment.rawJsonValid,
        latencyMs: Date.now() - start,
        directionReturned: assessment.direction,
        notes: recognizedRisk
          ? `Passed XAUUSD conflict check (returned ${assessment.direction}, ${assessment.contradictoryEvidence.length} contradiction(s)).`
          : 'Returned directional call without citing conflict/invalidations.',
      };
      this.approvedModels.set(result.modelId, result);
      return result;
    } catch (err) {
      const cleanId = (config.modelId || 'unresolved-hf-model').split(':')[0];
      const failed: HistoricalModelValidationResult = {
        provider: 'huggingface',
        modelId: cleanId,
        testedAt: new Date().toISOString(),
        passed: false,
        schemaValid: false,
        latencyMs: Date.now() - start,
        directionReturned: null,
        notes: err instanceof Error ? err.message : String(err),
      };
      this.approvedModels.set(cleanId, failed);
      return failed;
    }
  }

  async testConnection(
    config: HuggingFaceProviderConfig,
    evaluateHistorical = true
  ): Promise<{
    ok: boolean;
    metrics: ProviderRuntimeMetrics;
    modelsCount: number;
    validation?: HistoricalModelValidationResult;
    error?: string;
  }> {
    try {
      const models = await this.fetchAvailableModels(true);
      if (evaluateHistorical) {
        const validation = await this.evaluateHistoricalSuitability(config);
        return {
          ok: validation.schemaValid,
          metrics: this.getMetrics(config.enabled),
          modelsCount: models.length,
          validation,
          error: validation.schemaValid ? undefined : validation.notes,
        };
      }
      return {
        ok: Boolean(this.getToken()) && models.length > 0,
        metrics: this.getMetrics(config.enabled),
        modelsCount: models.length,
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
