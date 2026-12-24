import { NotificationType } from './entities/notification.entity';
import {
  getNotificationRetentionClass,
  NotificationRetentionClass,
} from './notification-retention';

describe('notification retention classes', () => {
  it('classifies activity notifications as clearable and system notices as protected', () => {
    expect(
      getNotificationRetentionClass(NotificationType.COMMENT_REPLY),
    ).toBe(NotificationRetentionClass.ACTIVITY);
    expect(
      getNotificationRetentionClass(NotificationType.SYSTEM),
    ).toBe(NotificationRetentionClass.PROTECTED);
  });
});
