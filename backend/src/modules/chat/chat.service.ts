import { ModerationStatus } from '@prisma/client';
import { prisma } from '../../db/prisma.js';
import {
  NotFoundError,
  ServiceUnavailableError,
  UnprocessableEntityError,
} from '../../shared/errors.js';
import { moderateChatMessage } from '../ai/moderation.service.js';
import { matchEventBus } from '../realtime/event-bus.js';

export interface ChatMessageDto {
  id: string;
  matchId: string;
  userId: string;
  userName: string;
  text: string;
  moderationStatus: ModerationStatus;
  createdAt: string;
}

/**
 * Strips control characters to ensure clean storage/rendering while preserving plain text.
 * Frontend also renders text strictly as React text nodes (never dangerouslySetInnerHTML).
 */
export function sanitizeChatText(raw: string): string {
  // Remove ASCII control characters except standard space
  let cleaned = '';
  for (let i = 0; i < raw.length; i += 1) {
    const code = raw.charCodeAt(i);
    if (code >= 32 && code !== 127) {
      cleaned += raw[i];
    }
  }
  return cleaned.trim();
}

export async function postChatMessage(
  matchId: string,
  user: { id: string; name: string },
  rawText: string,
): Promise<{ message: ChatMessageDto }> {
  const match = await prisma.match.findUnique({
    where: { id: matchId },
    select: { id: true },
  });

  if (!match) {
    throw new NotFoundError(`Match "${matchId}" not found`);
  }

  const sanitized = sanitizeChatText(rawText);
  if (!sanitized) {
    throw new UnprocessableEntityError('Message cannot be empty', 'EMPTY_MESSAGE');
  }

  // Step 4: Moderate content with Gemini (strict timeout, fail-closed on unavailability).
  const verdict = await moderateChatMessage(sanitized);

  if (verdict.status === 'UNAVAILABLE') {
    throw new ServiceUnavailableError(verdict.reason, 'MODERATION_UNAVAILABLE');
  }

  if (verdict.status === 'REJECTED') {
    throw new UnprocessableEntityError(verdict.reason, 'CONTENT_REJECTED');
  }

  // Step 6: Persist approved content in PostgreSQL.
  const created = await prisma.chatMessage.create({
    data: {
      matchId: match.id,
      userId: user.id,
      content: sanitized,
      moderationStatus: ModerationStatus.APPROVED,
      moderatedAt: new Date(),
    },
  });

  const dto: ChatMessageDto = {
    id: created.id,
    matchId: created.matchId,
    userId: created.userId,
    userName: user.name,
    text: created.content,
    moderationStatus: created.moderationStatus,
    createdAt: created.createdAt.toISOString(),
  };

  // Step 7: Broadcast approved message to subscribed WebSocket clients.
  matchEventBus.publish({
    type: 'chat_message',
    matchId: created.matchId,
    message: {
      id: dto.id,
      matchId: dto.matchId,
      userId: dto.userId,
      userName: dto.userName,
      text: dto.text,
      createdAt: dto.createdAt,
    },
  });

  return { message: dto };
}

export async function getChatHistory(
  matchId: string,
  limit = 50,
): Promise<{ matchId: string; messages: ChatMessageDto[] }> {
  const match = await prisma.match.findUnique({
    where: { id: matchId },
    select: { id: true },
  });

  if (!match) {
    throw new NotFoundError(`Match "${matchId}" not found`);
  }

  const rows = await prisma.chatMessage.findMany({
    where: {
      matchId: match.id,
      moderationStatus: { not: ModerationStatus.REMOVED },
    },
    orderBy: { createdAt: 'desc' },
    take: limit,
    include: {
      user: { select: { name: true } },
    },
  });

  // Reverse so messages are returned oldest -> newest for natural chat rendering.
  const messages: ChatMessageDto[] = rows.reverse().map((row) => ({
    id: row.id,
    matchId: row.matchId,
    userId: row.userId,
    userName: row.user.name,
    text: row.content,
    moderationStatus: row.moderationStatus,
    createdAt: row.createdAt.toISOString(),
  }));

  return { matchId: match.id, messages };
}
