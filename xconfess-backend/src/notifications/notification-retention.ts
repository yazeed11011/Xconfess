import { NotificationType } from './entities/notification.entity';

export enum NotificationRetentionClass {
  ACTIVITY = 'activity',
  PROTECTED = 'protected',
}

export const NOTIFICATION_RETENTION_DAYS = [30, 90, 180, 365] as const;
export const DEFAULT_NOTIFICATION_RETENTION_DAYS = 90;
export const MAX_NOTIFICATION_CLEANUP_BATCH_SIZE = 100;

export function getNotificationRetentionClass(
  type: NotificationType,
): NotificationRetentionClass {
  switch (type) {
    case NotificationType.NEW_MESSAGE:
    case NotificationType.MESSAGE_BATCH:
    case NotificationType.MENTION:
    case NotificationType.COMMENT_REPLY:
      return NotificationRetentionClass.ACTIVITY;
    case NotificationType.SYSTEM:
    default:
      return NotificationRetentionClass.PROTECTED;
  }
}

export function isNotificationRetentionDays(
  value: number,
): value is (typeof NOTIFICATION_RETENTION_DAYS)[number] {
  return (NOTIFICATION_RETENTION_DAYS as readonly number[]).includes(value);
}
