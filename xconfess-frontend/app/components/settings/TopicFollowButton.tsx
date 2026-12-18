"use client";

import React from "react";

export interface TopicFollowButtonProps {
  topic: string;
  isFollowing: boolean;
  isLoading?: boolean;
  onFollow: (topic: string) => void;
  onUnfollow: (id: string) => void;
  subscriptionId?: string;
}

/**
 * A single topic follow/unfollow toggle.
 * Loading, following, and not-following states each have an accessible label.
 */
export const TopicFollowButton: React.FC<TopicFollowButtonProps> = ({
  topic,
  isFollowing,
  isLoading = false,
  onFollow,
  onUnfollow,
  subscriptionId,
}) => {
  const handleClick = () => {
    if (isLoading) return;
    if (isFollowing && subscriptionId) {
      onUnfollow(subscriptionId);
    } else {
      onFollow(topic);
    }
  };

  const label = isLoading
    ? `Updating subscription for ${topic}`
    : isFollowing
    ? `Unfollow topic ${topic}`
    : `Follow topic ${topic}`;

  return (
    <button
      type="button"
      onClick={handleClick}
      disabled={isLoading}
      aria-label={label}
      aria-pressed={isFollowing}
      className={[
        "inline-flex items-center gap-1 rounded-full px-3 py-1 text-sm font-medium transition-colors",
        "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2",
        isLoading
          ? "cursor-wait opacity-60 bg-gray-100 text-gray-500"
          : isFollowing
          ? "bg-indigo-100 text-indigo-700 hover:bg-indigo-200 focus-visible:outline-indigo-500"
          : "bg-gray-100 text-gray-700 hover:bg-gray-200 focus-visible:outline-gray-400",
      ].join(" ")}
    >
      {isLoading ? (
        <span aria-hidden="true">…</span>
      ) : isFollowing ? (
        <>
          <span aria-hidden="true">✓</span> Following
        </>
      ) : (
        <>
          <span aria-hidden="true">+</span> Follow
        </>
      )}
    </button>
  );
};
