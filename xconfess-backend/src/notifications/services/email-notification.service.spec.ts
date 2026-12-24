import { Test, TestingModule } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { getRepositoryToken } from '@nestjs/typeorm';
import * as nodemailer from 'nodemailer';
import { EmailNotificationService } from './email-notification.service';
import { NotificationPreference } from '../entities/notification-preference.entity';
import {
  Notification,
  NotificationType,
} from '../entities/notification.entity';
import { NotificationJobData } from '../processors/notification.processor';
import { User } from '../../user/entities/user.entity';

jest.mock('nodemailer');

describe('EmailNotificationService', () => {
  let service: EmailNotificationService;
  let configService: ConfigService;
  let mockPreferenceRepository: any;
  let mockNotificationRepository: any;
  let mockUserRepository: { findOne: jest.Mock };
  let mockNotificationRepository: { findOne: jest.Mock; update: jest.Mock };
  let mockTransporter: any;

  beforeEach(async () => {
    mockTransporter = {
      sendMail: jest.fn().mockResolvedValue(true),
    };

    (nodemailer.createTransport as jest.Mock).mockReturnValue(mockTransporter);

    mockPreferenceRepository = {
      findOne: jest.fn(),
    };
    mockNotificationRepository = {
      findOne: jest.fn().mockResolvedValue(null),
      update: jest.fn().mockResolvedValue({ affected: 1 }),
    };
    mockUserRepository = {
      findOne: jest.fn().mockResolvedValue({
        emailVerified: true,
        privacySettings: {},
        notificationPreferences: {},
      }),
    };
    mockNotificationRepository = {
      findOne: jest.fn(),
      update: jest.fn().mockResolvedValue({ affected: 1 }),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        EmailNotificationService,
        {
          provide: ConfigService,
          useValue: {
            get: jest.fn((key: string) => {
              const config = {
                SMTP_HOST: 'smtp.test.com',
                SMTP_PORT: 587,
                SMTP_SECURE: 'false',
                SMTP_USER: 'test_user',
                SMTP_PASS: 'test_pass',
                SMTP_FROM_EMAIL: 'noreply@test.com',
                APP_URL: 'http://localhost:3000',
              };
              return config[key as keyof typeof config];
            }),
          },
        },
        {
          provide: getRepositoryToken(NotificationPreference),
          useValue: mockPreferenceRepository,
        },
        {
          provide: getRepositoryToken(Notification),
          useValue: mockNotificationRepository,
        },
        {
          provide: getRepositoryToken(User),
          useValue: mockUserRepository,
        },
        {
          provide: getRepositoryToken(Notification),
          useValue: mockNotificationRepository,
        },
      ],
    }).compile();

    service = module.get<EmailNotificationService>(EmailNotificationService);
    configService = module.get<ConfigService>(ConfigService);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  describe('sendEmail via JobData', () => {
    const jobData: NotificationJobData = {
      userId: 'user-id-123',
      type: NotificationType.NEW_MESSAGE,
      title: 'New message',
      message: 'You got a new message',
    };

    const basePreference = {
      userId: 'user-id-123',
      enableEmailNotifications: true,
      emailAddress: 'test@example.com',
      emailAddressVerified: true,
      emailNewMessage: true,
      emailMessageBatch: true,
    };

    it('should not send email if preferences not found', async () => {
      mockPreferenceRepository.findOne.mockResolvedValue(null);

      await service.sendEmail(jobData);

      expect(mockTransporter.sendMail).not.toHaveBeenCalled();
    });

    it('rechecks consent and current channel preferences before a retry', async () => {
      mockPreferenceRepository.findOne.mockResolvedValue(basePreference);
      mockUserRepository.findOne.mockResolvedValue({
        emailVerified: true,
        privacySettings: { dataProcessingConsent: false },
        notificationPreferences: {},
      });

      await expect(
        service.getEmailDeliveryBlockReason(jobData),
      ).resolves.toBe('consent_withdrawn');

      mockUserRepository.findOne.mockResolvedValue({
        emailVerified: true,
        privacySettings: {},
        notificationPreferences: { messages: { email: false } },
      });
      await expect(
        service.getEmailDeliveryBlockReason(jobData),
      ).resolves.toBe('current_channel_preference_disabled');
    });

    it('should not send email if email notifications are disabled globally', async () => {
      mockPreferenceRepository.findOne.mockResolvedValue({
        ...basePreference,
        enableEmailNotifications: false,
      });

      await service.sendEmail(jobData);

      expect(mockTransporter.sendMail).not.toHaveBeenCalled();
    });

    it('sends a priority conversation notification despite disabled email preferences', async () => {
      mockPreferenceRepository.findOne.mockResolvedValue({
        ...basePreference,
        enableEmailNotifications: false,
        emailNewMessage: false,
      });
      mockUserRepository.findOne.mockResolvedValue({
        notificationPreferences: { messages: { email: false } },
      });

      await service.sendEmail({
        ...jobData,
        conversationPriority: true,
      });

      expect(mockUserRepository.findOne).not.toHaveBeenCalled();
      expect(mockTransporter.sendMail).toHaveBeenCalledWith(
        expect.objectContaining({ to: basePreference.emailAddress }),
      );
    });

    it('should not send email if user has no email address', async () => {
      mockPreferenceRepository.findOne.mockResolvedValue({
        ...basePreference,
        emailAddress: null,
      });

      await service.sendEmail(jobData);

      expect(mockTransporter.sendMail).not.toHaveBeenCalled();
    });

    it('should not send email if NEW_MESSAGE is disabled', async () => {
      mockPreferenceRepository.findOne.mockResolvedValue({
        ...basePreference,
        emailNewMessage: false,
      });

      await service.sendEmail(jobData);

      expect(mockTransporter.sendMail).not.toHaveBeenCalled();
    });

    it('should not send email if MESSAGE_BATCH is disabled', async () => {
      mockPreferenceRepository.findOne.mockResolvedValue({
        ...basePreference,
        emailMessageBatch: false,
      });

      await service.sendEmail({
        ...jobData,
        type: NotificationType.MESSAGE_BATCH,
      });

      expect(mockTransporter.sendMail).not.toHaveBeenCalled();
    });

    it('rechecks the current category channel preference before delivery', async () => {
      mockPreferenceRepository.findOne.mockResolvedValue(basePreference);
      mockUserRepository.findOne.mockResolvedValue({
        notificationPreferences: {
          messages: { email: false },
        },
      });

      await service.sendEmail(jobData);

      expect(mockTransporter.sendMail).not.toHaveBeenCalled();
    });

    it('propagates current preference lookup failures so the job can retry', async () => {
      mockPreferenceRepository.findOne.mockResolvedValue(basePreference);
      mockUserRepository.findOne.mockRejectedValue(
        new Error('preference store unavailable'),
      );

      await expect(service.sendEmail(jobData)).rejects.toThrow(
        'preference store unavailable',
      );
      expect(mockTransporter.sendMail).not.toHaveBeenCalled();
    });

    it('should send a new message email with correct template', async () => {
      mockPreferenceRepository.findOne.mockResolvedValue(basePreference);

      await service.sendEmail(jobData);

      expect(mockTransporter.sendMail).toHaveBeenCalledTimes(1);
      const mailOptions = mockTransporter.sendMail.mock.calls[0][0];

      expect(mailOptions.to).toBe('test@example.com');
      expect(mailOptions.subject).toBe('New message on xConfess');
      expect(mailOptions.html).toContain(
        'You received a new anonymous message.',
      );
      expect(mailOptions.html).not.toContain('You got a new message');
      expect(mailOptions.text).not.toContain('You got a new message');
    });

    it('resolves and safely delivers the older notification-reference payload', async () => {
      mockPreferenceRepository.findOne.mockResolvedValue(basePreference);
      mockNotificationRepository.findOne.mockResolvedValue({
        id: 'notification-old',
        userId: 'user-id-123',
        type: NotificationType.NEW_MESSAGE,
        title: 'Legacy queue message',
        message: 'Resolved from the owned notification row',
        metadata: {},
        isEmailSent: false,
      });

      await service.sendEmail({
        userId: 'user-id-123',
        notificationId: 'notification-old',
      } as NotificationJobData);

      expect(mockNotificationRepository.findOne).toHaveBeenCalledWith({
        where: {
          id: 'notification-old',
          userId: 'user-id-123',
        },
      });
      expect(mockTransporter.sendMail).toHaveBeenCalledTimes(1);
      expect(mockTransporter.sendMail.mock.calls[0][0].text).toContain(
        'Resolved from the owned notification row',
      );
      expect(mockNotificationRepository.update).toHaveBeenCalledWith(
        'notification-old',
        expect.objectContaining({ isEmailSent: true }),
      );
    });

    it('should send a message batch email with correct template', async () => {
      mockPreferenceRepository.findOne.mockResolvedValue(basePreference);

      await service.sendEmail({
        ...jobData,
        type: NotificationType.MESSAGE_BATCH,
        metadata: { messageCount: 5 },
      });

      expect(mockTransporter.sendMail).toHaveBeenCalledTimes(1);
      const mailOptions = mockTransporter.sendMail.mock.calls[0][0];

      expect(mailOptions.subject).toBe('5 new messages on xConfess');
      expect(mailOptions.html).toContain('You have 5 unread messages.');
      expect(mailOptions.html).toContain('5');
    });

    it('should send a generic system email with correct template', async () => {
      mockPreferenceRepository.findOne.mockResolvedValue(basePreference);

      await service.sendEmail({
        ...jobData,
        type: NotificationType.SYSTEM,
        title: 'System Alert',
        message: 'Scheduled maintenance soon.',
      });

      expect(mockTransporter.sendMail).toHaveBeenCalledTimes(1);
      const mailOptions = mockTransporter.sendMail.mock.calls[0][0];

      expect(mailOptions.subject).toBe('Account update on xConfess');
      expect(mailOptions.html).toContain(
        'There is a new update for your account.',
      );
      expect(mailOptions.html).not.toContain('System Alert');
      expect(mailOptions.text).not.toContain('Scheduled maintenance soon.');
    });

    it('sends translated copy without including a private message body', async () => {
      mockPreferenceRepository.findOne.mockResolvedValue(basePreference);
      const privateBody = 'PRIVATE-BODY <script>alert("private")</script>';

      await service.sendEmail({
        ...jobData,
        message: privateBody,
        locale: 'es',
      });

      const mailOptions = mockTransporter.sendMail.mock.calls[0][0];
      expect(mailOptions.subject).toBe('Nuevo mensaje en xConfess');
      expect(mailOptions.html).toContain('Has recibido un nuevo mensaje anónimo.');
      expect(mailOptions.html).not.toContain(privateBody);
      expect(mailOptions.text).not.toContain(privateBody);
      expect(mailOptions.html).not.toContain('<script>');
    });

    it('fails delivery for an unregistered notification kind so retries can surface it', async () => {
      mockPreferenceRepository.findOne.mockResolvedValue(basePreference);

      await expect(
        service.sendEmail({
          ...jobData,
          type: 'new_notification_kind',
        }),
      ).rejects.toThrow('Unsupported notification template key');
      expect(mockTransporter.sendMail).not.toHaveBeenCalled();
    });

    it('uses the persisted notification as the queued job source of truth', async () => {
      const storedNotification = {
        id: 'notification-1',
        userId: 'user-id-123',
        type: NotificationType.SYSTEM,
        title: 'Stored system title',
        message: 'Stored system message',
        metadata: {},
      };
      mockPreferenceRepository.findOne.mockResolvedValue({
        ...basePreference,
        emailNewMessage: false,
      });
      mockNotificationRepository.findOne.mockResolvedValue(storedNotification);

      await service.sendEmail({
        ...jobData,
        notificationId: 'notification-1',
      });

      expect(mockNotificationRepository.findOne).toHaveBeenCalledWith({
        where: { id: 'notification-1', userId: 'user-id-123' },
      });
      expect(mockTransporter.sendMail.mock.calls[0][0].subject).toBe(
        'Stored system title',
      );
      expect(mockNotificationRepository.update).toHaveBeenCalledWith(
        { id: 'notification-1', userId: 'user-id-123' },
        expect.objectContaining({
          emailDeliveryStatus: 'delivered',
          isEmailSent: true,
        }),
      );
    });

    it('fails a notification job when its persisted notification is missing', async () => {
      mockNotificationRepository.findOne.mockResolvedValue(null);

      await expect(
        service.sendEmail({ ...jobData, notificationId: 'missing' }),
      ).rejects.toThrow('Queued notification was not found for its owner');

      expect(mockTransporter.sendMail).not.toHaveBeenCalled();
    });

    it('does not retry a sent email when receipt persistence fails', async () => {
      mockPreferenceRepository.findOne.mockResolvedValue(basePreference);
      mockNotificationRepository.findOne.mockResolvedValue({
        id: 'notification-1',
        userId: 'user-id-123',
        type: NotificationType.SYSTEM,
        title: 'System notice',
        message: 'A system notice',
        metadata: {},
      });
      mockNotificationRepository.update.mockRejectedValue(
        new Error('receipt store unavailable'),
      );

      await expect(
        service.sendEmail({ ...jobData, notificationId: 'notification-1' }),
      ).resolves.toBeUndefined();

      expect(mockTransporter.sendMail).toHaveBeenCalledTimes(1);
    });

    it('should bubble up generic errors when parsing or sending fails', async () => {
      mockPreferenceRepository.findOne.mockResolvedValue(basePreference);
      mockTransporter.sendMail.mockRejectedValue(new Error('SMTP Error'));

      await expect(service.sendEmail(jobData)).rejects.toThrow('SMTP Error');
    });
  });
});
