import type { Bot, BotDetails, SentMessage, SyncResult } from "@toolbox/contracts";

async function request<T>(path: string, options?: RequestInit): Promise<T> {
  const response = await fetch(`/api${path}`, options);
  if (!response.ok) {
    const body = await response.json().catch(() => null);
    throw new Error(body?.error || "Toolbox could not complete this request.");
  }
  return response.json();
}

function post<T>(path: string, body: object) {
  return request<T>(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

export function errorText(error: unknown) {
  if (error instanceof TypeError) return "Toolbox is unreachable. Check that the local server is running.";
  return error instanceof Error ? error.message : "Something went wrong. Try again.";
}

export const api = {
  bots: (signal: AbortSignal) => request<Bot[]>("/bots", { signal }),
  details: (id: number, signal: AbortSignal) => request<BotDetails>(`/bots/${id}`, { signal }),
  addBot: (token: string) => post<BotDetails>("/bots", { token }),
  sync: (id: number) => post<SyncResult>(`/bots/${id}/sync`, {}),
  send: (id: number, chatId: number, text: string, topicId?: number) =>
    post<SentMessage>(`/bots/${id}/messages`, { chatId, text, topicId }),
};
