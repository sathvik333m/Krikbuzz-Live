import { env } from '../../config/env.js';
import { logger } from '../../config/logger.js';

export type ModerationResult =
  | { status: 'APPROVED'; allowed: true; reason: null }
  | { status: 'REJECTED'; allowed: false; reason: string }
  | { status: 'UNAVAILABLE'; allowed: false; reason: string };

export type ModerationChecker = (text: string) => Promise<ModerationResult>;

const SYSTEM_PROMPT = [
  'You are a strict, fair content moderator for a live cricket fan chat.',
  'Analyze the user message for hate speech, slurs, harassment, threats, explicit sexual content, or spam.',
  'Normal sports banter, cheering, criticism of shots/bowling, and friendly rivalry are ALLOWED.',
  'Respond ONLY with raw JSON matching exactly: {"allowed": boolean, "reason": string | null}.',
  'Do not include markdown fences or extra text.',
].join(' ');

export async function checkMessageWithGemini(text: string): Promise<ModerationResult> {
  const apiKey = env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    return {
      status: 'UNAVAILABLE',
      allowed: false,
      reason: 'Moderation service is not configured (GEMINI_API_KEY missing).',
    };
  }

  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
    env.GEMINI_MODEL,
  )}:generateContent?key=${encodeURIComponent(apiKey)}`;

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), env.MODERATION_TIMEOUT_MS);

  try {
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: controller.signal,
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: SYSTEM_PROMPT }] },
        contents: [{ role: 'user', parts: [{ text: `Message: ${text}` }] }],
        generationConfig: {
          temperature: 0,
          maxOutputTokens: 120,
          responseMimeType: 'application/json',
        },
      }),
    });

    if (!response.ok) {
      logger.warn('gemini_moderation_http_error', { status: response.status });
      return {
        status: 'UNAVAILABLE',
        allowed: false,
        reason: 'Moderation service returned an error.',
      };
    }

    const payload = (await response.json()) as {
      candidates?: Array<{
        content?: { parts?: Array<{ text?: string }> };
      }>;
    };

    const rawText = payload.candidates?.[0]?.content?.parts?.[0]?.text?.trim();
    if (!rawText) {
      return {
        status: 'UNAVAILABLE',
        allowed: false,
        reason: 'Moderation service returned an empty response.',
      };
    }

    const cleaned = rawText.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
    const parsed = JSON.parse(cleaned) as { allowed?: unknown; reason?: unknown };

    if (typeof parsed.allowed !== 'boolean') {
      return {
        status: 'UNAVAILABLE',
        allowed: false,
        reason: 'Moderation service returned an invalid verdict.',
      };
    }

    if (parsed.allowed) {
      return { status: 'APPROVED', allowed: true, reason: null };
    }

    const reason =
      typeof parsed.reason === 'string' && parsed.reason.trim()
        ? parsed.reason.trim()
        : 'Message violates community guidelines.';

    return { status: 'REJECTED', allowed: false, reason };
  } catch (err) {
    const isAbort = err instanceof Error && err.name === 'AbortError';
    logger.warn('gemini_moderation_failed', {
      timeout: isAbort,
      error: err instanceof Error ? err.message : String(err),
    });
    return {
      status: 'UNAVAILABLE',
      allowed: false,
      reason: isAbort
        ? 'Moderation check timed out. Please try again.'
        : 'Moderation service is temporarily unavailable.',
    };
  } finally {
    clearTimeout(timeout);
  }
}

let activeChecker: ModerationChecker = checkMessageWithGemini;

export function moderateChatMessage(text: string): Promise<ModerationResult> {
  return activeChecker(text);
}

/** Test helper for deterministic moderation testing without external API calls. */
export function setModerationChecker(checker: ModerationChecker): void {
  activeChecker = checker;
}

export function resetModerationChecker(): void {
  activeChecker = checkMessageWithGemini;
}
