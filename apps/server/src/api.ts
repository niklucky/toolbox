import { messageLimit } from "@toolbox/contracts";
import type { SyncResult } from "@toolbox/contracts";
import { TelegramClient, TelegramError, observeUpdates } from "@toolbox/telegram";
import type { openStore } from "./store";

class RequestError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

function json(body: unknown, status = 200) {
  return Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

async function readJson(request: Request) {
  if (request.headers.get("Content-Type")?.split(";")[0]?.trim().toLowerCase() !== "application/json") {
    throw new RequestError(415, "Send an application/json request.");
  }
  const body: unknown = await request.json().catch(() => null);
  if (!body || typeof body !== "object" || Array.isArray(body)) throw new RequestError(400, "Invalid JSON request.");
  return body as Record<string, unknown>;
}

function telegramFailure(error: TelegramError) {
  if (error.code === 409) {
    const message = /webhook/i.test(error.message)
      ? "This bot has a webhook. Telegram only allows getUpdates after the webhook is removed."
      : "Another app is polling this bot. Stop that poller before refreshing here.";
    return json({ error: message }, 409);
  }
  if (error.code === 401 || error.code === 404) return json({ error: "Telegram rejected the bot token. Check the token in BotFather." }, 400);
  if (error.code === 429) return json({ error: "Telegram is rate limiting this bot. Try again shortly." }, 429);
  if (error.code === 400 || error.code === 403) return json({ error: error.message }, error.code);
  return json({ error: "Telegram is unavailable. Try again in a moment." }, 502);
}

export function createApi(store: ReturnType<typeof openStore>) {
  const syncing = new Map<number, Promise<SyncResult>>();

  function details(id: number) {
    const bot = store.details(id);
    if (!bot) throw new RequestError(404, "Bot not found.");
    return bot;
  }

  function telegram(id: number) {
    const token = store.getToken(id);
    if (!token) throw new RequestError(404, "Bot not found.");
    return new TelegramClient(token);
  }

  async function sync(id: number) {
    const client = telegram(id);
    let offset: number | undefined;
    let more = true;
    for (let page = 0; page < 10; page++) {
      const updates = await client.getUpdates(offset);
      if (!updates.length) {
        more = false;
        break;
      }

      // Calling Telegram with the next offset acknowledges this batch permanently.
      store.saveDiscovery(id, observeUpdates(updates, id));
      offset = Math.max(...updates.map((update) => update.update_id)) + 1;
    }
    store.markSynced(id);
    return { ...details(id), more };
  }

  function syncOnce(id: number) {
    const active = syncing.get(id);
    if (active) return active;
    const pending = sync(id).finally(() => syncing.delete(id));
    syncing.set(id, pending);
    return pending;
  }

  return async (request: Request) => {
    const host = request.headers.get("Host") ?? "";
    const origin = request.headers.get("Origin");
    if (!/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(host) || (origin !== null && origin !== `http://${host}`)) {
      return json({ error: "Open Toolbox on localhost to use this API." }, 403);
    }

    try {
      const { pathname } = new URL(request.url);
      const { method } = request;
      if (pathname === "/api/bots") {
        if (method === "GET") return json(store.listBots());
        if (method === "POST") {
          const body = await readJson(request);
          const token = typeof body.token === "string" ? body.token.trim() : "";
          if (!/^\d{1,20}:[\w-]{1,128}$/.test(token)) throw new RequestError(400, "Enter the access token from BotFather.");

          const bot = await new TelegramClient(token).getMe();
          store.saveBot({ id: bot.id, name: bot.first_name, username: bot.username ?? null }, token);
          return json(details(bot.id));
        }
      }

      const match = /^\/api\/bots\/(\d+)(?:\/(sync|messages))?$/.exec(pathname);
      if (match) {
        const id = Number(match[1]);
        const action = match[2];
        if (!Number.isSafeInteger(id) || id < 1) throw new RequestError(404, "Bot not found.");
        if (method === "GET" && !action) return json(details(id));
        if (method === "POST" && action) {
          const body = await readJson(request);
          if (action === "sync") return json(await syncOnce(id));

          const { chatId, topicId } = body;
          const text = typeof body.text === "string" ? body.text : "";
          if (typeof chatId !== "number" || !Number.isSafeInteger(chatId)) throw new RequestError(400, "Choose a chat.");
          if (topicId !== undefined && (typeof topicId !== "number" || !Number.isSafeInteger(topicId) || topicId < 1)) {
            throw new RequestError(400, "Choose a valid topic.");
          }
          if (!text.trim() || [...text].length > messageLimit) throw new RequestError(400, `Enter 1 to ${messageLimit} characters.`);
          const client = telegram(id);
          if (!store.hasChat(id, chatId)) throw new RequestError(404, "This chat is not connected to the selected bot.");
          if (topicId !== undefined) {
            const topic = store.getTopicAvailability(id, chatId, topicId);
            if (!topic) throw new RequestError(404, "Choose a discovered topic in this group.");
            if (topic.closed || topic.hidden) throw new RequestError(409, "Choose an open, visible topic.");
          }
          try {
            const message = await client.sendMessage(chatId, text, topicId);
            return json({ messageId: message.message_id });
          } catch (error) {
            if (error instanceof TelegramError && error.code >= 500) {
              throw new RequestError(502, "Telegram did not confirm delivery. Check the chat before retrying.");
            }
            throw error;
          }
        }
      }
      return json({ error: "Endpoint not found." }, 404);
    } catch (error) {
      if (error instanceof RequestError) return json({ error: error.message }, error.status);
      if (error instanceof TelegramError) return telegramFailure(error);
      console.error("Toolbox API error", error);
      return json({ error: "Toolbox could not complete this request." }, 500);
    }
  };
}
