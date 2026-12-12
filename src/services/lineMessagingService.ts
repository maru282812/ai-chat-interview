import { env } from "../config/env";
import { logger } from "../lib/logger";
import { isWebRespondentId } from "../lib/webRespondent";
import type { LineMessage } from "../types/domain";

const lineApiBaseUrl = "https://api.line.me/v2/bot";

function previewMessages(messages: LineMessage[]): string[] {
  return messages.slice(0, 3).map((message) => {
    if (message.type === "text") {
      return message.text.slice(0, 120);
    }
    return message.altText.slice(0, 120);
  });
}

async function callLineApi(
  path: string,
  body: unknown,
  meta: Record<string, unknown>
): Promise<void> {
  logger.info("line.api.request.start", {
    path,
    ...meta
  });

  try {
    const response = await fetch(`${lineApiBaseUrl}${path}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${env.LINE_CHANNEL_ACCESS_TOKEN}`
      },
      body: JSON.stringify(body)
    });
    const responseText = await response.text();

    if (!response.ok) {
      logger.error("line.api.request.failed", {
        path,
        ...meta,
        status: response.status,
        statusText: response.statusText,
        responseText
      });
      throw new Error(`LINE API request failed: ${response.status}`);
    }

    logger.info("line.api.request.success", {
      path,
      ...meta,
      status: response.status,
      statusText: response.statusText,
      responseText: responseText || null
    });
  } catch (error) {
    logger.error("line.api.request.exception", {
      path,
      ...meta,
      error: error instanceof Error ? error.message : String(error),
      stack: error instanceof Error ? error.stack : undefined
    });
    throw error;
  }
}

export const lineMessagingService = {
  async reply(replyToken: string, messages: LineMessage[]): Promise<void> {
    if (messages.length === 0) {
      return;
    }

    logger.info("line.reply.start", {
      replyTokenPreview: replyToken.slice(0, 8),
      messageCount: messages.length,
      messagePreview: previewMessages(messages)
    });

    await callLineApi("/message/reply", {
      replyToken,
      messages
    }, {
      targetType: "reply",
      replyTokenPreview: replyToken.slice(0, 8),
      messageCount: messages.length,
      messagePreview: previewMessages(messages)
    });

    logger.info("line.reply.success", {
      replyTokenPreview: replyToken.slice(0, 8),
      messageCount: messages.length
    });
  },

  async push(userId: string, messages: LineMessage[]): Promise<void> {
    if (messages.length === 0) {
      return;
    }
    // ブラウザ回答者（"web:<uuid>"）には LINE がない。どの経路から呼ばれても送らない（最後の砦）。
    if (isWebRespondentId(userId)) {
      logger.info("line.push.skipWebRespondent", { userId, messageCount: messages.length });
      return;
    }

    logger.info("line.push.start", {
      userId,
      messageCount: messages.length,
      messagePreview: previewMessages(messages)
    });

    await callLineApi("/message/push", {
      to: userId,
      messages
    }, {
      targetType: "push",
      userId,
      messageCount: messages.length,
      messagePreview: previewMessages(messages)
    });

    logger.info("line.push.success", {
      userId,
      messageCount: messages.length
    });
  },

  async getProfile(userId: string): Promise<{ displayName: string | null }> {
    const response = await fetch(`${lineApiBaseUrl}/profile/${userId}`, {
      headers: {
        Authorization: `Bearer ${env.LINE_CHANNEL_ACCESS_TOKEN}`
      }
    });

    if (!response.ok) {
      logger.warn("Failed to fetch LINE profile", { userId, status: response.status });
      return { displayName: null };
    }

    const data = (await response.json()) as { displayName?: string };
    return { displayName: data.displayName ?? null };
  },

  /**
   * この公式アカウント（Hibi）を友だちに追加する URL（https://line.me/R/ti/p/@xxx）。
   * /v2/bot/info の basicId から作り、プロセスの間だけ覚える。取れなければ null。
   */
  async getAddFriendUrl(): Promise<string | null> {
    if (cachedAddFriendUrl !== undefined) return cachedAddFriendUrl;
    try {
      const response = await fetch(`${lineApiBaseUrl}/info`, {
        headers: { Authorization: `Bearer ${env.LINE_CHANNEL_ACCESS_TOKEN}` }
      });
      if (!response.ok) return null;
      const data = (await response.json()) as { basicId?: string };
      cachedAddFriendUrl = data.basicId ? `https://line.me/R/ti/p/${encodeURIComponent(data.basicId)}` : null;
      return cachedAddFriendUrl;
    } catch {
      return null;
    }
  }
};

let cachedAddFriendUrl: string | null | undefined;
