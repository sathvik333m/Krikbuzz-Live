import { env } from '../../config/env.js';
import { logger } from '../../config/logger.js';

export type GeminiErrorCode =
  | 'MISSING_KEY'
  | 'TIMEOUT'
  | 'HTTP_ERROR'
  | 'EMPTY_RESPONSE'
  | 'NETWORK_ERROR';

export interface GeminiRequest {
  systemInstruction: string;
  userPrompt: string;
  timeoutMs: number;
  temperature?: number;
  maxOutputTokens?: number;
  responseMimeType?: 'text/plain' | 'application/json';
}

export type GeminiResponse =
  | { ok: true; text: string; model: string; latencyMs: number }
  | { ok: false; code: GeminiErrorCode; message: string; latencyMs: number };

export type GeminiTransport = (request: GeminiRequest) => Promise<GeminiResponse>;

const MAX_RESPONSE_CHARS = 4000;

function isFallbackEligibleStatus(status: number): boolean {
  return status === 404 || status === 429 || status >= 500;
}

export async function callGeminiRest(
  request: GeminiRequest,
  models: string[] = env.geminiModels,
): Promise<GeminiResponse> {
  const startedAt = Date.now();
  const apiKey = env.GEMINI_API_KEY?.trim();

  if (!apiKey) {
    return {
      ok: false,
      code: 'MISSING_KEY',
      message: 'Gemini API key is not configured.',
      latencyMs: Date.now() - startedAt,
    };
  }

  const candidateModels = models.length > 0 ? models : [env.GEMINI_MODEL];
  let lastError: GeminiResponse = {
    ok: false,
    code: 'NETWORK_ERROR',
    message: 'AI provider is temporarily unavailable.',
    latencyMs: 0,
  };

  for (let i = 0; i < candidateModels.length; i += 1) {
    const model = candidateModels[i]!;
    const hasNext = i < candidateModels.length - 1;
    const elapsedMs = Date.now() - startedAt;
    const remainingBudgetMs = Math.max(500, request.timeoutMs - elapsedMs);

    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
      model,
    )}:generateContent?key=${encodeURIComponent(apiKey)}`;

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), remainingBudgetMs);

    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: request.systemInstruction }] },
          contents: [{ role: 'user', parts: [{ text: request.userPrompt }] }],
          generationConfig: {
            temperature: request.temperature ?? 0.2,
            maxOutputTokens: request.maxOutputTokens ?? 256,
            ...(request.responseMimeType ? { responseMimeType: request.responseMimeType } : {}),
          },
        }),
      });

      const latencyMs = Date.now() - startedAt;

      if (!response.ok) {
        logger.warn('gemini_http_error', {
          status: response.status,
          model,
          latencyMs,
        });

        lastError = {
          ok: false,
          code: 'HTTP_ERROR',
          message: `AI provider returned HTTP ${response.status}.`,
          latencyMs,
        };

        if (hasNext && isFallbackEligibleStatus(response.status)) {
          logger.info('gemini_model_fallback', {
            fromModel: model,
            toModel: candidateModels[i + 1],
            status: response.status,
          });
          continue;
        }
        return lastError;
      }

      const payload = (await response.json()) as {
        candidates?: Array<{
          content?: { parts?: Array<{ text?: string }> };
        }>;
      };

      const rawText = payload.candidates?.[0]?.content?.parts?.[0]?.text?.trim();
      if (!rawText) {
        lastError = {
          ok: false,
          code: 'EMPTY_RESPONSE',
          message: 'AI provider returned an empty response.',
          latencyMs,
        };
        if (hasNext) {
          logger.info('gemini_model_fallback', {
            fromModel: model,
            toModel: candidateModels[i + 1],
            reason: 'empty_response',
          });
          continue;
        }
        return lastError;
      }

      return {
        ok: true,
        text: rawText.slice(0, MAX_RESPONSE_CHARS),
        model,
        latencyMs,
      };
    } catch (err) {
      const latencyMs = Date.now() - startedAt;
      const isAbort = err instanceof Error && err.name === 'AbortError';
      logger.warn('gemini_request_failed', {
        timeout: isAbort,
        model,
        latencyMs,
        error: err instanceof Error ? err.message : String(err),
      });

      lastError = {
        ok: false,
        code: isAbort ? 'TIMEOUT' : 'NETWORK_ERROR',
        message: isAbort
          ? 'AI provider request timed out.'
          : 'AI provider is temporarily unavailable.',
        latencyMs,
      };

      if (hasNext && !isAbort) {
        logger.info('gemini_model_fallback', {
          fromModel: model,
          toModel: candidateModels[i + 1],
          reason: 'network_error',
        });
        continue;
      }
      return lastError;
    } finally {
      clearTimeout(timeout);
    }
  }

  return lastError;
}

let activeTransport: GeminiTransport = callGeminiRest;

export function generateWithGemini(request: GeminiRequest): Promise<GeminiResponse> {
  return activeTransport(request);
}

/** Test helper for deterministic unit/integration testing without external API calls. */
export function setGeminiTransport(transport: GeminiTransport): void {
  activeTransport = transport;
}

export function resetGeminiTransport(): void {
  activeTransport = callGeminiRest;
}
