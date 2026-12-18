"use client";

import React from "react";
import { useTopicSubscriptions } from "@/app/lib/hooks/useTopicSubscriptions";
import type { TopicSubscription } from "@/app/lib/api/topicSubscriptions";

/**
 * Settings panel that shows the authenticated user's topic subscriptions with
 * pause, resume, and unfollow controls.
 *
 * Follow state is server-persisted: it survives page reload and account
 * switching. This panel reflects that state and updates it optimistically.
 */
export const TopicSubscriptionsPanel: React.FC = () => {
  const { subscriptions, state, errorMessage, toggleActive, unfollow, refresh } =
    useTopicSubscriptions();

  if (state === "loading") {
    return (
      <section aria-label="Topic subscriptions" aria-busy="true">
        <p className="text-sm text-gray-500">Loading subscriptions…</p>
      </section>
    );
  }

  if (state === "error") {
    return (
      <section aria-label="Topic subscriptions">
        <p role="alert" className="text-sm text-red-600">
          {errorMessage ?? "Failed to load subscriptions."}
        </p>
        <button
          type="button"
          onClick={refresh}
          className="mt-2 text-sm underline text-indigo-600 hover:text-indigo-800"
        >
          Retry
        </button>
      </section>
    );
  }

  if (state === "empty") {
    return (
      <section aria-label="Topic subscriptions">
        <p className="text-sm text-gray-500">
          You are not following any topics yet. Use the Follow button on a topic
          page to subscribe.
        </p>
      </section>
    );
  }

  return (
    <section aria-label="Topic subscriptions">
      <h2 className="text-base font-semibold text-gray-900 mb-3">
        Followed topics
      </h2>
      <ul className="divide-y divide-gray-100" role="list">
        {subscriptions.map((sub: TopicSubscription) => (
          <li key={sub.id} className="flex items-center justify-between py-3">
            <span className="text-sm font-medium text-gray-800">
              #{sub.topic}
            </span>
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => toggleActive(sub.id, !sub.isActive)}
                aria-label={sub.isActive ? `Pause ${sub.topic}` : `Resume ${sub.topic}`}
                className="text-xs text-gray-500 underline hover:text-gray-700"
              >
                {sub.isActive ? "Pause" : "Resume"}
              </button>
              <button
                type="button"
                onClick={() => unfollow(sub.id)}
                aria-label={`Unfollow ${sub.topic}`}
                className="text-xs text-red-500 underline hover:text-red-700"
              >
                Unfollow
              </button>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
};
