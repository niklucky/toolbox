import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  ArrowUpRight, BookOpen, Bot, Box, Check, ChevronRight, CircleHelp, ContactRound,
  MessageSquare, Plus, Radio, RefreshCw, Send, UsersRound,
} from "lucide-react";
import type { Bot as BotSummary, BotDetails, Chat, Topic } from "@toolbox/contracts";
import { api, errorText } from "./api";
import { AddBotDialog, SendDialog } from "./dialogs";

const tabs = [
  { id: "groups", label: "Groups", icon: UsersRound, guide: "Send a command addressed to the bot in the group." },
  { id: "channels", label: "Channels", icon: Radio, guide: "Add the bot to a channel and publish a post." },
  { id: "users", label: "Users", icon: ContactRound, guide: "Start a private chat or interact where the bot can see you." },
] as const;

type Tab = (typeof tabs)[number]["id"];
type Notice = { kind: "success" | "error"; message: string };

function refreshedAt(date: string) {
  return new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(new Date(date));
}

function GroupTopics({ topics }: { topics: Topic[] }) {
  return (
    <details className="group-topics" open>
      <summary>Topics <span className="tab-count">{topics.length}</span></summary>
      <ul>
        {topics.map((topic) => (
          <li key={topic.id}>
            <MessageSquare size={14} aria-hidden="true" />
            <span className="topic-name">{topic.name ?? `Topic #${topic.id}`}</span>
            {topic.name && <span className="topic-meta">#{topic.id}</span>}
            {topic.hidden ? <span className="topic-meta">Hidden</span> : topic.closed && <span className="topic-meta">Closed</span>}
          </li>
        ))}
      </ul>
    </details>
  );
}

function App() {
  const [bots, setBots] = useState<BotSummary[] | null>(null);
  const [listError, setListError] = useState("");
  const [listAttempt, setListAttempt] = useState(0);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [cache, setCache] = useState<Record<number, BotDetails>>({});
  const [detailError, setDetailError] = useState("");
  const [detailAttempt, setDetailAttempt] = useState(0);
  const [refreshing, setRefreshing] = useState<number[]>([]);
  const [notices, setNotices] = useState<Record<number, Notice | undefined>>({});
  const [tab, setTab] = useState<Tab>("groups");
  const [adding, setAdding] = useState(false);
  const [recipient, setRecipient] = useState<{ botId: number; chat: Chat } | null>(null);

  const selected = selectedId === null ? undefined : cache[selectedId];
  const activeBot = selected?.bot ?? bots?.find((bot) => bot.id === selectedId);
  const syncing = selectedId !== null && refreshing.includes(selectedId);
  const notice = selectedId === null ? undefined : notices[selectedId];
  const groups = selected?.chats.filter((chat) => chat.kind !== "channel") ?? [];
  const channels = selected?.chats.filter((chat) => chat.kind === "channel") ?? [];
  const users = selected?.users ?? [];
  const counts = { groups: groups.length, channels: channels.length, users: users.length };
  const activeTab = tabs.find((item) => item.id === tab)!;

  useEffect(() => {
    const controller = new AbortController();
    api.bots(controller.signal).then((list) => {
      if (controller.signal.aborted) return;
      setBots(list);
      setSelectedId(list[0]?.id ?? null);
    }).catch((error) => {
      if (!controller.signal.aborted) setListError(errorText(error));
    });
    return () => controller.abort();
  }, [listAttempt]);

  useEffect(() => {
    if (selectedId === null || selected) return;
    const controller = new AbortController();
    api.details(selectedId, controller.signal).then((details) => {
      if (!controller.signal.aborted) setCache((current) => ({ ...current, [selectedId]: details }));
    }).catch((error) => {
      if (!controller.signal.aborted) setDetailError(errorText(error));
    });
    return () => controller.abort();
  }, [selectedId, selected, detailAttempt]);

  function select(id: number) {
    setDetailError("");
    setTab("groups");
    setSelectedId(id);
  }

  function save(details: BotDetails) {
    const { bot } = details;
    setCache((current) => ({ ...current, [bot.id]: details }));
    setBots((current) => [...(current ?? []).filter((item) => item.id !== bot.id), bot]
      .sort((a, b) => a.name.localeCompare(b.name) || a.id - b.id));
  }

  async function refresh(id: number) {
    setRefreshing((current) => [...current, id]);
    setNotices((current) => ({ ...current, [id]: undefined }));
    try {
      const result = await api.sync(id);
      save(result);
      setNotices((current) => ({ ...current, [id]: {
        kind: "success",
        message: result.more ? "Updates saved. Refresh again to check for more." : "Connections refreshed.",
      } }));
    } catch (error) {
      setNotices((current) => ({ ...current, [id]: { kind: "error", message: errorText(error) } }));
    } finally {
      setRefreshing((current) => current.filter((item) => item !== id));
    }
  }

  return (
    <div className="workspace">
      <aside className="sidebar">
        <a className="brand" href="/">
          <span className="brand-mark"><Box size={20} strokeWidth={1.9} /></span>
          <span>Toolbox</span>
        </a>
        <nav className="tool-nav" aria-label="Tools">
          <p className="nav-label">Tools</p>
          <a className="tool-link" href="/" aria-current="page"><Send size={17} /><span>Telegram Bot Manager</span></a>
        </nav>
        <div className="sidebar-footer"><span className="status-dot" /> Local workspace</div>
      </aside>

      <main className="main">
        <div className="topbar">
          <div className="breadcrumbs"><span>Tools</span><ChevronRight size={13} /><span>Telegram Bot Manager</span></div>
          <a className="docs-link" href="https://core.telegram.org/bots/api" target="_blank" rel="noreferrer">
            <BookOpen size={15} /><span>Bot API docs</span><ArrowUpRight size={13} />
          </a>
        </div>

        <div className="page">
          <header className="page-header">
            <div className="page-title">
              <div className="telegram-mark"><Send size={24} strokeWidth={1.8} /></div>
              <div><h1>Telegram Bot Manager</h1><p>Manage your bots, discover their chats, and send test messages.</p></div>
            </div>
            <button className="button primary" onClick={() => setAdding(true)} disabled={bots === null}><Plus size={18} /> Add bot</button>
          </header>

          <div className="dashboard">
            <section className="panel bot-panel" aria-labelledby="bots-heading">
              <header className="panel-heading"><h2 id="bots-heading">My bots</h2>{bots && <span className="bot-count">{bots.length}</span>}</header>
              {bots?.length ? (
                <ul className="bot-list">
                  {bots.map((bot) => (
                    <li key={bot.id}>
                      <button className="bot-entry" type="button" aria-pressed={bot.id === selectedId}
                        onClick={() => { if (bot.id !== selectedId) select(bot.id); }}>
                        <span className="entry-icon"><Bot size={18} /></span>
                        <span className="entry-text"><strong>{bot.name}</strong><span>{bot.username ? `@${bot.username}` : bot.id}</span></span>
                        <ChevronRight className="entry-arrow" size={15} />
                      </button>
                    </li>
                  ))}
                </ul>
              ) : (
                <div className="bot-placeholder">
                  <Bot size={23} strokeWidth={1.6} />
                  {listError ? <><p role="alert">{listError}</p><button className="text-button" onClick={() => {
                    setListError("");
                    setListAttempt((attempt) => attempt + 1);
                  }}>Retry</button></> : <p>{bots ? "No bots added yet" : "Loading bots…"}</p>}
                </div>
              )}
            </section>

            <section className="panel connections-panel" aria-labelledby="connections-heading">
              <header className="panel-heading connections-heading">
                <div className="connections-title">
                  <h2 id="connections-heading">Connections</h2>
                  <p>{activeBot ? activeBot.syncedAt ? `Last refreshed ${refreshedAt(activeBot.syncedAt)}` : "Ready for its first refresh" : "Groups, channels, and users for the selected bot"}</p>
                </div>
                <button className="button secondary refresh-button" disabled={!selected || syncing} onClick={() => { if (selected) void refresh(selected.bot.id); }}>
                  <RefreshCw size={16} className={syncing ? "spin" : ""} /> {syncing ? "Refreshing…" : "Refresh"}
                </button>
              </header>

              <div className="tabs" role="group" aria-label="Connection type">
                {tabs.map(({ id, label, icon: Icon }) => (
                  <button type="button" key={id} className="tab" aria-pressed={tab === id} disabled={!selected} onClick={() => setTab(id)}>
                    <Icon size={16} /><span>{label}</span>{selected && <span className="tab-count">{counts[id]}</span>}
                  </button>
                ))}
              </div>

              {notice && <div className={`notice connections-notice ${notice.kind}`} role={notice.kind === "error" ? "alert" : "status"}>
                {notice.kind === "success" && <Check size={16} />} {notice.message}
              </div>}

              {!activeBot ? (
                <div className="connection-empty">
                  <div className="empty-art" aria-hidden="true">
                    <span className="art-orbit" /><span className="art-bot"><Bot size={30} strokeWidth={1.55} /></span>
                    <span className="art-message"><MessageSquare size={14} strokeWidth={1.8} /></span>
                    <span className="art-group"><UsersRound size={14} strokeWidth={1.8} /></span>
                  </div>
                  <h3>Select a bot to get started</h3>
                  <p>Add a bot with its BotFather token, then refresh to see where it can connect.</p>
                </div>
              ) : !selected ? (
                <div className="connection-empty">
                  {detailError ? <><p role="alert">{detailError}</p><button className="text-button" onClick={() => {
                    setDetailError("");
                    setDetailAttempt((attempt) => attempt + 1);
                  }}>Retry</button></> : <p role="status">Loading connections…</p>}
                </div>
              ) : !counts[tab] ? (
                <div className="connection-empty">
                  <div className="empty-symbol"><activeTab.icon size={25} strokeWidth={1.7} /></div>
                  <h3>No {activeTab.label.toLowerCase()} discovered yet</h3>
                  <p>{activeTab.guide} Then select Refresh to check for updates.</p>
                </div>
              ) : (
                <ul className="connection-list" aria-label={activeTab.label}>
                  {tab === "users" ? users.map((user) => (
                    <li className="connection-entry" key={user.id}>
                      <span className="entry-icon"><ContactRound size={18} /></span>
                      <span className="entry-text"><strong>{user.name}</strong><span>{user.username ? `@${user.username}` : user.id}</span></span>
                      <span className="user-source">{user.privateChat ? "Private chat" : "Seen in updates"}</span>
                    </li>
                  )) : (tab === "groups" ? groups : channels).map((chat) => (
                    <li key={chat.id}>
                      <div className="connection-entry">
                        <span className="entry-icon"><activeTab.icon size={18} /></span>
                        <span className="entry-text"><strong>{chat.name}</strong><span>{chat.username ? `@${chat.username} · ` : ""}{chat.id}</span></span>
                        <button className="button secondary send-button" onClick={() => setRecipient({ botId: selected.bot.id, chat })}>
                          <Send size={15} /><span>Send test</span>
                        </button>
                      </div>
                      {chat.topics.length > 0 && <GroupTopics topics={chat.topics} />}
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>

          <section className="guide" aria-labelledby="guide-heading">
            <header className="guide-heading">
              <CircleHelp size={19} /><div><h2 id="guide-heading">How discovery works</h2><p>Refresh consumes pending Telegram updates. Telegram keeps them for up to 24 hours.</p></div>
            </header>
            <ul className="guide-items">
              {tabs.map(({ id, label, icon: Icon, guide }) => (
                <li key={id}><Icon size={17} /><div><h3>{label}</h3><p>{guide}</p></div></li>
              ))}
            </ul>
          </section>
        </div>
      </main>

      {adding && <AddBotDialog onClose={() => setAdding(false)} onAdded={(details) => {
        save(details);
        select(details.bot.id);
        setAdding(false);
      }} />}
      {recipient && <SendDialog chat={recipient.chat} botId={recipient.botId} onClose={() => setRecipient(null)} onSent={(topicName) => {
        const destination = topicName ? `${topicName} in ${recipient.chat.name}` : recipient.chat.name;
        setNotices((current) => ({ ...current, [recipient.botId]: { kind: "success", message: `Test message sent to ${destination}.` } }));
        setRecipient(null);
      }} />}
    </div>
  );
}

createRoot(document.getElementById("root")!).render(<App />);
