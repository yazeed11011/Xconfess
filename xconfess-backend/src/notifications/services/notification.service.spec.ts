import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { getQueueToken } from '@nestjs/bullmq';
import { NotificationService } from './notification.service';
import {
  Notification,
  NotificationDeliveryStatus,
  NotificationType,
} from '../entities/notification.entity';
import { NotificationPreference } from '../entities/notification-preference.entity';
import { NOTIFICATION_QUEUE } from '../processors/notification.processor';
import { AppLogger } from '../../logger/logger.service';
import { ConfigService } from '@nestjs/config';
import { User } from '../../user/entities/user.entity';
import { ConversationNotificationPreference } from '../entities/conversation-notification-preference.entity';
import { NotificationDeliveryState } from '../delivery-state';
import { NotificationDeliveryMetricsService } from '../../analytics/notification-delivery-metrics.service';

describe('NotificationService', () => {
  let service: NotificationService;
  let queueMock: { add: jest.Mock };
  let preferenceRepoMock: {
    findOne: jest.Mock;
    create: jest.Mock;
    save: jest.Mock;
  };
  let notificationRepoMock: {
    create: jest.Mock;
    save: jest.Mock;
    findOne: jest.Mock;
    update: jest.Mock;
  };
  let appLoggerMock: { incrementCounter: jest.Mock; warn: jest.Mock };
  let userRepoMock: {
    findOne: jest.Mock;
    save: jest.Mock;
    manager: { transaction: jest.Mock };
  };

  beforeEach(async () => {
    queueMock = {
      add: jest.fn().mockResolvedValue({ id: 'job-123' }),
    };

    appLoggerMock = {
      incrementCounter: jest.fn(),
      warn: jest.fn(),
      error: jest.fn(),
    };

    preferenceRepoMock = {
      findOne: jest.fn(),
      create: jest.fn().mockImplementation((p) => p),
      save: jest.fn().mockImplementation(async (p) => p),
    };

    notificationRepoMock = {
      create: jest.fn().mockImplementation((n) => ({ id: 'notif-1', ...n })),
      save: jest.fn().mockImplementation(async (n) => n),
      findOne: jest.fn().mockResolvedValue(null),
      update: jest.fn().mockResolvedValue({ affected: 1 }),
    };

    userRepoMock = {
      findOne: jest.fn().mockResolvedValue(null),
      save: jest.fn().mockImplementation(async (user) => user),
      manager: {
        transaction: jest.fn(async (work) =>
          work({
            getRepository: (entity) =>
              entity === User ? userRepoMock : preferenceRepoMock,
          }),
        ),
      },
    };
    conversationPreferenceRepoMock = {
      findOne: jest.fn().mockResolvedValue(null),
    };
    deliveryMetricsMock = {
      recordOutcome: jest.fn().mockResolvedValue(undefined),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        NotificationService,
        {
          provide: getRepositoryToken(Notification),
          useValue: notificationRepoMock,
        },
        {
          provide: getRepositoryToken(NotificationPreference),
          useValue: preferenceRepoMock,
        },
        {
          provide: getRepositoryToken(User),
          useValue: userRepoMock,
        },
        {
          provide: getRepositoryToken(ConversationNotificationPreference),
          useValue: conversationPreferenceRepoMock,
        },
        {
          provide: NotificationDeliveryMetricsService,
          useValue: deliveryMetricsMock,
        },
        {
          provide: getQueueToken(NOTIFICATION_QUEUE),
          useValue: queueMock,
        },
        {
          provide: AppLogger,
          useValue: appLoggerMock,
        },
        {
          provide: ConfigService,
          useValue: {
            get: jest.fn((key: string) =>
              key === 'ENABLE_BACKGROUND_JOBS' ? 'true' : undefined,
            ),
          },
        },
      ],
    }).compile();

    service = module.get<NotificationService>(NotificationService);
    appLoggerMock = module.get<AppLogger>(AppLogger) as any;
  });

  describe('enqueueNotification conversation overrides', () => {
    const payload = {
      userId: '17',
      senderId: '22222222-2222-4222-8222-222222222222',
      conversation: {
        confessionId: '11111111-1111-4111-8111-111111111111',
        senderId: '22222222-2222-4222-8222-222222222222',
      },
      message: '[Encrypted message]',
    };

    it('does not enqueue muted conversations', async () => {
      conversationPreferenceRepoMock.findOne.mockResolvedValue({
        muted: true,
        priority: true,
      });

      const outcome = await service.enqueueNotification(
        'message_notification',
        payload,
        'message-1',
      );

      expect(conversationPreferenceRepoMock.findOne).toHaveBeenCalledWith({
        where: {
          ownerUserId: 17,
          confessionId: payload.conversation.confessionId,
          senderId: payload.conversation.senderId,
        },
        select: { muted: true, priority: true },
      });
      expect(queueMock.add).not.toHaveBeenCalled();
      expect(outcome).toMatchObject({
        state: NotificationDeliveryState.SKIPPED,
        reason: 'conversation_muted',
      });
      expect(deliveryMetricsMock.recordOutcome).toHaveBeenCalledWith('skipped');
    });

    it('records an enqueue failure and propagates it for retry', async () => {
      queueMock.add.mockRejectedValueOnce(new Error('queue unavailable'));

      await expect(
        service.enqueueNotification('system', { title: 'Synthetic', message: 'Synthetic' }),
      ).rejects.toThrow('queue unavailable');

      expect(deliveryMetricsMock.recordOutcome).toHaveBeenCalledWith('failed');
    });

    it('enqueues priority conversations despite ordinary email suppression', async () => {
      conversationPreferenceRepoMock.findOne.mockResolvedValue({
        muted: false,
        priority: true,
      });
      jest.spyOn(service, 'shouldDeliverEmail').mockResolvedValue(false);

      await service.enqueueNotification('reply_notification', payload, 'reply-1');

      expect(service.shouldDeliverEmail).not.toHaveBeenCalled();
      expect(userRepoMock.findOne).not.toHaveBeenCalled();
      expect(queueMock.add).toHaveBeenCalledWith(
        'send-notification',
        expect.objectContaining({
          type: 'reply_notification',
          conversationPriority: true,
        }),
        { jobId: 'reply-1' },
      );
    });

    it('propagates preference-store failures without enqueueing', async () => {
      conversationPreferenceRepoMock.findOne.mockRejectedValue(
        new Error('conversation preference store unavailable'),
      );

      await expect(
        service.enqueueNotification('message_notification', payload),
      ).rejects.toThrow('conversation preference store unavailable');
      expect(queueMock.add).not.toHaveBeenCalled();
    });
  });

  describe('createNotification', () => {
    it('should dispatch an email job to the queue if preferences allow it', async () => {
      // Arrange
      preferenceRepoMock.findOne.mockResolvedValue({
        userId: 'user-1',
        enableInAppNotifications: true,
        enableEmailNotifications: true,
        emailAddress: 'test@example.com',
        emailAddressVerified: true,
        inAppNewMessage: true,
        emailNewMessage: true,
        enableQuietHours: false,
      });

      // Act
      await service.createNotification({
        userId: 'user-1',
        type: NotificationType.NEW_MESSAGE,
        title: 'Title',
        message: 'Message',
      });

      // Assert
      expect(queueMock.add).toHaveBeenCalledTimes(1);
      expect(queueMock.add).toHaveBeenCalledWith(
        'send-notification',
        expect.objectContaining({
          notificationId: 'notif-1',
          userId: 'user-1',
          type: NotificationType.NEW_MESSAGE,
          title: 'Title',
          message: 'Message',
        }),
        { jobId: 'email-notif-1' },
      );
    });

    it('should not dispatch an email job if email notifications are disabled', async () => {
      // Arrange
      preferenceRepoMock.findOne.mockResolvedValue({
        userId: 'user-1',
        enableInAppNotifications: true,
        enableEmailNotifications: false,
        emailAddress: 'test@example.com',
        inAppNewMessage: true,
        emailNewMessage: true,
        enableQuietHours: false,
      });

      // Act
      await service.createNotification({
        userId: 'user-1',
        type: NotificationType.NEW_MESSAGE,
        title: 'Title',
        message: 'Message',
      });

      // Assert
      expect(queueMock.add).not.toHaveBeenCalled();
    });

    it('suppresses notifications for a muted topic', async () => {
      preferenceRepoMock.findOne.mockResolvedValue({
        userId: 'user-1',
        enableInAppNotifications: true,
        enableQuietHours: false,
        topicPreferences: {
          privacy: { muted: true },
        },
      });

      const result = await service.createNotification({
        userId: 'user-1',
        type: NotificationType.SYSTEM,
        title: 'Topic update',
        message: 'A followed topic changed',
        metadata: { topic: 'privacy' },
      });

      expect(result).toBeNull();
      expect(notificationRepoMock.save).not.toHaveBeenCalled();
    });

    it('delivers a priority topic notification despite global suppression', async () => {
      preferenceRepoMock.findOne.mockResolvedValue({
        userId: 'user-1',
        enableInAppNotifications: false,
        enableEmailNotifications: false,
        enableQuietHours: true,
        quietHoursStart: '00:00:00',
        quietHoursEnd: '23:59:59',
        topicPreferences: {
          security: { priority: true },
        },
      });

      const result = await service.createNotification({
        userId: 'user-1',
        type: NotificationType.SYSTEM,
        title: 'Security update',
        message: 'A priority topic changed',
        metadata: { topic: 'security' },
      });

      expect(result).toEqual(expect.objectContaining({ id: 'notif-1' }));
      expect(notificationRepoMock.save).toHaveBeenCalled();
    });

    it('should emit queue enqueue metrics when scheduling a notification job', async () => {
      // Arrange
      preferenceRepoMock.findOne.mockResolvedValue({
        userId: 'user-1',
        enableInAppNotifications: true,
        enableEmailNotifications: true,
        emailAddress: 'test@example.com',
        emailAddressVerified: true,
        inAppNewMessage: true,
        emailNewMessage: true,
        enableQuietHours: false,
      });

      // Act
      await service.createNotification({
        userId: 'user-1',
        type: NotificationType.NEW_MESSAGE,
        title: 'Title',
        message: 'Message',
      });

      // Assert
      expect(queueMock.add).toHaveBeenCalledTimes(1);
      expect(appLoggerMock.incrementCounter).toHaveBeenCalledWith(
        'notification_queue_enqueued_total',
        1,
        expect.objectContaining({
          queue: NOTIFICATION_QUEUE,
          jobName: 'send-notification',
          notificationType: NotificationType.NEW_MESSAGE,
        }),
      );
    });

    it('suppresses duplicate notifications by deterministic source key', async () => {
      const existingNotification = {
        id: 'notif-existing',
        userId: 'user-1',
        type: NotificationType.COMMENT_REPLY,
        sourceKey: 'user-1:comment_reply:42',
      };

      preferenceRepoMock.findOne.mockResolvedValue({
        userId: 'user-1',
        enableInAppNotifications: true,
        enableEmailNotifications: false,
        inAppNewMessage: true,
        enableQuietHours: false,
      });
      notificationRepoMock.findOne.mockResolvedValue(existingNotification);

      const result = await service.createNotification({
        userId: 'user-1',
        type: NotificationType.COMMENT_REPLY,
        title: 'New reply',
        message: 'A comment arrived',
        metadata: { commentId: 42 },
      });

      expect(result).toBe(existingNotification);
      expect(notificationRepoMock.findOne).toHaveBeenCalledWith({
        where: { sourceKey: 'user-1:comment_reply:42' },
      });
      expect(notificationRepoMock.create).not.toHaveBeenCalled();
      expect(notificationRepoMock.save).not.toHaveBeenCalled();
      expect(appLoggerMock.incrementCounter).toHaveBeenCalledWith(
        'notification_duplicate_suppressed_total',
        1,
        { notificationType: NotificationType.COMMENT_REPLY },
      );
    });

    it('persists sourceKey for message, comment, reaction, and explicit source events', async () => {
      preferenceRepoMock.findOne.mockResolvedValue({
        userId: 'user-1',
        enableInAppNotifications: true,
        enableEmailNotifications: false,
        inAppNewMessage: true,
        enableQuietHours: false,
      });

      await service.createNotification({
        userId: 'user-1',
        type: NotificationType.NEW_MESSAGE,
        title: 'New message',
        message: 'Hello',
        metadata: { messageId: 'message-7' },
      });

      expect(notificationRepoMock.create).toHaveBeenCalledWith(
        expect.objectContaining({
          sourceKey: 'user-1:new_message:message-7',
        }),
      );
    });

    it('returns the existing notification when concurrent sourceKey insert races hit the unique index', async () => {
      const existingNotification = {
        id: 'notif-existing',
        userId: 'user-1',
        type: NotificationType.NEW_MESSAGE,
        sourceKey: 'user-1:new_message:message-7',
      };

      preferenceRepoMock.findOne.mockResolvedValue({
        userId: 'user-1',
        enableInAppNotifications: true,
        enableEmailNotifications: false,
        inAppNewMessage: true,
        enableQuietHours: false,
      });
      notificationRepoMock.findOne
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(existingNotification);
      notificationRepoMock.save.mockRejectedValueOnce({
        code: '23505',
      });

      const result = await service.createNotification({
        userId: 'user-1',
        type: NotificationType.NEW_MESSAGE,
        title: 'New message',
        message: 'Hello',
        metadata: { messageId: 'message-7' },
      });

      expect(result).toBe(existingNotification);
      expect(notificationRepoMock.findOne).toHaveBeenLastCalledWith({
        where: { sourceKey: 'user-1:new_message:message-7' },
      });
    });
  });

  describe('updateUserPreference constraint failures', () => {
    it('surfaces database check-constraint violations without converting them to success', async () => {
      preferenceRepoMock.findOne.mockResolvedValue({
        userId: 'user-1',
        timezone: 'UTC',
      });
      preferenceRepoMock.save.mockRejectedValue({
        code: '23514',
        constraint: 'CHK_notification_preferences_timezone_valid',
      });

      await expect(
        service.updateUserPreference('user-1', { timezone: 'Not/A_Timezone' }),
      ).rejects.toMatchObject({
        code: '23514',
        constraint: 'CHK_notification_preferences_timezone_valid',
      });
    });
  });

  describe('shouldDeliverEmail', () => {
    const preference = {
      userId: '1',
      enableEmailNotifications: true,
      emailAddress: 'person@example.test',
      emailAddressVerified: true,
      emailNewMessage: true,
      emailMessageBatch: true,
    };

    it('rechecks the latest category channel preference', async () => {
      preferenceRepoMock.findOne.mockResolvedValue(preference);
      userRepoMock.findOne.mockResolvedValue({
        notificationPreferences: {
          messages: { email: false },
        },
      });

      await expect(
        service.shouldDeliverEmail('1', NotificationType.NEW_MESSAGE),
      ).resolves.toBe(false);
    });

    it('propagates preference lookup errors so queued delivery can retry', async () => {
      preferenceRepoMock.findOne.mockResolvedValue(preference);
      userRepoMock.findOne.mockRejectedValue(new Error('database unavailable'));

      await expect(
        service.shouldDeliverEmail('1', NotificationType.NEW_MESSAGE),
      ).rejects.toThrow('database unavailable');
    });

    describe('clearNotificationHistory', () => {
      it('deletes only a bounded owner-scoped batch and returns a fresh unread count', async () => {
        notificationRepoMock.find.mockResolvedValue([
          { id: 'old-1' },
          { id: 'old-2' },
        ]);
        notificationRepoMock.delete.mockResolvedValue({ affected: 2 });
        notificationRepoMock.count
          .mockResolvedValueOnce(3)
          .mockResolvedValueOnce(4);

        const result = await service.clearNotificationHistory('owner-1', 90, 2);

        expect(notificationRepoMock.find).toHaveBeenCalledWith(
          expect.objectContaining({
            where: expect.objectContaining({ userId: 'owner-1' }),
            take: 2,
            order: { createdAt: 'ASC' },
          }),
        );
        const selectedTypes =
          notificationRepoMock.find.mock.calls[0][0].where.type._value;
        expect(selectedTypes).not.toContain(NotificationType.SYSTEM);
        expect(selectedTypes).toContain(NotificationType.MESSAGE_BATCH);
        expect(notificationRepoMock.delete).toHaveBeenCalledWith(
          expect.objectContaining({
            userId: 'owner-1',
            id: expect.any(Object),
          }),
        );
        expect(result).toMatchObject({
          removedCount: 2,
          unreadCount: 3,
          hasMore: true,
          retentionDays: 90,
        });
      });

      it('is safe to retry after matching notifications have already been removed', async () => {
        notificationRepoMock.find.mockResolvedValue([]);
        notificationRepoMock.count
          .mockResolvedValueOnce(0)
          .mockResolvedValueOnce(0);

        await expect(
          service.clearNotificationHistory('owner-1', 90, 50),
        ).resolves.toMatchObject({
          removedCount: 0,
          unreadCount: 0,
          hasMore: false,
        });
        expect(notificationRepoMock.delete).not.toHaveBeenCalled();
      });
    });

    describe('effective notification preferences', () => {
      it('returns channel state and verification from persisted server policy', async () => {
        preferenceRepoMock.findOne.mockResolvedValue({
          userId: '1',
          enableInAppNotifications: false,
          enableEmailNotifications: true,
          emailAddress: 'verified@example.test',
          enableQuietHours: false,
        });
        userRepoMock.findOne.mockResolvedValue({
          id: 1,
          emailVerified: false,
          notificationPreferences: {
            comments: { inApp: true, email: true, push: false },
            reaction: false,
          },
        });

        const result = await service.getEffectiveNotificationPolicy('1');

        expect(result.preferences.comments).toEqual({
          inApp: true,
          email: true,
          push: false,
        });
        expect(result.effective.categories.comments).toMatchObject({
          inApp: { enabled: false, status: 'disabled' },
          email: { enabled: false, status: 'unverified' },
          push: { enabled: false, status: 'disabled' },
        });
        expect(result.preferences.reactions).toEqual({
          inApp: false,
          email: false,
          push: false,
        });
      });

      it('persists only allowed settings on the authenticated user record', async () => {
        const user = { id: 1, notificationPreferences: { comments: { email: true } } };
        userRepoMock.findOne.mockResolvedValue(user);

        await service.updateEffectiveNotificationPreferences('1', {
          comments: { email: false },
          enableQuietHours: true,
        });

        expect(userRepoMock.save).toHaveBeenCalledWith(
          expect.objectContaining({
            id: 1,
            notificationPreferences: {
              comments: { email: false },
              enableQuietHours: true,
            },
          }),
        );
      });
    });
  });

  describe('previewPolicy', () => {
    it('evaluates unsaved topic and quiet-hour settings without saving or enqueueing', async () => {
      userRepoMock.findOne.mockResolvedValue({
        id: 1,
        notificationPreferences: {
          system: { inApp: true, email: false, push: false },
          topicPreferences: { security: { muted: true } },
          enableQuietHours: false,
        },
      });
      preferenceRepoMock.findOne.mockResolvedValue({
        userId: '1',
        enableInAppNotifications: true,
        enableEmailNotifications: false,
        emailAddressVerified: false,
        enableQuietHours: true,
        quietHoursStart: '22:00',
        quietHoursEnd: '08:00',
        timezone: 'America/New_York',
        topicPreferences: { security: { muted: true } },
      });

      const result = await service.previewPolicy('1', {
        previewAt: '2026-12-23T04:00:00.000Z',
        preferences: {
          system: { inApp: true, email: false, push: false },
          topicPreferences: { security: { muted: false, priority: true } },
        },
      });

      expect(result.valid).toBe(true);
      expect(
        result.events.find((event) => event.type === NotificationType.SYSTEM)
          ?.channels.inApp,
      ).toEqual({ enabled: false, reason: 'quiet_hours' });
      expect(
        result.events.find((event) => event.topic === 'security')?.channels
          .inApp,
      ).toEqual({ enabled: true, reason: 'enabled' });
      expect(queueMock.add).not.toHaveBeenCalled();
      expect(preferenceRepoMock.save).not.toHaveBeenCalled();
    });

    it('reports invalid timezone and unverified enabled email explicitly', async () => {
      userRepoMock.findOne.mockResolvedValue({
        id: 1,
        notificationPreferences: {
          system: { inApp: true, email: true, push: false },
          topicPreferences: { security: { priority: 'sometimes' } },
        },
      });
      preferenceRepoMock.findOne.mockResolvedValue({
        userId: '1',
        enableQuietHours: true,
        quietHoursStart: '22:00',
        quietHoursEnd: '08:00',
        timezone: 'Invalid/Zone',
        emailAddressVerified: false,
      });

      const result = await service.previewPolicy('1', {
        previewAt: '2026-12-23T04:00:00.000Z',
      });

      expect(result.valid).toBe(false);
      expect(result.issues.map((issue) => issue.code)).toContain(
        'invalid_timezone',
      );
      expect(result.issues.map((issue) => issue.code)).toContain(
        'email_not_verified',
      );
      expect(result.issues.map((issue) => issue.code)).toContain(
        'invalid_topic_preference',
      );
      expect(queueMock.add).not.toHaveBeenCalled();
    });
  });

  describe('updateDeliveryPreferences', () => {
    it('saves channel and quiet-hour settings together for the authenticated owner', async () => {
      const user = { id: 1, notificationPreferences: {} };
      const preference = {
        userId: '1',
        emailAddressVerified: true,
        enableQuietHours: false,
      };
      userRepoMock.findOne.mockResolvedValue(user);
      preferenceRepoMock.findOne.mockResolvedValue(preference);

      await service.updateDeliveryPreferences('1', {
        messages: { inApp: true, email: true, push: false },
        enableQuietHours: true,
        quietHoursStart: '22:00',
        quietHoursEnd: '08:00',
        timezone: 'America/New_York',
      });

      expect(userRepoMock.manager.transaction).toHaveBeenCalledTimes(1);
      expect(userRepoMock.save).toHaveBeenCalledWith(
        expect.objectContaining({
          id: 1,
          notificationPreferences: expect.objectContaining({
            messages: { inApp: true, email: true, push: false },
            timezone: 'America/New_York',
          }),
        }),
      );
      expect(preferenceRepoMock.save).toHaveBeenCalledWith(
        expect.objectContaining({
          enableQuietHours: true,
          timezone: 'America/New_York',
          emailAddressVerified: true,
        }),
      );
      expect(queueMock.add).not.toHaveBeenCalled();
    });

    it('rejects an unverified email activation without persisting partial settings', async () => {
      userRepoMock.findOne.mockResolvedValue({
        id: 1,
        notificationPreferences: { system: { email: false } },
      });
      preferenceRepoMock.findOne.mockResolvedValue({
        userId: '1',
        emailAddressVerified: false,
        enableQuietHours: false,
      });

      await expect(
        service.updateDeliveryPreferences('1', {
          system: { email: true },
        }),
      ).rejects.toThrow(
        'Verify an email address before enabling email notifications',
      );

      expect(userRepoMock.save).not.toHaveBeenCalled();
      expect(preferenceRepoMock.save).not.toHaveBeenCalled();
      expect(queueMock.add).not.toHaveBeenCalled();
    });
  });

  describe('updateUserPreference', () => {
    it('cannot mark an email as verified through the legacy preference endpoint', async () => {
      const preference = {
        userId: '1',
        emailAddress: 'person@example.test',
        emailAddressVerified: false,
        enableEmailNotifications: false,
      };
      preferenceRepoMock.findOne.mockResolvedValue(preference);

      const updated = await service.updateUserPreference('1', {
        emailAddressVerified: true,
      });

      expect(updated.emailAddressVerified).toBe(false);
      expect(preferenceRepoMock.save).toHaveBeenCalledWith(
        expect.objectContaining({ emailAddressVerified: false }),
      );
    });

    it('invalidates verification and disables email when the address changes', async () => {
      const preference = {
        userId: '1',
        emailAddress: 'old@example.test',
        emailAddressVerified: true,
        enableEmailNotifications: true,
      };
      preferenceRepoMock.findOne.mockResolvedValue(preference);

      const updated = await service.updateUserPreference('1', {
        emailAddress: 'new@example.test',
      });

      expect(updated).toEqual(
        expect.objectContaining({
          emailAddress: 'new@example.test',
          emailAddressVerified: false,
          enableEmailNotifications: false,
        }),
      );
    });
  });

  it('marks email enqueue failures as failed and propagates the queue error', async () => {
    preferenceRepoMock.findOne.mockResolvedValue({
      userId: 'user-1',
      enableInAppNotifications: true,
      inAppNewMessage: true,
      enableEmailNotifications: true,
      emailAddress: 'test@example.com',
      emailAddressVerified: true,
      emailNewMessage: true,
      enableQuietHours: false,
    });
    queueMock.add.mockRejectedValueOnce(new Error('queue unavailable'));

    await expect(
      service.createNotification({
        userId: 'user-1',
        type: NotificationType.NEW_MESSAGE,
        title: 'Title',
        message: 'Message',
      }),
    ).rejects.toThrow('queue unavailable');

    expect(notificationRepoMock.create).toHaveBeenCalledWith(
      expect.objectContaining({
        emailDeliveryStatus: NotificationDeliveryStatus.QUEUED,
      }),
    );
    expect(notificationRepoMock.update).toHaveBeenCalledWith(
      'notif-1',
      expect.objectContaining({
        emailDeliveryStatus: NotificationDeliveryStatus.FAILED,
      }),
    );
  });

  it('scopes delivery receipts to the owner and returns no provider data', async () => {
    notificationRepoMock.findOne.mockResolvedValue({
      id: 'notification-1',
      emailDeliveryStatus: NotificationDeliveryStatus.DELIVERED,
      emailDeliveryUpdatedAt: new Date('2026-12-22T12:00:00.000Z'),
    });

    const receipt = await service.getNotificationDeliveryStatus(
      'notification-1',
      '7',
    );

    expect(notificationRepoMock.findOne).toHaveBeenCalledWith({
      where: { id: 'notification-1', userId: '7' },
      select: ['id', 'emailDeliveryStatus', 'emailDeliveryUpdatedAt'],
    });
    expect(receipt).toEqual({
      state: NotificationDeliveryStatus.DELIVERED,
      updatedAt: new Date('2026-12-22T12:00:00.000Z'),
    });
    expect(receipt).not.toHaveProperty('emailAddress');
    expect(receipt).not.toHaveProperty('providerResponse');
  });

  it('does not reveal a delivery receipt for another owner', async () => {
    notificationRepoMock.findOne.mockResolvedValue(null);

    await expect(
      service.getNotificationDeliveryStatus('notification-1', '7'),
    ).rejects.toThrow('Notification not found');
  });
});
