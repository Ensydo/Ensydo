import type { FeedbackAdminThread, FeedbackInboxItem } from '@ensydo/kernel/protocol';
import { apiFetch } from './native/platform';

/**
 * Admin › Feedback (routes/feedback.ts on the server): the inbox of a server that
 * takes feedback, for its admins. Through the app's own session, like the other admin pages.
 */

const TIMEOUT_MS = 15_000;

async function call(path: string, method = 'GET', body?: unknown): Promise<Response> {
  const res = await apiFetch(`/api/feedback/admin${path}`, {
    method,
    ...(body !== undefined
      ? { body: JSON.stringify(body), headers: { 'content-type': 'application/json' } }
      : {}),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`feedback ${method} ${path}: ${res.status}`);
  return res;
}

export async function feedbackInbox(): Promise<FeedbackInboxItem[]> {
  return ((await (await call('')).json()) as { items: FeedbackInboxItem[] }).items;
}

export async function feedbackThread(id: string): Promise<FeedbackAdminThread> {
  return (await (await call(`/${id}`)).json()) as FeedbackAdminThread;
}

/** The sender's screenshot, as a blob URL for an <img> (the request needs the session) */
export async function feedbackScreenshot(id: string, message: string): Promise<string> {
  const res = await call(`/${id}/screenshot/${message}`);
  return URL.createObjectURL(await res.blob());
}

export async function sendFeedbackReply(id: string, text: string): Promise<void> {
  await call(`/${id}/reply`, 'POST', { text });
}

export async function saveFeedbackDraft(id: string, text: string | null): Promise<void> {
  await (text === null ? call(`/${id}/draft`, 'DELETE') : call(`/${id}/draft`, 'PUT', { text }));
}

export async function setFeedbackStatus(
  id: string,
  status: { status: 'fixed'; version: string } | { status: 'closed' | 'open' },
): Promise<void> {
  await call(`/${id}/status`, 'POST', status);
}

/** Settings › External access: an admin's agent may read feedback and write drafts */
export async function setAgentFeedback(agentId: string, on: boolean): Promise<void> {
  const res = await apiFetch(`/api/agents/${agentId}/feedback`, {
    method: 'PUT',
    body: JSON.stringify({ on }),
    headers: { 'content-type': 'application/json' },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`agent feedback: ${res.status}`);
}
