import { useEffect, useRef, useState } from "react";
import type { FormEvent, ReactNode } from "react";
import { Bot, Eye, EyeOff, Plus, Send, X } from "lucide-react";
import { generalTopicId, messageLimit } from "@toolbox/contracts";
import type { BotDetails, Chat } from "@toolbox/contracts";
import { api, errorText } from "./api";

function Modal({ title, pending, onClose, icon, children }: {
  title: string;
  pending: boolean;
  onClose: () => void;
  icon: ReactNode;
  children: ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = dialog.current!;
    element.showModal();
    element.querySelector<HTMLElement>("input, textarea")?.focus();
    return () => element.close();
  }, []);

  return (
    <dialog ref={dialog} className="modal" aria-labelledby="modal-title" onCancel={(event) => {
      event.preventDefault();
      if (!pending) onClose();
    }}>
      <div className="modal-header">
        <span className="modal-icon">{icon}</span>
        <button className="icon-button" type="button" aria-label="Close dialog" onClick={onClose} disabled={pending}>
          <X size={19} />
        </button>
      </div>
      <h2 id="modal-title">{title}</h2>
      {children}
    </dialog>
  );
}

export function AddBotDialog({ onClose, onAdded }: { onClose: () => void; onAdded: (bot: BotDetails) => void }) {
  const [token, setToken] = useState("");
  const [visible, setVisible] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPending(true);
    setError("");
    try {
      onAdded(await api.addBot(token.trim()));
    } catch (error) {
      setError(errorText(error));
      setPending(false);
    }
  }

  return (
    <Modal title="Add a bot" icon={<Bot size={22} />} pending={pending} onClose={onClose}>
      <p className="modal-description">Paste the access token you received from <a href="https://t.me/BotFather" target="_blank" rel="noreferrer">@BotFather</a>.</p>
      <form onSubmit={submit}>
        <label htmlFor="token">Bot access token</label>
        <div className="token-field">
          <input id="token" type={visible ? "text" : "password"} placeholder="123456789:AA…" value={token}
            onChange={(event) => setToken(event.target.value)} autoComplete="off" autoCapitalize="off"
            spellCheck={false} required disabled={pending} />
          <button type="button" className="icon-button" aria-label={visible ? "Hide token" : "Show token"} onClick={() => setVisible(!visible)}>
            {visible ? <EyeOff size={18} /> : <Eye size={18} />}
          </button>
        </div>
        {error && <p className="notice error" role="alert">{error}</p>}
        <div className="modal-actions">
          <button className="button secondary" type="button" onClick={onClose} disabled={pending}>Cancel</button>
          <button className="button primary" disabled={pending || !token.trim()}><Plus size={17} /> {pending ? "Verifying…" : "Add bot"}</button>
        </div>
      </form>
    </Modal>
  );
}

export function SendDialog({ chat, botId, onClose, onSent }: {
  chat: Chat;
  botId: number;
  onClose: () => void;
  onSent: (topicName?: string) => void;
}) {
  const [text, setText] = useState("Hello from Toolbox!");
  const [topicId, setTopicId] = useState(generalTopicId);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const length = [...text].length;
  const topic = chat.topics.find((item) => item.id === topicId);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPending(true);
    setError("");
    try {
      await api.send(botId, chat.id, text, topic?.id);
      onSent(topic && (topic.name ?? `Topic #${topic.id}`));
    } catch (error) {
      setError(errorText(error));
      setPending(false);
    }
  }

  return (
    <Modal title="Send a test message" icon={<Send size={20} />} pending={pending} onClose={onClose}>
      <p className="modal-description">Your bot will send this message to <strong>{chat.name}</strong>.</p>
      <form onSubmit={submit}>
        {chat.topics.length > 0 && (
          <div className="topic-field">
            <label htmlFor="send-topic">Topic (optional)</label>
            <select id="send-topic" value={topicId} onChange={(event) => setTopicId(Number(event.target.value))} disabled={pending}>
              {chat.topics.map((item) => (
                <option key={item.id} value={item.id} disabled={item.closed || item.hidden}>
                  {item.name ?? `Topic #${item.id}`}{item.id === generalTopicId && " (default)"}
                  {item.hidden ? " · Hidden" : item.closed && " · Closed"}
                </option>
              ))}
            </select>
          </div>
        )}
        <label htmlFor="message">Message</label>
        <textarea id="message" value={text} onChange={(event) => setText(event.target.value)} rows={4}
          required disabled={pending} aria-describedby="message-length" />
        <p id="message-length" className={`character-count${length > messageLimit ? " over-limit" : ""}`}>{length} / {messageLimit}</p>
        {error && <p className="notice error" role="alert">{error}</p>}
        <div className="modal-actions">
          <button className="button secondary" type="button" onClick={onClose} disabled={pending}>Cancel</button>
          <button className="button primary" disabled={pending || !text.trim() || length > messageLimit || topic?.closed || topic?.hidden}>
            <Send size={16} /> {pending ? "Sending…" : "Send message"}
          </button>
        </div>
      </form>
    </Modal>
  );
}
