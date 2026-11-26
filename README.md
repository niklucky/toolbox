# Toolbox

Toolbox is a local collection of developer utilities. The first tool is a web-based Telegram Bot Manager.

## Run locally

Install Bun 1.3.14 or newer, then run:

```sh
bun install --frozen-lockfile
bun run dev
```

Open [Toolbox](http://127.0.0.1:3000). Use `bun run build` and `bun run start` to serve the production bundle.

The server binds to `127.0.0.1` for single-user use. `TOOLBOX_PORT` sets the port. `TOOLBOX_DATA_DIR` sets the storage directory, which defaults to `.toolbox` in the current directory. Stop Toolbox before backing up the storage directory, including `token.key`. The server encrypts bot tokens with that key and keeps them out of browser API responses. Run one server per data directory.

## Telegram Bot Manager

1. Select **Add bot** and paste the access token from [BotFather](https://t.me/BotFather). To rotate a saved token, add the same bot with its new token.
2. Select the bot and click **Refresh**. To surface an existing group, send `/start@YourBotUsername` in it. For a channel, add the bot and publish a post. For a private chat, send `/start` to the bot.
3. Open **Groups**, **Channels**, or **Users**. Select **Send test** on a group or channel row to compose and send a message. For a forum group, choose an open topic or use the default **General** topic. Channel sends require permission to post.

Discovery reflects activity visible to the bot. The Users tab includes private chats and people seen in group updates. Telegram keeps pending updates for up to 24 hours, so older chats need fresh activity. Saved chats remain visible across restarts, and membership updates remove groups or channels the bot has left.

Forum groups show their known topics. Send an addressed command such as `/start@YourBotUsername` inside an existing topic, then select **Refresh** to discover it. Toolbox shows the thread ID when Telegram supplies activity without the topic name.

Refresh consumes the bot’s pending updates through `getUpdates` and requires exclusive access to the update stream. A webhook or another running poller can block refresh. [Telegram Bot API](https://core.telegram.org/bots/api#getting-updates)

## Workspaces

- `apps/web` contains the React interface.
- `apps/server` serves the web app and API and owns SQLite storage.
- `packages/contracts` contains the shared API types.
- `packages/telegram` contains the Telegram client and update parser.

Run `bun run typecheck`, `bun test`, and `bun run build` to check changes.
