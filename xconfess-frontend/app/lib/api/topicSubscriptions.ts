/**
 * Client-side API for topic subscriptions.
 * All calls go through the /api proxy — never to the backend host directly.
 */
import { normalizeApiError, type ApiError } from "./errors";

const BASE = "/api/topic-subscriptions";

export interface TopicSubscription {
  id: string;
  topic: string;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export type SubscribeResult =
  | { ok: true; data: TopicSubscription }
  | { ok: false; error: ApiError };

export type ListResult =
  | { ok: true; data: TopicSubscription[] }
  | { ok: false; error: ApiError };

export type UpdateResult =
  | { ok: true; data: TopicSubscription }
  | { ok: false; error: ApiError };

export type RemoveResult =
  | { ok: true }
  | { ok: false; error: ApiError };

/** Subscribe to a topic (idempotent — safe to call if already subscribed). */
export async function subscribeTopic(topic: string, signal?: AbortSignal): Promise<SubscribeResult> {
  try {
    const res = await fetch(BASE, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "include",
      body: JSON.stringify({ topic }),
      signal,
    });
    if (!res.ok) return { ok: false, error: await normalizeApiError(res) };
    const data: TopicSubscription = await res.json();
    return { ok: true, data };
  } catch (err) {
    return { ok: false, error: await normalizeApiError(err as Error) };
  }
}

/** List all subscriptions for the authenticated user. */
export async function listSubscriptions(signal?: AbortSignal): Promise<ListResult> {
  try {
    const res = await fetch(BASE, {
      method: "GET",
      credentials: "include",
      signal,
    });
    if (!res.ok) return { ok: false, error: await normalizeApiError(res) };
    const data: TopicSubscription[] = await res.json();
    return { ok: true, data };
  } catch (err) {
    return { ok: false, error: await normalizeApiError(err as Error) };
  }
}

/** Pause or resume a subscription. */
export async function updateSubscription(
  id: string,
  isActive: boolean,
  signal?: AbortSignal,
): Promise<UpdateResult> {
  try {
    const res = await fetch(`${BASE}/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      credentials: "include",
      body: JSON.stringify({ isActive }),
      signal,
    });
    if (!res.ok) return { ok: false, error: await normalizeApiError(res) };
    const data: TopicSubscription = await res.json();
    return { ok: true, data };
  } catch (err) {
    return { ok: false, error: await normalizeApiError(err as Error) };
  }
}

/** Permanently remove a subscription. */
export async function removeSubscription(id: string, signal?: AbortSignal): Promise<RemoveResult> {
  try {
    const res = await fetch(`${BASE}/${id}`, {
      method: "DELETE",
      credentials: "include",
      signal,
    });
    if (!res.ok) return { ok: false, error: await normalizeApiError(res) };
    return { ok: true };
  } catch (err) {
    return { ok: false, error: await normalizeApiError(err as Error) };
  }
}
