export enum NotificationType {
  REACTION = "reaction",
  COMMENT = "comment",
  TIP = "tip",
  BADGE = "badge",
  MENTION = "mention",
  FOLLOW = "follow",
  NEW_MESSAGE = "new_message",
  MESSAGE_BATCH = "message_batch",
  SYSTEM = "system",
  COMMENT_REPLY = "comment_reply",
}

export interface NotificationMetadata {
  [key: string]: unknown;
  confessionId?: string;
  commentId?: string;
  tipId?: string;
  badgeId?: string;
  actorUsername?: string;
  actorId?: string;
  amount?: number;
  reactionType?: string;
  badgeName?: string;
  url?: string;
}

export interface Notification {
  id: string;
  userId: string;
  type: NotificationType;
  title: string;
  message: string;
  metadata: NotificationMetadata;
  isRead: boolean;
  createdAt: string;
  emailDeliveryStatus?: "queued" | "delivered" | "failed" | "suppressed" | null;
  emailDeliveryUpdatedAt?: string | null;
}

export interface NotificationPreferences {
  userId: string;
  reaction: boolean;
  comment: boolean;
  tip: boolean;
  badge: boolean;
  mention: boolean;
  follow: boolean;
  emailNotifications: boolean;
  pushNotifications: boolean;
  topicPreferences?: Record<
    string,
    { muted?: boolean; priority?: boolean }
  >;
}

export interface NotificationFilter {
  type?: NotificationType;
  isRead?: boolean;
  page?: number;
  limit?: number;
}

export interface PaginatedNotifications {
  notifications: Notification[];
  total: number;
  unreadCount: number;
  page: number;
  totalPages: number;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

export function parseNotificationEvent(value: unknown): Notification {
  if (!isRecord(value)) {
    throw new TypeError("Notification event must be an object");
  }
  const requireString = (field: string): string => {
    const fieldValue = value[field];
    if (typeof fieldValue !== "string" || fieldValue.length === 0) {
      throw new TypeError(`Notification event requires string field "${field}"`);
    }
    return fieldValue;
  };
  const id = requireString("id");
  const userId = requireString("userId");
  const type = requireString("type") as NotificationType;
  const title = requireString("title");
  const message = requireString("message");
  const createdAt = requireString("createdAt");
  if (typeof value.isRead !== "boolean") {
    throw new TypeError('Notification event requires boolean field "isRead"');
  }
  if (value.metadata !== undefined && value.metadata !== null && !isRecord(value.metadata)) {
    throw new TypeError("Notification event metadata must be an object");
  }

  const notification: Notification = {
    id,
    userId,
    type,
    title,
    message,
    metadata: isRecord(value.metadata) ? value.metadata : {},
    isRead: value.isRead,
    createdAt,
  };
  return Object.assign(notification, value, {
    metadata: isRecord(value.metadata) ? value.metadata : {},
  });
}

export function parsePaginatedNotifications(value: unknown): PaginatedNotifications {
  if (!isRecord(value) || !Array.isArray(value.notifications)) {
    throw new TypeError("Notification response requires a notifications array");
  }
  if (
    typeof value.total !== "number" ||
    typeof value.unreadCount !== "number"
  ) {
    throw new TypeError("Notification response requires total and unreadCount");
  }
  const notifications = value.notifications.map(parseNotificationEvent);
  const page = typeof value.page === "number" ? value.page : 1;
  const totalPages =
    typeof value.totalPages === "number"
      ? value.totalPages
      : Math.ceil(value.total / Math.max(notifications.length, 1));
  return { notifications, total: value.total, unreadCount: value.unreadCount, page, totalPages };
}
