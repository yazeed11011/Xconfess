import { Test, TestingModule } from '@nestjs/testing';
jest.mock('./gateways/notification.gateway', () => ({
  NotificationGateway: class NotificationGateway {},
}));
import { NotificationController } from './notifications.controller';
import { NotificationService } from './services/notification.service';
import { NotificationChannelVerificationService } from './services/notification-channel-verification.service';

describe('NotificationsController', () => {
  let controller: NotificationController;
  let notificationService: jest.Mocked<Pick<
    NotificationService,
    'clearNotificationHistory' | 'getEffectiveNotificationPolicy'
  >>;
  let notificationGateway: { syncUser: jest.Mock };

  beforeEach(async () => {
    notificationService = {
      clearNotificationHistory: jest.fn().mockResolvedValue({
        removedCount: 2,
        unreadCount: 1,
        hasMore: false,
        retentionDays: 90,
      }),
      getEffectiveNotificationPolicy: jest.fn().mockResolvedValue({
        preferences: {},
        effective: {},
      }),
    };
    notificationGateway = { syncUser: jest.fn().mockResolvedValue(undefined) };
    const module: TestingModule = await Test.createTestingModule({
      controllers: [NotificationController],
      providers: [
        {
          provide: NotificationService,
          useValue: notificationService,
        },
        {
          provide: NotificationGateway,
          useValue: notificationGateway,
        },
        {
          provide: NotificationChannelVerificationService,
          useValue: {},
        },
      ],
    }).compile();

    controller = module.get<NotificationController>(NotificationController);
  });

  it('should be defined', () => {
    expect(controller).toBeDefined();
  });

  it('clears only the authenticated user’s bounded history and syncs unread state', async () => {
    const result = await controller.clearNotificationHistory(
      { user: { id: 'owner-1' } },
      '30',
      '12',
    );

    expect(notificationService.clearNotificationHistory).toHaveBeenCalledWith(
      'owner-1',
      30,
      12,
    );
    expect(notificationGateway.syncUser).toHaveBeenCalledWith('owner-1');
    expect(result).toMatchObject({ removedCount: 2, unreadCount: 1 });
  });

  it('rejects invalid retention and out-of-range batch sizes', async () => {
    await expect(
      controller.clearNotificationHistory({ user: { id: 'owner-1' } }, '60', '50'),
    ).rejects.toThrow('retentionDays must be');
    await expect(
      controller.clearNotificationHistory({ user: { id: 'owner-1' } }, '90', '101'),
    ).rejects.toThrow('limit must be');
    expect(notificationService.clearNotificationHistory).not.toHaveBeenCalled();
  });
});
