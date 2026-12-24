import { Injectable, Logger, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import * as nodemailer from 'nodemailer';
import { User } from '../../user/entities/user.entity';
import {
  Notification,
  NotificationDeliveryStatus,
  NotificationType,
} from '../entities/notification.entity';
import { NotificationPreference } from '../entities/notification-preference.entity';
import { NotificationJobData } from '../processors/notification.processor';
import { isQuietHoursAt } from '../quiet-hours';
import { getNotificationChannelPreferences } from '../notification-channel-preferences';
import {
  renderNotificationCopy,
  resolveNotificationTemplateKey,
} from '../notification-copy';

@Injectable()
export class EmailNotificationService {
  private readonly logger = new Logger(EmailNotificationService.name);
  private transporter: nodemailer.Transporter;

  constructor(
    private configService: ConfigService,
    @InjectRepository(NotificationPreference)
    private preferenceRepository: Repository<NotificationPreference>,
    @InjectRepository(Notification)
    private notificationRepository: Repository<Notification>,
    @InjectRepository(User)
    private readonly userRepository: Repository<User>,
    @InjectRepository(Notification)
    @Optional()
    private readonly notificationRepository: Repository<Notification>,
  ) {
    this.transporter = nodemailer.createTransport({
      host: this.configService.get<string>('SMTP_HOST'),
      port: this.configService.get<number>('SMTP_PORT'),
      secure: this.configService.get<string>('SMTP_SECURE') === 'true',
      connectionTimeout: this.getSmtpTimeout(
        'MAIL_CONNECTION_TIMEOUT_MS',
        5000,
      ),
      greetingTimeout: this.getSmtpTimeout('MAIL_GREETING_TIMEOUT_MS', 5000),
      socketTimeout: this.getSmtpTimeout('MAIL_SOCKET_TIMEOUT_MS', 10000),
      auth: {
        user: this.configService.get<string>('SMTP_USER'),
        pass: this.configService.get<string>('SMTP_PASS'),
      },
    });
  }

  private getSmtpTimeout(key: string, fallback: number): number {
    const configured = Number(this.configService.get<number>(key, fallback));
    return Number.isFinite(configured)
      ? Math.min(30000, Math.max(500, configured))
      : fallback;
  }

  async sendEmail(data: NotificationJobData): Promise<void> {
    const userId = data.userId;
    let notification: Notification = {
      id: data._meta?.originalJobId || 'job-' + Date.now(),
      type: data.type,
      userId,
      title: data.title,
      message: data.message,
      metadata: data.metadata,
    } as Notification;
    if (data.notificationId && this.notificationRepository) {
      const storedNotification = await this.notificationRepository.findOne({
        where: { id: data.notificationId, userId },
      });
      if (!storedNotification) {
        throw new Error('Queued notification was not found for its owner');
      }
      notification = storedNotification;
    }
    const notificationType = notification.type;

    const preference = await this.preferenceRepository.findOne({
      where: { userId },
    });
    const user = await this.userRepository.findOne({
      where: { id: Number(userId) },
    });
    const topic = notification.metadata?.topic;
    const topicPreference = topic
      ? user?.notificationPreferences?.topicPreferences?.[topic]
      : undefined;
    const legacyTopicPreference = topic
      ? preference.topicPreferences?.[topic]
      : undefined;
    if (topicPreference?.muted || legacyTopicPreference?.muted) {
      this.logDiscarded(notificationType, 'topic_muted');
      await this.updateDeliveryState(
        data,
        NotificationDeliveryStatus.SUPPRESSED,
      );
      return;
    }
    const priority = Boolean(
      topicPreference?.priority || legacyTopicPreference?.priority,
    );
    if (
      !preference ||
      !preference.emailAddress ||
      !preference.emailAddressVerified
    ) {
      this.logDiscarded(notificationType, 'email_not_verified');
      await this.updateDeliveryState(
        data,
        NotificationDeliveryStatus.SUPPRESSED,
      );
      return;
    }
    if (!priority && !preference.enableEmailNotifications) {
      this.logDiscarded(notificationType, 'channel_disabled');
      await this.updateDeliveryState(
        data,
        NotificationDeliveryStatus.SUPPRESSED,
      );
      return;
    }
    if (
      !priority &&
      notificationType === NotificationType.NEW_MESSAGE &&
      !preference.emailNewMessage
    ) {
      this.logDiscarded(notificationType, 'event_disabled');
      await this.updateDeliveryState(
        data,
        NotificationDeliveryStatus.SUPPRESSED,
      );
      return;
    }
    if (
      !priority &&
      notificationType === NotificationType.MESSAGE_BATCH &&
      !preference.emailMessageBatch
    ) {
      this.logDiscarded(notificationType, 'event_disabled');
      await this.updateDeliveryState(
        data,
        NotificationDeliveryStatus.SUPPRESSED,
      );
      return;
    }
    const channelPreferences = getNotificationChannelPreferences(
      user?.notificationPreferences,
      notificationType,
    );
    if (!priority && channelPreferences && !channelPreferences.email) {
      this.logDiscarded(
        notificationType,
        'current_channel_preference_disabled',
      );
      await this.updateDeliveryState(
        data,
        NotificationDeliveryStatus.SUPPRESSED,
      );
      return;
    }
    if (!priority) {
      const current = new Date();
      const savedPreferences = user?.notificationPreferences || {};
      if (
        preference.enableQuietHours &&
        preference.quietHoursStart &&
        preference.quietHoursEnd &&
        isQuietHoursAt(
          current,
          preference.quietHoursStart,
          preference.quietHoursEnd,
          preference.timezone || savedPreferences.timezone || 'UTC',
        )
      ) {
        this.logDiscarded(notificationType, 'quiet_hours');
        await this.updateDeliveryState(
          data,
          NotificationDeliveryStatus.SUPPRESSED,
        );
        return;
      }
      if (
        savedPreferences.enableQuietHours &&
        savedPreferences.quietHoursStart &&
        savedPreferences.quietHoursEnd &&
        isQuietHoursAt(
          current,
          savedPreferences.quietHoursStart,
          savedPreferences.quietHoursEnd,
          savedPreferences.timezone || 'UTC',
        )
      ) {
        this.logDiscarded(notificationType, 'quiet_hours');
        await this.updateDeliveryState(
          data,
          NotificationDeliveryStatus.SUPPRESSED,
        );
        return;
      }
    }

    await this.sendNotificationEmail(notification, preference.emailAddress);
    if (data.notificationId && this.notificationRepository) {
      const deliveredAt = new Date();
      try {
        await this.notificationRepository.update(
          { id: data.notificationId, userId },
          {
            isEmailSent: true,
            emailSentAt: deliveredAt,
            emailDeliveryStatus: NotificationDeliveryStatus.DELIVERED,
            emailDeliveryUpdatedAt: deliveredAt,
          },
        );
      } catch (error) {
        this.logger.error(
          `Email delivered but receipt update failed for notification ${data.notificationId}`,
          error instanceof Error ? error.stack : String(error),
        );
      }
    }
  }

  private async updateDeliveryState(
    data: NotificationJobData,
    state: NotificationDeliveryStatus,
  ): Promise<void> {
    if (!data.notificationId || !this.notificationRepository) return;
    await this.notificationRepository.update(
      { id: data.notificationId, userId: data.userId },
      { emailDeliveryStatus: state, emailDeliveryUpdatedAt: new Date() },
    );
  }

  private logDiscarded(type: string, reason: string): void {
    this.logger.log(
      `Notification email discarded: type=${type}, reason=${reason}`,
    );
  }

  async sendNotificationEmail(
    notification: Notification,
    recipientEmail: string,
    locale = 'en',
  ): Promise<void> {
    try {
      const { subject, html, text } = this.buildEmailContent(
        notification,
        locale,
      );

      await this.transporter.sendMail({
        from: this.configService.get<string>('SMTP_FROM_EMAIL'),
        to: recipientEmail,
        subject,
        html,
        text,
      });

      this.logger.log(`Email sent for notification ${notification.id}`);
    } catch (error) {
      this.logger.error(
        `Failed to send email for notification ${notification.id}:`,
        error instanceof Error ? error.message : String(error),
      );
      throw error;
    }
  }

  private buildEmailContent(
    notification: Notification,
    locale: string,
  ): { subject: string; html: string; text: string } {
    const appUrl = this.configService.get<string>('APP_URL') || '';
    const templateKey = resolveNotificationTemplateKey(
      String(notification.type),
    );
    return renderNotificationCopy(
      templateKey,
      locale,
      appUrl,
      notification.metadata?.messageCount ?? 0,
    );
  }
}
