"use client";

import { useState, useEffect, useCallback, useRef } from "react";
import {
  listSubscriptions,
  subscribeTopic,
  updateSubscription,
  removeSubscription,
  type TopicSubscription,
} from "@/app/lib/api/topicSubscriptions";
import { useApiError } from "@/app/lib/hooks/useApiError";

export type SubscriptionState = "idle" | "loading" | "error" | "empty";

export interface UseTopicSubscriptionsReturn {
  subscriptions: TopicSubscription[];
  state: SubscriptionState;
  errorMessage: string | null;
  /** Follow a topic. Optimistically adds the entry before the server confirms. */
  follow: (topic: string) => Promise<void>;
  /** Toggle isActive for a subscription. */
  toggleActive: (id: string, isActive: boolean) => Promise<void>;
  /** Permanently remove a subscription. */
  unfollow: (id: string) => Promise<void>;
  /** Reload from the server (e.g. after authentication). */
  refresh: () => void;
}

/**
 * Manages the authenticated user's topic subscriptions.
 * Follow state is persisted server-side, so it survives reload and
 * account switching (the hook re-fetches on mount).
 */
export function useTopicSubscriptions(): UseTopicSubscriptionsReturn {
  const [subscriptions, setSubscriptions] = useState<TopicSubscription[]>([]);
  const [state, setState] = useState<SubscriptionState>("loading");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const { handleError } = useApiError({ context: "TopicSubscriptions" });

  const load = useCallback(async () => {
    // Cancel any in-flight request before starting a new one
    abortRef.current?.abort();
    const ctrl = new AbortController();
    abortRef.current = ctrl;

    setState("loading");
    setErrorMessage(null);

    const result = await listSubscriptions(ctrl.signal);

    if (ctrl.signal.aborted) return;

    if (!result.ok) {
      setState("error");
      setErrorMessage(result.error.message);
      return;
    }

    setSubscriptions(result.data);
    setState(result.data.length === 0 ? "empty" : "idle");
  }, []);

  useEffect(() => {
    void load();
    return () => {
      abortRef.current?.abort();
    };
  }, [load]);

  const follow = useCallback(
    async (topic: string) => {
      // Optimistic: add a placeholder entry immediately
      const placeholder: TopicSubscription = {
        id: `optimistic-${topic}`,
        topic,
        isActive: true,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };
      setSubscriptions((prev) => {
        const alreadyExists = prev.some((s) => s.topic === topic);
        return alreadyExists ? prev : [...prev, placeholder];
      });
      setState("idle");

      const result = await subscribeTopic(topic);

      if (!result.ok) {
        // Rollback the optimistic entry
        setSubscriptions((prev) => prev.filter((s) => s.id !== placeholder.id));
        if (subscriptions.length === 0) setState("empty");
        handleError(result.error, `Failed to subscribe to "${topic}".`);
        return;
      }

      // Replace the placeholder with the confirmed server record
      setSubscriptions((prev) =>
        prev.map((s) => (s.id === placeholder.id ? result.data : s)),
      );
    },
    [subscriptions.length, handleError],
  );

  const toggleActive = useCallback(
    async (id: string, isActive: boolean) => {
      // Optimistic update
      setSubscriptions((prev) =>
        prev.map((s) => (s.id === id ? { ...s, isActive } : s)),
      );

      const result = await updateSubscription(id, isActive);

      if (!result.ok) {
        // Rollback
        setSubscriptions((prev) =>
          prev.map((s) => (s.id === id ? { ...s, isActive: !isActive } : s)),
        );
        handleError(result.error, "Failed to update subscription.");
      }
    },
    [handleError],
  );

  const unfollow = useCallback(
    async (id: string) => {
      const previous = subscriptions;
      setSubscriptions((prev) => prev.filter((s) => s.id !== id));
      if (subscriptions.length <= 1) setState("empty");

      const result = await removeSubscription(id);

      if (!result.ok) {
        setSubscriptions(previous);
        setState("idle");
        handleError(result.error, "Failed to remove subscription.");
      }
    },
    [subscriptions, handleError],
  );

  return {
    subscriptions,
    state,
    errorMessage,
    follow,
    toggleActive,
    unfollow,
    refresh: load,
  };
}
