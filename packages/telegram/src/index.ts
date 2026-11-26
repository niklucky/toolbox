import { generalTopicId } from "@toolbox/contracts";
import type { Chat, User } from "@toolbox/contracts";

interface TelegramUser {
  id: number;
  is_bot: boolean;
  first_name: string;
  last_name?: string;
  username?: string;
}

interface TelegramChat {
  id: number;
  type: Chat["kind"] | "private";
  title?: string;
  first_name?: string;
  last_name?: string;
  username?: string;
  is_forum?: true;
}

interface Message {
  chat: TelegramChat;
  message_id?: number;
  message_thread_id?: number;
  is_topic_message?: true;
  forum_topic_created?: { name: string };
  forum_topic_edited?: { name?: string };
  forum_topic_closed?: object;
  forum_topic_reopened?: object;
  general_forum_topic_hidden?: object;
  general_forum_topic_unhidden?: object;
  from?: TelegramUser;
  sender_chat?: TelegramChat;
  new_chat_members?: TelegramUser[];
  left_chat_member?: TelegramUser;
  migrate_from_chat_id?: number;
  migrate_to_chat_id?: number;
}

interface MemberUpdate {
  chat: TelegramChat;
  from: TelegramUser;
  new_chat_member: {
    user: TelegramUser;
    status: "creator" | "administrator" | "member" | "restricted" | "left" | "kicked";
    is_member?: boolean;
  };
}

interface Update {
  update_id: number;
  message?: Message;
  edited_message?: Message;
  channel_post?: Message;
  edited_channel_post?: Message;
  my_chat_member?: MemberUpdate;
  chat_member?: MemberUpdate;
}

type TelegramResponse<T> =
  | { ok: true; result: T }
  | { ok: false; error_code: number; description: string };

const updateTypes = [
  "message", "edited_message", "channel_post", "edited_channel_post", "my_chat_member", "chat_member",
] satisfies (keyof Update)[];

export class TelegramError extends Error {
  constructor(readonly code: number, message: string) {
    super(message);
  }
}

export class TelegramClient {
  constructor(private readonly token: string) {}

  getMe() {
    return this.call<TelegramUser>("getMe");
  }

  getUpdates(offset?: number) {
    return this.call<Update[]>("getUpdates", { offset, limit: 100, timeout: 1, allowed_updates: updateTypes });
  }

  sendMessage(chatId: number, text: string, topicId?: number) {
    return this.call<{ message_id: number }>("sendMessage", {
      chat_id: chatId,
      text,
      message_thread_id: topicId === generalTopicId ? undefined : topicId,
    });
  }

  private async call<T>(method: string, body = {}) {
    let payload: TelegramResponse<T>;
    try {
      const response = await fetch(`https://api.telegram.org/bot${this.token}/${method}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
        redirect: "error",
        signal: AbortSignal.timeout(8_000),
      });
      payload = await response.json() as TelegramResponse<T>;
      if (typeof payload?.ok !== "boolean") throw new Error("Invalid Telegram response");
    } catch {
      throw new TelegramError(502, "Telegram did not respond. Try again in a moment.");
    }

    if (payload.ok) return payload.result;
    throw new TelegramError(payload.error_code, payload.description.replaceAll(this.token, "[redacted]"));
  }
}

interface ChatObservation extends Omit<Chat, "topics"> {
  connected?: boolean;
  isForum: boolean | null;
}

interface TopicObservation {
  chatId: number;
  id: number;
  name?: string;
  closed?: boolean;
  hidden?: boolean;
}

function observeTopic(message: Message): TopicObservation | undefined {
  if (message.chat.type !== "supergroup" || !message.chat.is_forum) return;

  const created = message.forum_topic_created;
  const edited = message.forum_topic_edited;
  const closed = Boolean(message.forum_topic_closed);
  const reopened = Boolean(message.forum_topic_reopened);
  const hidden = Boolean(message.general_forum_topic_hidden);
  const unhidden = Boolean(message.general_forum_topic_unhidden);
  if (!created && !edited && !closed && !reopened && !hidden && !unhidden && !message.is_topic_message) return;

  let id = message.message_thread_id;
  if (hidden || unhidden) id = generalTopicId;
  else if (created) id ??= message.message_id;
  else if (edited || closed || reopened) id ??= generalTopicId;
  if (id === undefined || id < 1) return;

  return {
    chatId: message.chat.id,
    id,
    name: created?.name ?? edited?.name,
    closed: closed || hidden ? true : reopened ? false : undefined,
    hidden: hidden ? true : unhidden || (reopened && id === generalTopicId) ? false : undefined,
  };
}

function displayName(person: { first_name?: string; last_name?: string; username?: string; id: number }) {
  return [person.first_name, person.last_name].filter(Boolean).join(" ") || person.username || String(person.id);
}

export function observeUpdates(updates: Update[], botId: number) {
  const chats: ChatObservation[] = [];
  const users: User[] = [];
  const topics: TopicObservation[] = [];

  function observeUser(user: TelegramUser | undefined, privateChat = false) {
    if (user && !user.is_bot) {
      users.push({ id: user.id, name: displayName(user), username: user.username ?? null, privateChat });
    }
  }

  function observeChat(chat: TelegramChat, connected?: boolean, isForum: boolean | null = chat.type === "supergroup" && chat.is_forum === true) {
    if (chat.type === "private") {
      users.push({ id: chat.id, name: displayName(chat), username: chat.username ?? null, privateChat: true });
    } else {
      chats.push({ id: chat.id, kind: chat.type, name: chat.title ?? displayName(chat), username: chat.username ?? null, connected, isForum });
    }
  }

  for (const update of updates) {
    const message = update.message ?? update.edited_message ?? update.channel_post ?? update.edited_channel_post;
    if (message) {
      const { chat, migrate_from_chat_id: oldId, migrate_to_chat_id: newId } = message;
      const joined = message.new_chat_members?.some((user) => user.id === botId);
      const left = message.left_chat_member?.id === botId;
      observeChat(chat, newId || left ? false : joined || oldId ? true : undefined);
      // Telegram can deliver either half of a basic group → supergroup migration.
      if (newId) observeChat({ ...chat, id: newId, type: "supergroup" }, undefined, null);
      if (oldId) observeChat({ ...chat, id: oldId, type: "group", username: undefined }, false);
      const topic = observeTopic(message);
      if (topic) topics.push(topic);
      if (!message.sender_chat) observeUser(message.from, chat.type === "private");
      for (const user of message.new_chat_members ?? []) observeUser(user);
      observeUser(message.left_chat_member);
    }

    const membership = update.my_chat_member ?? update.chat_member;
    if (membership) {
      const member = membership.new_chat_member;
      const isPresent = member.status === "restricted"
        ? member.is_member === true
        : member.status !== "left" && member.status !== "kicked";
      observeChat(membership.chat, member.user.id === botId ? isPresent : undefined);
      observeUser(membership.from, membership.chat.type === "private");
      observeUser(member.user);
    }
  }

  return { chats, users, topics };
}
