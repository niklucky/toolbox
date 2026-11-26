import { Database } from "bun:sqlite";
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { generalTopicId } from "@toolbox/contracts";
import type { Bot, BotDetails, Chat, Topic, User } from "@toolbox/contracts";
import type { observeUpdates } from "@toolbox/telegram";

type Discovery = ReturnType<typeof observeUpdates>;
type ChatRow = Omit<Chat, "topics"> & { isForum: number };
type TopicRow = Omit<Topic, "closed" | "hidden"> & { chatId: number; closed: number; hidden: number };

export function openStore(directory: string) {
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const db = new Database(join(directory, "toolbox.sqlite"), { strict: true });
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;
    PRAGMA busy_timeout = 5000;

    CREATE TABLE IF NOT EXISTS bots (
      id INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      username TEXT,
      encryptedToken BLOB NOT NULL,
      syncedAt TEXT
    );

    CREATE TABLE IF NOT EXISTS chats (
      botId INTEGER NOT NULL REFERENCES bots(id),
      id INTEGER NOT NULL,
      kind TEXT NOT NULL CHECK (kind IN ('group', 'supergroup', 'channel')),
      name TEXT NOT NULL,
      username TEXT,
      connected INTEGER NOT NULL CHECK (connected IN (0, 1)),
      PRIMARY KEY (botId, id)
    );

    CREATE TABLE IF NOT EXISTS users (
      botId INTEGER NOT NULL REFERENCES bots(id),
      id INTEGER NOT NULL,
      name TEXT NOT NULL,
      username TEXT,
      privateChat INTEGER NOT NULL CHECK (privateChat IN (0, 1)),
      PRIMARY KEY (botId, id)
    );
  `);
  db.transaction(() => {
    const version = db.query<{ user_version: number }, []>("PRAGMA user_version").get()?.user_version;
    if (version !== 0) return;
    db.exec(`
      ALTER TABLE chats ADD COLUMN isForum INTEGER NOT NULL DEFAULT 0 CHECK (isForum IN (0, 1));

      CREATE TABLE topics (
        botId INTEGER NOT NULL,
        chatId INTEGER NOT NULL,
        id INTEGER NOT NULL,
        name TEXT,
        closed INTEGER NOT NULL CHECK (closed IN (0, 1)),
        hidden INTEGER NOT NULL CHECK (hidden IN (0, 1)),
        PRIMARY KEY (botId, chatId, id),
        FOREIGN KEY (botId, chatId) REFERENCES chats(botId, id)
      );

      PRAGMA user_version = 1;
    `);
  }).immediate();

  const keyPath = join(directory, "token.key");
  const key = readTokenKey(keyPath, Boolean(db.query("SELECT 1 FROM bots LIMIT 1").get()));
  const saveChat = db.query(`
    INSERT INTO chats (botId, id, kind, name, username, connected, isForum)
    VALUES (?1, ?2, ?3, ?4, ?5, COALESCE(?6, 1), COALESCE(?7, 0))
    ON CONFLICT (botId, id) DO UPDATE SET
      kind = excluded.kind, name = excluded.name, username = excluded.username,
      connected = COALESCE(?6, chats.connected), isForum = COALESCE(?7, chats.isForum)
  `);
  const saveUser = db.query(`
    INSERT INTO users (botId, id, name, username, privateChat) VALUES (?1, ?2, ?3, ?4, ?5)
    ON CONFLICT (botId, id) DO UPDATE SET
      name = excluded.name, username = excluded.username,
      privateChat = MAX(users.privateChat, excluded.privateChat)
  `);
  const saveTopic = db.query(`
    INSERT INTO topics (botId, chatId, id, name, closed, hidden)
    VALUES (?1, ?2, ?3, ?4, COALESCE(?5, 0), COALESCE(?6, 0))
    ON CONFLICT (botId, chatId, id) DO UPDATE SET
      name = COALESCE(excluded.name, topics.name),
      closed = COALESCE(?5, topics.closed), hidden = COALESCE(?6, topics.hidden)
  `);

  return {
    listBots() {
      return db.query<Bot, []>("SELECT id, name, username, syncedAt FROM bots ORDER BY name COLLATE NOCASE, id").all();
    },
    saveBot(bot: Omit<Bot, "syncedAt">, token: string) {
      const nonce = randomBytes(12);
      const cipher = createCipheriv("aes-256-gcm", key, nonce);
      cipher.setAAD(Buffer.from(String(bot.id)));
      const ciphertext = Buffer.concat([cipher.update(token, "utf8"), cipher.final()]);
      const encryptedToken = Buffer.concat([nonce, cipher.getAuthTag(), ciphertext]);
      db.query(`
        INSERT INTO bots (id, name, username, encryptedToken) VALUES (?1, ?2, ?3, ?4)
        ON CONFLICT (id) DO UPDATE SET
          name = excluded.name, username = excluded.username, encryptedToken = excluded.encryptedToken
      `).run(bot.id, bot.name, bot.username, encryptedToken);
    },
    getToken(id: number) {
      const row = db.query<{ encryptedToken: Uint8Array }, [number]>("SELECT encryptedToken FROM bots WHERE id = ?").get(id);
      if (!row) return null;
      const { encryptedToken } = row;
      const decipher = createDecipheriv("aes-256-gcm", key, encryptedToken.subarray(0, 12));
      decipher.setAAD(Buffer.from(String(id)));
      decipher.setAuthTag(encryptedToken.subarray(12, 28));
      return Buffer.concat([decipher.update(encryptedToken.subarray(28)), decipher.final()]).toString("utf8");
    },
    details(id: number): BotDetails | null {
      const bot = db.query<Bot, [number]>("SELECT id, name, username, syncedAt FROM bots WHERE id = ?").get(id);
      if (!bot) return null;

      const topicsByChat = new Map<number, Topic[]>();
      const topicRows = db.query<TopicRow, [number]>(`
        SELECT topics.chatId, topics.id, topics.name, topics.closed, topics.hidden
        FROM topics JOIN chats ON chats.botId = topics.botId AND chats.id = topics.chatId
        WHERE topics.botId = ? AND chats.connected = 1 AND chats.isForum = 1
        ORDER BY topics.chatId, topics.id
      `).all(id);
      for (const { chatId, id, name, closed, hidden } of topicRows) {
        const topics = topicsByChat.get(chatId) ?? [];
        topics.push({ id, name: name ?? (id === generalTopicId ? "General" : null), closed: closed === 1, hidden: hidden === 1 });
        topicsByChat.set(chatId, topics);
      }

      const chats = db.query<ChatRow, [number]>(`
        SELECT id, kind, name, username, isForum FROM chats WHERE botId = ? AND connected = 1
        ORDER BY name COLLATE NOCASE, id
      `).all(id).map(({ isForum, ...chat }): Chat => {
        const topics = topicsByChat.get(chat.id) ?? [];
        if (isForum === 1 && topics[0]?.id !== generalTopicId) {
          topics.unshift({ id: generalTopicId, name: "General", closed: false, hidden: false });
        }
        return { ...chat, topics };
      });
      const users = db.query<Omit<User, "privateChat"> & { privateChat: number }, [number]>(`
        SELECT id, name, username, privateChat FROM users WHERE botId = ? ORDER BY name COLLATE NOCASE, id
      `).all(id).map((user) => ({ ...user, privateChat: user.privateChat === 1 }));
      return { bot, chats, users };
    },
    hasChat(botId: number, id: number) {
      return Boolean(db.query("SELECT 1 FROM chats WHERE botId = ? AND id = ? AND connected = 1").get(botId, id));
    },
    getTopicAvailability(botId: number, chatId: number, topicId: number) {
      return db.query<Pick<TopicRow, "closed" | "hidden">, [number, number, number, number]>(`
        SELECT COALESCE(topics.closed, 0) AS closed, COALESCE(topics.hidden, 0) AS hidden
        FROM chats LEFT JOIN topics ON topics.botId = chats.botId AND topics.chatId = chats.id AND topics.id = ?3
        WHERE chats.botId = ?1 AND chats.id = ?2 AND chats.connected = 1 AND chats.isForum = 1
          AND (topics.id IS NOT NULL OR ?3 = ?4)
      `).get(botId, chatId, topicId, generalTopicId);
    },
    saveDiscovery: db.transaction((botId: number, discovery: Discovery) => {
      for (const chat of discovery.chats) {
        const connected = chat.connected === undefined ? null : Number(chat.connected);
        saveChat.run(botId, chat.id, chat.kind, chat.name, chat.username, connected, chat.isForum === null ? null : Number(chat.isForum));
      }
      for (const user of discovery.users) {
        saveUser.run(botId, user.id, user.name, user.username, Number(user.privateChat));
      }
      for (const topic of discovery.topics) {
        const closed = topic.closed === undefined ? null : Number(topic.closed);
        const hidden = topic.hidden === undefined ? null : Number(topic.hidden);
        saveTopic.run(botId, topic.chatId, topic.id, topic.name ?? null, closed, hidden);
      }
    }),
    markSynced(id: number) {
      db.query("UPDATE bots SET syncedAt = ? WHERE id = ?").run(new Date().toISOString(), id);
    },
    close() {
      db.close();
    },
  };
}

function readTokenKey(path: string, hasBots: boolean) {
  try {
    const key = readFileSync(path);
    if (key.length !== 32) throw new Error("Invalid Toolbox token key.");
    return key;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    if (hasBots) throw new Error("Toolbox token.key is missing. Restore it from your backup.");

    const key = randomBytes(32);
    writeFileSync(path, key, { flag: "wx", mode: 0o600 });
    return key;
  }
}
