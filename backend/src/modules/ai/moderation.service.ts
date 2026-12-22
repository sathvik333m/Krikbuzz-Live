import { env } from '../../config/env.js';
import { logger } from '../../config/logger.js';
import { generateWithGemini } from './gemini.client.js';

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
  const result = await generateWithGemini({
    systemInstruction: SYSTEM_PROMPT,
    userPrompt: `Message: ${text}`,
    timeoutMs: env.MODERATION_TIMEOUT_MS,
    temperature: 0,
    maxOutputTokens: 120,
    responseMimeType: 'application/json',
  });

  if (!result.ok) {
    if (result.code === 'MISSING_KEY') {
      return {
        status: 'UNAVAILABLE',
        allowed: false,
        reason: 'Moderation service is not configured (GEMINI_API_KEY missing).',
      };
    }
    return {
      status: 'UNAVAILABLE',
      allowed: false,
      reason: result.code === 'TIMEOUT'
        ? 'Moderation check timed out. Please try again.'
        : 'Moderation service is temporarily unavailable.',
    };
  }

  try {
    const cleaned = result.text.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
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
    logger.warn('gemini_moderation_parse_error', {
      error: err instanceof Error ? err.message : String(err),
    });
    return {
      status: 'UNAVAILABLE',
      allowed: false,
      reason: 'Moderation service returned an invalid verdict.',
    };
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
