import { NotificationJobData } from './processors/notification.processor';

const REQUIRED_STRING_FIELDS = ['userId', 'type', 'title', 'message'] as const;

export function parseNotificationJobData(value: unknown): NotificationJobData {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new TypeError('Notification event must be an object');
  }

  const data = value as Record<string, unknown>;
  const isLegacyNotificationReference =
    (data.version === undefined || data.version === 0) &&
    typeof data.userId === 'string' &&
    data.userId.length > 0 &&
    typeof data.notificationId === 'string' &&
    data.notificationId.length > 0 &&
    (typeof data.type !== 'string' ||
      typeof data.title !== 'string' ||
      typeof data.message !== 'string');

  if (isLegacyNotificationReference) {
    return value as NotificationJobData;
  }

  for (const field of REQUIRED_STRING_FIELDS) {
    if (typeof data[field] !== 'string' || data[field].length === 0) {
      throw new TypeError(`Notification event requires string field "${field}"`);
    }
  }

  if (
    data.metadata !== undefined &&
    (data.metadata === null ||
      typeof data.metadata !== 'object' ||
      Array.isArray(data.metadata))
  ) {
    throw new TypeError('Notification event metadata must be an object');
  }

  return value as NotificationJobData;
}
