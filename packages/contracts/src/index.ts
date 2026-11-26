export interface Bot {
  id: number;
  name: string;
  username: string | null;
  syncedAt: string | null;
}

export interface Chat {
  id: number;
  kind: "group" | "supergroup" | "channel";
  name: string;
  username: string | null;
  topics: Topic[];
}

export interface Topic {
  id: number;
  name: string | null;
  closed: boolean;
  hidden: boolean;
}

export const generalTopicId = 1;

export interface User {
  id: number;
  name: string;
  username: string | null;
  privateChat: boolean;
}

export interface BotDetails {
  bot: Bot;
  chats: Chat[];
  users: User[];
}

export interface SyncResult extends BotDetails {
  more: boolean;
}

export interface SentMessage {
  messageId: number;
}

export const messageLimit = 4096;
