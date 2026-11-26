import { afterEach, expect, spyOn, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApi } from "./api";
import { openStore } from "./store";

const token = "900:fake-test-token";
const bot = { id: 900, is_bot: true, first_name: "Example Bot", username: "example_bot" };
const group = { id: -8, type: "group", title: "Example Group" };
const channel = { id: -1009, type: "channel", title: "Example Channel" };
const user = { id: 6, is_bot: false, first_name: "Avery", username: "avery" };
const ok = (result: unknown) => Response.json({ ok: true, result });

function mockTelegram(handle: (path: string, body: Record<string, unknown>) => Response) {
  const replacement = async (url: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
    return handle(new URL(String(url)).pathname, JSON.parse(String(init?.body)));
  };
  return spyOn(globalThis, "fetch").mockImplementation(Object.assign(replacement, { preconnect: fetch.preconnect }));
}

function fixture() {
  const directory = mkdtempSync(join(tmpdir(), "toolbox-api-"));
  let store = openStore(directory);
  let api = createApi(store);

  function request(path: string, body?: object, origin?: string) {
    const headers = new Headers({ Host: "127.0.0.1:3000" });
    if (origin) headers.set("Origin", origin);
    if (body) headers.set("Content-Type", "application/json");
    return api(new Request(`http://127.0.0.1:3000/api${path}`, {
      method: body ? "POST" : "GET", headers, body: body && JSON.stringify(body),
    }));
  }

  return {
    request,
    details: () => store.details(bot.id),
    restart() {
      store.close();
      store = openStore(directory);
      api = createApi(store);
    },
    close() {
      store.close();
      rmSync(directory, { recursive: true, force: true });
    },
  };
}

let app: ReturnType<typeof fixture>;
let upstream: ReturnType<typeof mockTelegram>;

afterEach(() => {
  upstream.mockRestore();
  app.close();
});

test("saves a batch before acknowledging it, and keeps discovery through retry and restart", async () => {
  app = fixture();
  let page = 0;
  let savedAtAcknowledgement: number[] | undefined;
  const offsets: unknown[] = [];
  upstream = mockTelegram((path, body) => {
    if (path.endsWith("/getMe")) return ok(bot);
    expect(path).toBe(`/bot${token}/getUpdates`);
    offsets.push(body.offset);
    switch (++page) {
      case 1:
        return ok([{ update_id: 12, message: { chat: group, from: user } }]);
      case 2:
        savedAtAcknowledgement = app.details()?.chats.map((chat) => chat.id);
        return Response.error();
      case 3:
        return ok([
          { update_id: 13, my_chat_member: { chat: group, from: user, new_chat_member: { user: bot, status: "left" } } },
          { update_id: 14, channel_post: { chat: channel } },
          { update_id: 15, message: { chat: { ...user, type: "private" }, from: user } },
        ]);
      default:
        return ok([]);
    }
  });

  const add = await app.request("/bots", { token });
  expect(add.status).toBe(200);
  expect(await add.text()).not.toContain(token);
  expect((await app.request("/bots/900/sync", {})).status).toBe(502);
  expect(savedAtAcknowledgement).toEqual([group.id]);

  app.restart();
  const synced = await app.request("/bots/900/sync", {});
  expect(synced.status).toBe(200);
  expect(offsets).toEqual([undefined, 13, undefined, 16]);
  expect(await synced.json()).toMatchObject({
    chats: [{ id: channel.id, kind: "channel" }],
    users: [{ id: user.id, privateChat: true }],
    more: false,
  });
});

test("sends plain text to a discovered group for the selected bot", async () => {
  app = fixture();
  upstream = mockTelegram((path, body) => {
    if (path.endsWith("/getMe")) return ok(bot);
    if (path.endsWith("/getUpdates")) {
      return ok(body.offset ? [] : [{ update_id: 2, message: { chat: group } }]);
    }

    expect(path).toBe(`/bot${token}/sendMessage`);
    expect(body).toEqual({ chat_id: group.id, text: "<hello>" });
    return ok({ message_id: 30 });
  });

  await app.request("/bots", { token });
  await app.request("/bots/900/sync", {});
  const sent = await app.request("/bots/900/messages", { chatId: group.id, text: "<hello>" });
  expect(await sent.json()).toEqual({ messageId: 30 });
  expect((await app.request("/bots/900/messages", { chatId: -20, text: "<hello>" })).status).toBe(404);
  expect((await app.request("/bots/900/messages", { chatId: group.id, text: "<hello>" }, "https://other.example")).status).toBe(403);
  expect(upstream).toHaveBeenCalledTimes(4);
});

test("persists forum topics per group and keeps names when later messages only provide IDs", async () => {
  app = fixture();
  const forum = { id: -10020, type: "supergroup", is_forum: true, title: "Forum A" };
  const otherForum = { ...forum, id: -10030, title: "Forum B" };
  const topicMessage = { chat: forum, message_thread_id: 25, is_topic_message: true };
  const updates = [
    { update_id: 40, message: { ...topicMessage, forum_topic_created: { name: "Release" } } },
    { update_id: 41, message: { ...topicMessage, forum_topic_edited: { name: "Releases" } } },
    { update_id: 42, message: { ...topicMessage, forum_topic_closed: {} } },
    { update_id: 43, message: topicMessage },
    { update_id: 44, edited_message: { ...topicMessage, message_thread_id: 50 } },
    { update_id: 45, message: { chat: forum, message_thread_id: 99 } },
    { update_id: 46, message: { chat: otherForum, message_id: 25, forum_topic_created: { name: "Questions" } } },
    { update_id: 47, message: { chat: forum, general_forum_topic_hidden: {} } },
    { update_id: 48, message: { chat: group } },
  ];

  const batches = [updates, [{ update_id: 49, message: { ...topicMessage, forum_topic_reopened: {} } }]];
  upstream = mockTelegram((path, body) => {
    if (path.endsWith("/getMe")) return ok(bot);
    expect(path).toBe(`/bot${token}/getUpdates`);
    return ok(body.offset ? [] : batches.shift() ?? []);
  });

  await app.request("/bots", { token });
  expect((await app.request("/bots/900/sync", {})).status).toBe(200);
  app.restart();
  const details = await (await app.request("/bots/900")).json();
  expect(details.chats).toMatchObject([
    { id: group.id, topics: [] },
    { id: forum.id, topics: [
      { id: 1, name: "General", closed: true, hidden: true },
      { id: 25, name: "Releases", closed: true, hidden: false },
      { id: 50, name: null },
    ] },
    { id: otherForum.id, topics: [{ id: 1, name: "General" }, { id: 25, name: "Questions" }] },
  ]);

  const refreshed = await (await app.request("/bots/900/sync", {})).json();
  expect(refreshed.chats[1].topics[1]).toMatchObject({ id: 25, name: "Releases", closed: false });
});

test("routes test messages to the chosen forum topic and uses Telegram's default for General", async () => {
  app = fixture();
  const forum = { id: -10020, type: "supergroup", is_forum: true, title: "Forum" };
  const otherForum = { ...forum, id: -10030, title: "Other Forum" };
  const sent: object[] = [];
  upstream = mockTelegram((path, body) => {
    if (path.endsWith("/getMe")) return ok(bot);
    if (path.endsWith("/getUpdates")) {
      return ok(body.offset ? [] : [
        { update_id: 1, message: { chat: forum, message_thread_id: 25, is_topic_message: true } },
        { update_id: 2, message: { chat: forum, message_thread_id: 30, forum_topic_closed: {} } },
        { update_id: 3, message: { chat: otherForum, message_thread_id: 40, is_topic_message: true } },
        { update_id: 4, message: { chat: group } },
      ]);
    }
    expect(path).toBe(`/bot${token}/sendMessage`);
    sent.push(body);
    return ok({ message_id: 31 });
  });

  await app.request("/bots", { token });
  await app.request("/bots/900/sync", {});
  const send = (topicId?: number, chatId = forum.id) => app.request("/bots/900/messages", { chatId, topicId, text: "Hello" });

  expect((await send(25)).status).toBe(200);
  expect((await send(1)).status).toBe(200);
  expect((await send()).status).toBe(200);
  expect((await send(0)).status).toBe(400);
  expect((await send(30)).status).toBe(409);
  expect((await send(40)).status).toBe(404);
  expect((await send(1, group.id)).status).toBe(404);
  expect(sent).toEqual([
    { chat_id: forum.id, message_thread_id: 25, text: "Hello" },
    { chat_id: forum.id, text: "Hello" },
    { chat_id: forum.id, text: "Hello" },
  ]);
});
