import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, MoreThan, In, LessThan } from 'typeorm';
import {
  Notification,
  NotificationDeliveryStatus,
  NotificationType,
} from '../entities/notification.entity';
import { NotificationPreference } from '../entities/notification-preference.entity';
import { NOTIFICATION_QUEUE } from '../processors/notification.processor';
import {
  CreateNotificationDto,
  NotificationQueryDto,
} from '../dto/notification.dto';
import { Queue } from 'bullmq';
import { AppLogger } from '../../logger/logger.service';
import { ConfigService } from '@nestjs/config';
import { User } from '../../user/entities/user.entity';
import { CorrelationContext } from '../../common/correlation/correlation.context';
import {
  NotificationDeliveryOutcome,
  NotificationDeliveryState,
} from '../delivery-state';
import {
  getNotificationCategoryKey,
  getNotificationChannelPreferences,
} from '../notification-channel-preferences';
import {
  areQuietTimesEqual,
  isQuietHoursAt,
  isValidQuietTime,
  isValidTimezone,
} from '../quiet-hours';
import { NotificationPolicyPreviewDto } from '../dto/notification.dto';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

@Injectable()
export class NotificationService {
  constructor(
    @InjectRepository(Notification)
    private notificationRepository: Repository<Notification>,
    @InjectRepository(NotificationPreference)
    private preferenceRepository: Repository<NotificationPreference>,
    @InjectRepository(User)
    private userRepository: Repository<User>,
    @InjectRepository(ConversationNotificationPreference)
    private conversationPreferenceRepository: Repository<ConversationNotificationPreference>,
    private readonly deliveryMetrics: NotificationDeliveryMetricsService,
    @InjectQueue(NOTIFICATION_QUEUE)
    private notificationQueue: Queue,
    private readonly appLogger: AppLogger,
    private readonly configService: ConfigService,
  ) {}

  async enqueueNotification(
    type: string,
    payload: any,
    jobId?: string,
  ): Promise<NotificationDeliveryOutcome> {
    if (this.configService.get<string>('ENABLE_BACKGROUND_JOBS') !== 'true') {
      await this.recordDeliveryOutcome('skipped');
      const requestId =
        payload?.requestId || payload?.messageId || jobId || 'unknown';
      this.appLogger.warn(
        `[BackgroundJobDisabled] Enqueue skipped for queue "${NOTIFICATION_QUEUE}": type=${type} requestId=${requestId} jobId=${jobId || 'none'}`,
        'NotificationService',
      );
      this.appLogger.incrementCounter(
        'notification_delivery_skipped_total',
        1,
        {
          queue: NOTIFICATION_QUEUE,
          notificationType: type,
          reason: 'background_jobs_disabled',
        },
      );
      return {
        state: NotificationDeliveryState.SKIPPED,
        reason: 'background_jobs_disabled',
        queue: NOTIFICATION_QUEUE,
        jobId,
      };
    }

    const userId = payload?.userId || payload?.recipientId;
    const actorId =
      payload?.actorId ||
      payload?.actorUserId ||
      payload?.initiatorId ||
      payload?.metadata?.actorId ||
      payload?.metadata?.senderId ||
      (payload?.conversation ? undefined : payload?.senderId);

    if (userId && actorId) {
      const recipientNum = parseInt(String(userId), 10);
      const actorNum = parseInt(String(actorId), 10);

      if (
        !isNaN(recipientNum) &&
        !isNaN(actorNum) &&
        recipientNum !== actorNum
      ) {
        try {
          const recipient = await this.userRepository.findOne({
            where: { id: recipientNum },
          });
          const actor = await this.userRepository.findOne({
            where: { id: actorNum },
          });

          // Precedence: Block > Mute > Allow
          const isBlocked =
            Boolean(recipient?.isUserBlocked(actorNum)) ||
            Boolean(actor?.isUserBlocked(recipientNum));

          if (isBlocked) {
            await this.recordDeliveryOutcome('skipped');
            this.appLogger.warn(
              `enqueueNotification skipped (actor blocked): type=${type} recipient=${recipientNum} actor=${actorNum}`,
              'NotificationService',
            );
            this.appLogger.incrementCounter(
              'notification_delivery_skipped_total',
              1,
              {
                queue: NOTIFICATION_QUEUE,
                notificationType: type,
                reason: 'actor_blocked',
              },
            );
            return {
              state: NotificationDeliveryState.SKIPPED,
              reason: 'actor_blocked',
              queue: NOTIFICATION_QUEUE,
              jobId,
            };
          }

          const isMuted = Boolean(recipient?.isUserMuted(actorNum));
          if (isMuted) {
            await this.recordDeliveryOutcome('skipped');
            this.appLogger.warn(
              `enqueueNotification skipped (actor muted): type=${type} recipient=${recipientNum} actor=${actorNum}`,
              'NotificationService',
            );
            this.appLogger.incrementCounter(
              'notification_delivery_skipped_total',
              1,
              {
                queue: NOTIFICATION_QUEUE,
                notificationType: type,
                reason: 'actor_muted',
              },
            );
            return {
              state: NotificationDeliveryState.SKIPPED,
              reason: 'actor_muted',
              queue: NOTIFICATION_QUEUE,
              jobId,
            };
          }
        } catch (err) {
          this.appLogger.warn(
            `Failed to evaluate block/mute precedence in enqueueNotification: ${err}`,
            'NotificationService',
          );
        }
      }
    }

    const conversationPreference = await this.getConversationPreference(
      type,
      userId,
      payload?.conversation,
    );
    if (conversationPreference?.muted) {
      await this.recordDeliveryOutcome('skipped');
      this.appLogger.warn(
        `enqueueNotification skipped (conversation muted): type=${type} userId=${userId}`,
        'NotificationService',
      );
      this.appLogger.incrementCounter('notification_delivery_skipped_total', 1, {
        queue: NOTIFICATION_QUEUE,
        notificationType: type,
        reason: 'conversation_muted',
      });
      return {
        state: NotificationDeliveryState.SKIPPED,
        reason: 'conversation_muted',
        queue: NOTIFICATION_QUEUE,
        jobId,
      };
    }

    const conversationPriority = conversationPreference?.priority === true;
    if (userId && !conversationPriority) {
      const canDeliver = await this.shouldDeliverEmail(
        userId,
        type,
        payload?.metadata?.topic,
      );
      if (!canDeliver) {
        await this.recordDeliveryOutcome('skipped');
        this.appLogger.warn(
          `enqueueNotification skipped (email preference disabled): type=${type} userId=${userId}`,
          'NotificationService',
        );
        this.appLogger.incrementCounter(
          'notification_delivery_skipped_total',
          1,
          {
            queue: NOTIFICATION_QUEUE,
            notificationType: type,
            reason: 'email_preference_disabled',
          },
        );
        return {
          state: NotificationDeliveryState.SKIPPED,
          reason: 'email_preference_disabled',
          queue: NOTIFICATION_QUEUE,
          jobId,
        };
      }
    }

    try {
      await this.notificationQueue.add(
        'send-notification',
        {
          ...payload,
          type,
          ...(type === 'message_notification' || type === 'reply_notification'
            ? { conversationPriority }
            : {}),
          correlationId: CorrelationContext.getOrGenerateRequestId(),
        },
        { jobId },
      );
    } catch (error) {
      await this.recordDeliveryOutcome('failed');
      throw error;
    }
    await this.recordDeliveryOutcome('queued');

    this.appLogger.incrementCounter('notification_queue_enqueued_total', 1, {
      queue: NOTIFICATION_QUEUE,
      jobName: 'send-notification',
      notificationType: type,
    });

    return {
      state: NotificationDeliveryState.QUEUED,
      queue: NOTIFICATION_QUEUE,
      jobName: 'send-notification',
      jobId,
    };
  }

  private async recordDeliveryOutcome(
    outcome: 'queued' | 'sent' | 'skipped' | 'retried' | 'failed',
  ): Promise<void> {
    try {
      await this.deliveryMetrics.recordOutcome(outcome);
    } catch (error) {
      this.appLogger.error(
        `Failed to persist notification delivery aggregate (${outcome})`,
        error instanceof Error ? error.stack : undefined,
        'NotificationService',
      );
    }
  }

  private async getConversationPreference(
    type: string,
    userId: string | undefined,
    conversation: { confessionId?: string; senderId?: string } | undefined,
  ): Promise<Pick<ConversationNotificationPreference, 'muted' | 'priority'> | null> {
    if (
      (type !== 'message_notification' && type !== 'reply_notification') ||
      !userId ||
      !conversation?.confessionId ||
      !conversation.senderId
    ) {
      return null;
    }

    const ownerUserId = Number(userId);
    if (!Number.isSafeInteger(ownerUserId) || ownerUserId <= 0) {
      return null;
    }

    return this.conversationPreferenceRepository.findOne({
      where: {
        ownerUserId,
        confessionId: conversation.confessionId,
        senderId: conversation.senderId,
      },
      select: { muted: true, priority: true },
    });
  }

  /**
   * Check whether a user should receive a realtime (in-app/WebSocket) notification.
   * Pulls fresh preferences from DB to avoid stale cached decisions.
   */
  async shouldDeliverRealtime(
    userId: string,
    type: string,
    topic?: string,
  ): Promise<boolean> {
    try {
      const preference = await this.getUserPreference(userId);
      const topicPreference = await this.getTopicPreferenceForUser(
        userId,
        topic,
        preference,
      );
      if (topicPreference?.muted) return false;
      if (topicPreference?.priority) return true;

      if (!preference.enableInAppNotifications) return false;

      const channelPrefs = await this.getUserChannelPreferences(
        userId,
        type as NotificationType,
      );
      if (channelPrefs && !channelPrefs.inApp) return false;

      if (await this.isQuietHoursForUser(userId, preference)) return false;

      return true;
    } catch {
      return false;
    }
  }

  /**
   * Check whether a user should receive an email notification.
   * Pulls fresh preferences from DB to avoid stale cached decisions.
   */
  async shouldDeliverEmail(
    userId: string,
    type: string,
    topic?: string,
  ): Promise<boolean> {
    const preference = await this.getUserPreference(userId);
    const topicPreference = await this.getTopicPreferenceForUser(
      userId,
      topic,
      preference,
    );
    if (topicPreference?.muted) return false;

    if (!preference.emailAddress || !preference.emailAddressVerified) {
      return false;
    }
    if (topicPreference?.priority) return true;
    if (!preference.enableEmailNotifications) return false;

    if (type === NotificationType.NEW_MESSAGE && !preference.emailNewMessage) {
      return false;
    }
    if (
      type === NotificationType.MESSAGE_BATCH &&
      !preference.emailMessageBatch
    ) {
      return false;
    }

    const channelPrefs = await this.getUserChannelPreferences(
      userId,
      type as NotificationType,
    );
    if (channelPrefs && !channelPrefs.email) return false;

    if (this.isQuietHours(preference)) return false;
    if (await this.isQuietHoursForUser(userId)) return false;

    return true;
  }

  async createNotification(
    dto: CreateNotificationDto,
  ): Promise<Notification | null> {
    const actorId = dto.metadata?.actorId || dto.metadata?.senderId;
    if (dto.userId && actorId) {
      const recipientNum = parseInt(String(dto.userId), 10);
      const actorNum = parseInt(String(actorId), 10);
      if (
        !isNaN(recipientNum) &&
        !isNaN(actorNum) &&
        recipientNum !== actorNum
      ) {
        try {
          const recipient = await this.userRepository.findOne({
            where: { id: recipientNum },
          });
          const actor = await this.userRepository.findOne({
            where: { id: actorNum },
          });
          if (
            recipient?.isUserBlocked(actorNum) ||
            actor?.isUserBlocked(recipientNum) ||
            recipient?.isUserMuted(actorNum)
          ) {
            return null;
          }
        } catch {
          // Gracefully continue
        }
      }
    }

    const preference = await this.getUserPreference(dto.userId);
    const topicPreference = await this.getTopicPreferenceForUser(
      dto.userId,
      dto.metadata?.topic,
      preference,
    );
    if (topicPreference?.muted) return null;

    // Check if user wants this type of notification (NotificationPreference table)
    if (
      !topicPreference?.priority &&
      !this.shouldSendNotification(preference, dto.type)
    ) {
      return null;
    }

    // Check user-level notification preferences (category × channel matrix)
    const channelPrefs = await this.getUserChannelPreferences(
      dto.userId,
      dto.type,
    );
    if (!topicPreference?.priority && channelPrefs && !channelPrefs.inApp) {
      return null;
    }

    // Check if we're in quiet hours (check both preference systems)
    if (
      !topicPreference?.priority &&
      (await this.isQuietHoursForUser(dto.userId, preference))
    ) {
      return null;
    }

    const sourceKey = dto.sourceKey ?? this.buildSourceKey(dto);
    if (sourceKey) {
      const existing = await this.notificationRepository.findOne({
        where: { sourceKey },
      });
      if (existing) {
        this.appLogger.incrementCounter(
          'notification_duplicate_suppressed_total',
          1,
          {
            notificationType: dto.type,
          },
        );
        return existing;
      }
    }

    const shouldQueueEmail =
      this.configService.get<string>('ENABLE_BACKGROUND_JOBS') === 'true' &&
      (await this.shouldDeliverEmail(
        dto.userId,
        dto.type,
        dto.metadata?.topic,
      ));
    const notification = this.notificationRepository.create({
      ...dto,
      sourceKey: sourceKey ?? undefined,
      ...(shouldQueueEmail
        ? {
            emailDeliveryStatus: NotificationDeliveryStatus.QUEUED,
            emailDeliveryUpdatedAt: new Date(),
          }
        : {}),
    });
    try {
      await this.notificationRepository.save(notification);
    } catch (error) {
      if (sourceKey && this.isUniqueViolation(error)) {
        const existing = await this.notificationRepository.findOne({
          where: { sourceKey },
        });
        if (existing) {
          this.appLogger.incrementCounter(
            'notification_duplicate_suppressed_total',
            1,
            { notificationType: dto.type },
          );
          return existing;
        }
      }
      throw error;
    }

    // Queue for email notification if enabled and background jobs are active
    if (shouldQueueEmail) {
      try {
        await this.notificationQueue.add(
          'send-notification',
          {
            notificationId: notification.id,
            userId: dto.userId,
            correlationId: CorrelationContext.getOrGenerateRequestId(),
          },
          { jobId: `email-${notification.id}` },
        );
      } catch (error) {
        try {
          await this.notificationRepository.update(notification.id, {
            emailDeliveryStatus: NotificationDeliveryStatus.FAILED,
            emailDeliveryUpdatedAt: new Date(),
          });
        } catch (statusError) {
          this.appLogger.error(
            `Failed to persist notification enqueue failure for ${notification.id}`,
            statusError instanceof Error
              ? statusError.stack
              : String(statusError),
            'NotificationService',
          );
        }
        throw error;
      }

      this.appLogger.incrementCounter('notification_queue_enqueued_total', 1, {
        queue: NOTIFICATION_QUEUE,
        jobName: 'send-notification',
        notificationType: dto.type,
      });
    } else if (
      this.configService.get<string>('ENABLE_BACKGROUND_JOBS') !== 'true'
    ) {
      this.appLogger.warn(
        `[BackgroundJobDisabled] Email enqueue skipped for notification ${notification.id}: type=${dto.type} userId=${dto.userId}`,
        'NotificationService',
      );
      this.appLogger.incrementCounter(
        'notification_delivery_skipped_total',
        1,
        {
          queue: NOTIFICATION_QUEUE,
          notificationType: dto.type,
          reason: 'background_jobs_disabled',
        },
      );
    }

    return notification;
  }

  private buildSourceKey(dto: CreateNotificationDto): string | null {
    const metadata = dto.metadata || {};
    const sourceId =
      metadata.sourceEventId ||
      metadata.messageId ||
      metadata.commentId ||
      metadata.reactionId;

    if (!sourceId) {
      return null;
    }

    return `${dto.userId}:${dto.type}:${String(sourceId)}`;
  }

  private isUniqueViolation(error: unknown): boolean {
    if (!error || typeof error !== 'object') {
      return false;
    }

    const driverError = (error as { driverError?: { code?: string } })
      .driverError;
    const code = (error as { code?: string }).code || driverError?.code;
    return code === '23505';
  }

  async createMessageNotification(
    userId: string,
    senderId: string,
    messageId: string,
    messagePreview: string,
  ): Promise<void> {
    const preference = await this.getUserPreference(userId);

    // Check for recent notifications to determine if we should batch
    const recentNotifications = await this.getRecentMessageNotifications(
      userId,
      preference.batchWindowMinutes,
    );

    if (recentNotifications.length >= preference.batchThreshold - 1) {
      // Create batch notification
      await this.createBatchNotification(
        userId,
        recentNotifications,
        messageId,
      );
    } else {
      // Create individual notification
      await this.createNotification({
        type: NotificationType.NEW_MESSAGE,
        userId,
        title: 'New Message',
        message: messagePreview,
        metadata: {
          messageId,
          senderId,
        },
      });
    }
  }

  private async createBatchNotification(
    userId: string,
    recentNotifications: Notification[],
    newMessageId: string,
  ): Promise<void> {
    const messageIds = [
      ...recentNotifications.map((n) => n.metadata?.messageId).filter(Boolean),
      newMessageId,
    ];

    const count = messageIds.length;

    // Create batch notification
    await this.createNotification({
      type: NotificationType.MESSAGE_BATCH,
      userId,
      title: `${count} New Messages`,
      message: `You have ${count} unread messages`,
      metadata: {
        messageCount: count,
        messageIds,
      },
    });

    // Mark individual notifications as read to avoid duplicates
    await this.notificationRepository.update(
      recentNotifications.map((n) => n.id),
      { isRead: true, readAt: new Date() },
    );
  }

  async getUserNotifications(
    userId: string,
    query: NotificationQueryDto,
  ): Promise<{
    notifications: Notification[];
    total: number;
    unreadCount: number;
  }> {
    const { page, limit, unreadOnly } = query;
    const pageNum = page && page > 0 ? page : 1;
    const limitNum = limit && limit > 0 ? limit : 20;
    const skip = (pageNum - 1) * limitNum;

    const whereClause: any = { userId };
    if (unreadOnly) {
      whereClause.isRead = false;
    }

    const [notifications, total] =
      await this.notificationRepository.findAndCount({
        where: whereClause,
        order: { createdAt: 'DESC' },
        skip,
        take: limitNum,
      });
    const unreadCount = await this.notificationRepository.count({
      where: { userId, isRead: false },
    });
    return { notifications, total, unreadCount };
  }

  async getNotificationDeliveryStatus(
    notificationId: string,
    userId: string,
  ): Promise<{
    state: NotificationDeliveryStatus | 'not_requested';
    updatedAt: Date | null;
  }> {
    const notification = await this.notificationRepository.findOne({
      where: { id: notificationId, userId },
      select: ['id', 'emailDeliveryStatus', 'emailDeliveryUpdatedAt'],
    });
    if (!notification) {
      throw new NotFoundException('Notification not found');
    }
    return {
      state: notification.emailDeliveryStatus ?? 'not_requested',
      updatedAt: notification.emailDeliveryUpdatedAt ?? null,
    };
  }

  async previewPolicy(
    userId: string,
    request: NotificationPolicyPreviewDto,
  ): Promise<{
    valid: boolean;
    issues: Array<{ code: string; message: string }>;
    previewAt: string;
    events: Array<{
      type: NotificationType;
      topic?: string;
      channels: Record<
        'inApp' | 'email' | 'push',
        { enabled: boolean; reason: string }
      >;
    }>;
  }> {
    const instant = new Date(request.previewAt);
    const issues: Array<{ code: string; message: string }> = [];
    if (!Number.isFinite(instant.getTime())) {
      return {
        valid: false,
        issues: [
          {
            code: 'invalid_preview_at',
            message: 'previewAt must be a valid ISO timestamp',
          },
        ],
        previewAt: request.previewAt,
        events: [],
      };
    }

    const [user, preference] = await Promise.all([
      this.userRepository.findOne({ where: { id: Number(userId) } }),
      this.preferenceRepository.findOne({ where: { userId } }),
    ]);
    if (!user) {
      throw new NotFoundException('User not found');
    }

    const saved = user.notificationPreferences || {};
    const draft = request.preferences || {};
    const policy: Record<string, any> = { ...saved, ...draft };
    for (const category of [
      'messages',
      'reactions',
      'comments',
      'mentions',
      'tips',
      'reports',
      'system',
    ]) {
      const savedCategory = saved[category];
      const draftCategory = draft[category];
      if (savedCategory !== undefined || draftCategory !== undefined) {
        const normalizeSaved = (value: unknown): Record<string, unknown> => {
          if (typeof value === 'boolean') {
            return { inApp: value, email: value, push: value };
          }
          if (isRecord(value)) return value;
          issues.push({
            code: 'invalid_channel_preference',
            message: `Invalid channel settings for ${category}`,
          });
          return {};
        };
        const normalizeDraft = (value: unknown): Record<string, unknown> => {
          if (value === undefined) return {};
          if (isRecord(value)) return value;
          issues.push({
            code: 'invalid_channel_preference',
            message: `Invalid channel settings for ${category}`,
          });
          return {};
        };
        policy[category] = {
          ...normalizeSaved(savedCategory),
          ...normalizeDraft(draftCategory),
        };
      }
    }
    const topicSources = [
      preference?.topicPreferences,
      saved.topicPreferences,
      draft.topicPreferences,
    ];
    const topicNames = new Set<string>();
    for (const source of topicSources) {
      if (source === undefined) continue;
      if (!isRecord(source)) {
        issues.push({
          code: 'invalid_topic_preferences',
          message: 'Topic preferences must be an object',
        });
        continue;
      }
      Object.keys(source).forEach((topic) => topicNames.add(topic));
    }
    const topicPreferences = Object.create(null) as Record<
      string,
      Record<string, boolean>
    >;
    for (const topic of [...topicNames].sort()) {
      const mergedTopic: Record<string, boolean> = {};
      for (const key of ['muted', 'priority']) {
        let savedValue = false;
        for (const source of topicSources.slice(0, 2)) {
          if (!isRecord(source) || source[topic] === undefined) continue;
          if (!isRecord(source[topic])) {
            issues.push({
              code: 'invalid_topic_preference',
              message: `Invalid topic preferences for ${topic}`,
            });
            continue;
          }
          const value = source[topic][key];
          if (value !== undefined && typeof value !== 'boolean') {
            issues.push({
              code: 'invalid_topic_preference',
              message: `Invalid ${key} setting for topic ${topic}`,
            });
          } else if (typeof value === 'boolean') {
            savedValue ||= value;
          }
        }
        const draftSource = topicSources[2];
        const draftTopic = isRecord(draftSource)
          ? draftSource[topic]
          : undefined;
        if (
          isRecord(draftSource) &&
          draftTopic !== undefined &&
          !isRecord(draftTopic)
        ) {
          issues.push({
            code: 'invalid_topic_preference',
            message: `Invalid topic preferences for ${topic}`,
          });
        }
        const draftValue = isRecord(draftTopic)
          ? draftTopic[key]
          : undefined;
        if (draftValue !== undefined && typeof draftValue !== 'boolean') {
          issues.push({
            code: 'invalid_topic_preference',
            message: `Invalid ${key} setting for topic ${topic}`,
          });
        }
        mergedTopic[key] =
          typeof draftValue === 'boolean' ? draftValue : savedValue;
      }
      topicPreferences[topic] = mergedTopic;
    }
    policy.topicPreferences = topicPreferences;

    const categoryKeys = [
      'messages',
      'reactions',
      'comments',
      'mentions',
      'tips',
      'reports',
      'system',
    ];
    if (
      !preference?.emailAddressVerified &&
      categoryKeys.some((key) => policy[key]?.email === true)
    ) {
      issues.push({
        code: 'email_not_verified',
        message: 'Email delivery is enabled without a verified email address',
      });
    }
    if (categoryKeys.some((key) => policy[key]?.push === true)) {
      issues.push({
        code: 'push_endpoint_unverified',
        message: 'Push delivery is enabled without a verified device endpoint',
      });
    }

    const timezone = policy.timezone || preference?.timezone || 'UTC';
    if (
      draft.enableQuietHours !== undefined &&
      typeof draft.enableQuietHours !== 'boolean'
    ) {
      issues.push({
        code: 'invalid_quiet_hours',
        message: 'enableQuietHours must be a boolean',
      });
    }
    const quietEnabled =
      draft.enableQuietHours !== undefined
        ? draft.enableQuietHours === true
        : Boolean(saved.enableQuietHours || preference?.enableQuietHours);
    const quietStart = policy.quietHoursStart || preference?.quietHoursStart;
    const quietEnd = policy.quietHoursEnd || preference?.quietHoursEnd;
    let quietHours = false;

    if (quietEnabled) {
      if (!isValidTimezone(timezone)) {
        issues.push({
          code: 'invalid_timezone',
          message: 'timezone must be a valid IANA timezone',
        });
      } else if (
        !quietStart ||
        !quietEnd ||
        !isValidQuietTime(quietStart) ||
        !isValidQuietTime(quietEnd) ||
        areQuietTimesEqual(quietStart, quietEnd)
      ) {
        issues.push({
          code: 'invalid_quiet_hours',
          message:
            'Enabled quiet hours require different valid start and end times',
        });
      } else {
        quietHours = isQuietHoursAt(instant, quietStart, quietEnd, timezone);
      }
    }

    const eventInputs: Array<{ type: NotificationType; topic?: string }> = [
      ...Object.values(NotificationType).map((type) => ({ type })),
      ...Object.keys(policy.topicPreferences || {})
        .sort()
        .map((topic) => ({ type: NotificationType.SYSTEM, topic })),
    ];

    const events = eventInputs.map(({ type, topic }) => {
      const topicPreference = topic ? policy.topicPreferences[topic] || {} : {};
      const topicMuted = Boolean(topicPreference?.muted);
      const priority = Boolean(topicPreference?.priority);
      const category = getNotificationCategoryKey(type);
      let categoryChannels = null;
      try {
        categoryChannels = getNotificationChannelPreferences(policy, type);
      } catch {
        issues.push({
          code: 'invalid_channel_preference',
          message: `Invalid channel settings for ${category || type}`,
        });
      }

      const inAppGlobal =
        preference?.enableInAppNotifications !== false &&
        (type === NotificationType.NEW_MESSAGE
          ? preference?.inAppNewMessage !== false
          : type === NotificationType.MESSAGE_BATCH
            ? preference?.inAppMessageBatch !== false
            : true);
      const emailGlobal =
        preference?.enableEmailNotifications === true &&
        preference?.emailAddressVerified === true &&
        Boolean(preference?.emailAddress) &&
        (type !== NotificationType.NEW_MESSAGE ||
          preference.emailNewMessage !== false) &&
        (type !== NotificationType.MESSAGE_BATCH ||
          preference.emailMessageBatch !== false);
      const pushVerified = false;
      const enabled = {
        inApp:
          !topicMuted &&
          (priority || (inAppGlobal && (categoryChannels?.inApp ?? true))) &&
          (priority || !quietHours),
        email:
          !topicMuted &&
          preference?.emailAddressVerified === true &&
          Boolean(preference?.emailAddress) &&
          (priority || (emailGlobal && (categoryChannels?.email ?? true))) &&
          (priority || !quietHours),
        push:
          !topicMuted &&
          pushVerified &&
          (priority || (categoryChannels?.push ?? false)) &&
          (priority || !quietHours),
      };
      const reason = (channel: 'inApp' | 'email' | 'push'): string => {
        if (topicMuted) return 'topic_muted';
        if (channel === 'push') return 'no_verified_device_endpoint';
        if (channel === 'email' && !preference?.emailAddressVerified) {
          return 'email_not_verified';
        }
        if (!enabled[channel] && quietHours && !priority) return 'quiet_hours';
        if (!enabled[channel]) return 'preference_disabled';
        return 'enabled';
      };
      return {
        type,
        ...(topic ? { topic } : {}),
        channels: {
          inApp: { enabled: enabled.inApp, reason: reason('inApp') },
          email: { enabled: enabled.email, reason: reason('email') },
          push: { enabled: enabled.push, reason: reason('push') },
        },
      };
    });

    return {
      valid: issues.length === 0,
      issues: issues.filter(
        (issue, index, all) =>
          all.findIndex(
            (candidate) =>
              candidate.code === issue.code &&
              candidate.message === issue.message,
          ) === index,
      ),
      previewAt: instant.toISOString(),
      events,
    };
  }

  async getDeliveryPreferences(
    userId: string,
  ): Promise<Record<string, unknown>> {
    const [user, preference] = await Promise.all([
      this.userRepository.findOne({ where: { id: Number(userId) } }),
      this.preferenceRepository.findOne({ where: { userId } }),
    ]);
    if (!user) {
      throw new NotFoundException('User not found');
    }
    return {
      ...(user.notificationPreferences || {}),
      emailAddressVerified: preference?.emailAddressVerified === true,
    };
  }

  async updateDeliveryPreferences(
    userId: string,
    updates: Record<string, unknown>,
  ): Promise<Record<string, unknown>> {
    await this.userRepository.manager.transaction(async (manager) => {
      const userRepository = manager.getRepository(User);
      const preferenceRepository = manager.getRepository(
        NotificationPreference,
      );
      const user = await userRepository.findOne({
        where: { id: Number(userId) },
      });
      if (!user) {
        throw new NotFoundException('User not found');
      }
      const current = user.notificationPreferences || {};
      const merged: Record<string, any> = { ...current };
      for (const [key, value] of Object.entries(updates)) {
        if (
          [
            'messages',
            'reactions',
            'comments',
            'mentions',
            'tips',
            'reports',
            'system',
          ].includes(key)
        ) {
          if (!value || typeof value !== 'object' || Array.isArray(value)) {
            throw new BadRequestException(
              `Invalid channel settings for ${key}`,
            );
          }
          const channels = value as Record<string, unknown>;
          for (const channel of ['inApp', 'email', 'push']) {
            if (
              channels[channel] !== undefined &&
              typeof channels[channel] !== 'boolean'
            ) {
              throw new BadRequestException(
                `Invalid ${channel} preference for ${key}`,
              );
            }
          }
          merged[key] = { ...current[key], ...channels };
        } else {
          merged[key] = value;
        }
      }
      if (updates.topicPreferences !== undefined) {
        if (!isRecord(updates.topicPreferences)) {
          throw new BadRequestException('Topic preferences must be an object');
        }
        const topicPreferences = Object.create(null) as Record<
          string,
          Record<string, boolean>
        >;
        if (isRecord(current.topicPreferences)) {
          for (const [topic, value] of Object.entries(
            current.topicPreferences,
          )) {
            if (!isRecord(value)) continue;
            const existingTopic: Record<string, boolean> = {};
            for (const key of ['muted', 'priority']) {
              if (typeof value[key] === 'boolean') {
                existingTopic[key] = value[key];
              }
            }
            topicPreferences[topic] = existingTopic;
          }
        }
        for (const [topic, value] of Object.entries(updates.topicPreferences)) {
          if (!isRecord(value)) {
            throw new BadRequestException(
              `Invalid topic preferences for ${topic}`,
            );
          }
          const topicPreference: Record<string, boolean> = {
            ...(isRecord(topicPreferences[topic])
              ? topicPreferences[topic]
              : {}),
          };
          for (const key of ['muted', 'priority']) {
            const setting = value[key];
            if (setting !== undefined && typeof setting !== 'boolean') {
              throw new BadRequestException(
                `Invalid ${key} setting for topic ${topic}`,
              );
            }
            if (typeof setting === 'boolean') {
              topicPreference[key] = setting;
            }
          }
          topicPreferences[topic] = topicPreference;
        }
        merged.topicPreferences = topicPreferences;
      }

      let preference = await preferenceRepository.findOne({
        where: { userId },
      });
      if (!preference) {
        preference = preferenceRepository.create({ userId });
      }

      const emailVerified = preference.emailAddressVerified === true;
      for (const category of [
        'messages',
        'reactions',
        'comments',
        'mentions',
        'tips',
        'reports',
        'system',
      ]) {
        const submitted = updates[category] as
          Record<string, unknown> | undefined;
        if (submitted?.email === true && !emailVerified) {
          throw new BadRequestException(
            'Verify an email address before enabling email notifications',
          );
        }
        if (submitted?.push === true) {
          throw new BadRequestException(
            'Push notifications require a verified device endpoint, which is not configured',
          );
        }
      }

      const quietEnabled =
        merged.enableQuietHours ?? preference.enableQuietHours ?? false;
      if (quietEnabled) {
        const timezone = merged.timezone || preference.timezone || 'UTC';
        const start = merged.quietHoursStart || preference.quietHoursStart;
        const end = merged.quietHoursEnd || preference.quietHoursEnd;
        if (!isValidTimezone(timezone)) {
          throw new BadRequestException(
            'timezone must be a valid IANA timezone',
          );
        }
        if (
          !start ||
          !end ||
          !isValidQuietTime(start) ||
          !isValidQuietTime(end) ||
          areQuietTimesEqual(start, end)
        ) {
          throw new BadRequestException(
            'Enabled quiet hours require different valid start and end times',
          );
        }
      }

      user.notificationPreferences = merged;
      await userRepository.save(user);

      preference.enableQuietHours = Boolean(merged.enableQuietHours);
      preference.quietHoursStart = merged.quietHoursStart || null;
      preference.quietHoursEnd = merged.quietHoursEnd || null;
      preference.timezone = merged.timezone || null;
      preference.topicPreferences = merged.topicPreferences || {};
      await preferenceRepository.save(preference);
    });

    return this.getDeliveryPreferences(userId);
  }

  async markAsRead(
    notificationId: string,
    userId: string,
  ): Promise<Notification> {
    const notification = await this.notificationRepository.findOne({
      where: { id: notificationId, userId },
    });

    if (!notification) {
      throw new NotFoundException('Notification not found');
    }

    notification.isRead = true;
    notification.readAt = new Date();
    return this.notificationRepository.save(notification);
  }

  async markAllAsRead(userId: string): Promise<void> {
    await this.notificationRepository.update(
      { userId, isRead: false },
      { isRead: true, readAt: new Date() },
    );
  }

  async clearNotificationHistory(
    userId: string,
    retentionDays: number,
    batchSize: number,
  ): Promise<{
    removedCount: number;
    unreadCount: number;
    hasMore: boolean;
    retentionDays: number;
  }> {
    const activityTypes = Object.values(NotificationType).filter(
      (type) =>
        getNotificationRetentionClass(type) ===
        NotificationRetentionClass.ACTIVITY,
    );
    const cutoff = new Date(
      Date.now() - retentionDays * 24 * 60 * 60 * 1000,
    );
    const criteria = {
      userId,
      type: In(activityTypes),
      createdAt: LessThan(cutoff),
    };
    const candidates = await this.notificationRepository.find({
      where: criteria,
      select: ['id'],
      order: { createdAt: 'ASC' },
      take: batchSize,
    });

    let removedCount = 0;
    if (candidates.length > 0) {
      const result = await this.notificationRepository.delete({
        ...criteria,
        id: In(candidates.map(({ id }) => id)),
      });
      removedCount = result.affected ?? 0;
    }

    const [unreadCount, remainingCount] = await Promise.all([
      this.notificationRepository.count({
        where: { userId, isRead: false },
      }),
      this.notificationRepository.count({ where: criteria }),
    ]);

    return {
      removedCount,
      unreadCount,
      hasMore: remainingCount > 0,
      retentionDays,
    };
  }

  async getUserPreference(userId: string): Promise<NotificationPreference> {
    let preference = await this.preferenceRepository.findOne({
      where: { userId },
    });

    if (!preference) {
      preference = this.preferenceRepository.create({ userId });
      await this.preferenceRepository.save(preference);
    }

    return preference;
  }

  async updateUserPreference(
    userId: string,
    updates: Partial<NotificationPreference>,
  ): Promise<NotificationPreference> {
    const preference = await this.getUserPreference(userId);
    if (updates.emailAddress !== undefined) {
      if (updates.emailAddress !== preference.emailAddress) {
        preference.emailAddressVerified = false;
        preference.enableEmailNotifications = false;
      }
    }
    if (
      updates.enableEmailNotifications === true &&
      !preference.emailAddressVerified
    ) {
      throw new BadRequestException(
        'Verify an email address before enabling email notifications',
      );
    }
    const allowedFields = [
      'enableInAppNotifications',
      'inAppNewMessage',
      'inAppMessageBatch',
      'enableEmailNotifications',
      'emailNewMessage',
      'emailMessageBatch',
      'emailAddress',
      'batchWindowMinutes',
      'batchThreshold',
      'enableQuietHours',
      'quietHoursStart',
      'quietHoursEnd',
      'timezone',
      'topicPreferences',
    ] as const;
    for (const field of allowedFields) {
      if (updates[field] !== undefined) {
        Object.assign(preference, { [field]: updates[field] });
      }
    }
    return this.preferenceRepository.save(preference);
  }

  async getEffectiveNotificationPolicy(userId: string) {
    const [preference, user] = await Promise.all([
      this.getUserPreference(userId),
      this.userRepository.findOne({ where: { id: Number(userId) } }),
    ]);
    const stored = user?.notificationPreferences || {};
    const preferences = {
      reactions: this.readCategoryPreferences(
        stored.reactions ?? stored.reaction,
      ),
      comments: this.readCategoryPreferences(
        stored.comments ?? stored.comment,
      ),
      mentions: this.readCategoryPreferences(
        stored.mentions ?? stored.mention,
      ),
      tips: this.readCategoryPreferences(stored.tips ?? stored.tip),
      reports: this.readCategoryPreferences(
        stored.reports ?? stored.moderation,
      ),
      system: this.readCategoryPreferences(stored.system),
      enableQuietHours:
        typeof stored.enableQuietHours === 'boolean'
          ? stored.enableQuietHours
          : preference.enableQuietHours,
      quietHoursStart:
        typeof stored.quietHoursStart === 'string'
          ? stored.quietHoursStart.slice(0, 5)
          : preference.quietHoursStart?.slice(0, 5) ?? '22:00',
      quietHoursEnd:
        typeof stored.quietHoursEnd === 'string'
          ? stored.quietHoursEnd.slice(0, 5)
          : preference.quietHoursEnd?.slice(0, 5) ?? '08:00',
      timezone:
        typeof stored.timezone === 'string'
          ? stored.timezone
          : preference.timezone ?? null,
    };

    const effectiveCategories = Object.fromEntries(
      POLICY_CATEGORIES.map((category) => {
        const categoryPreferences = preferences[category];
        const channels = Object.fromEntries(
          POLICY_CHANNELS.map((channel) => {
            const requested = categoryPreferences[channel];
            if (!requested) {
              return [channel, { enabled: false, status: 'disabled' }];
            }
            if (channel === 'inApp') {
              const enabled = preference.enableInAppNotifications;
              return [
                channel,
                {
                  enabled,
                  status: enabled ? 'enabled' : 'disabled',
                },
              ];
            }
            if (channel === 'email') {
              if (!preference.enableEmailNotifications) {
                return [channel, { enabled: false, status: 'disabled' }];
              }
              if (!preference.emailAddress) {
                return [channel, { enabled: false, status: 'disabled' }];
              }
              if (!user?.emailVerified) {
                return [
                  channel,
                  { enabled: false, status: 'unverified' },
                ];
              }
              return [channel, { enabled: true, status: 'enabled' }];
            }
            return [channel, { enabled: false, status: 'unverified' }];
          }),
        );
        return [category, channels];
      }),
    );

    return {
      preferences,
      effective: {
        categories: effectiveCategories,
        quietHours: {
          enabled: preferences.enableQuietHours,
          start: preferences.quietHoursStart,
          end: preferences.quietHoursEnd,
          timezone: preferences.timezone,
        },
      },
    };
  }

  async updateEffectiveNotificationPreferences(
    userId: string,
    updates: unknown,
  ): Promise<void> {
    if (!isRecord(updates)) {
      throw new BadRequestException('Notification preferences must be an object');
    }

    const user = await this.userRepository.findOne({
      where: { id: Number(userId) },
    });
    if (!user) throw new NotFoundException('User not found');

    const patch: Record<string, unknown> = {};
    for (const category of POLICY_CATEGORIES) {
      if (updates[category] === undefined) continue;
      if (!isRecord(updates[category])) {
        throw new BadRequestException(
          `Notification preference "${category}" must be an object`,
        );
      }
      const channels: Record<string, boolean> = {};
      for (const channel of POLICY_CHANNELS) {
        const value = updates[category][channel];
        if (value !== undefined) {
          if (typeof value !== 'boolean') {
            throw new BadRequestException(
              `Notification preference "${category}.${channel}" must be a boolean`,
            );
          }
          channels[channel] = value;
        }
      }
      patch[category] = {
        ...(isRecord(user.notificationPreferences?.[category])
          ? user.notificationPreferences[category]
          : {}),
        ...channels,
      };
    }

    for (const field of [
      'enableQuietHours',
      'quietHoursStart',
      'quietHoursEnd',
      'timezone',
    ] as const) {
      if (updates[field] === undefined) continue;
      const valid =
        field === 'enableQuietHours'
          ? typeof updates[field] === 'boolean'
          : updates[field] === null || typeof updates[field] === 'string';
      if (!valid) {
        throw new BadRequestException(
          `Notification preference "${field}" is invalid`,
        );
      }
      patch[field] = updates[field];
    }

    user.notificationPreferences = {
      ...(user.notificationPreferences || {}),
      ...patch,
    };
    await this.userRepository.save(user);

    const preferenceUpdates: Partial<NotificationPreference> = {};
    if (typeof patch.enableQuietHours === 'boolean') {
      preferenceUpdates.enableQuietHours = patch.enableQuietHours;
    }
    const quietHoursStart = patch.quietHoursStart;
    if (isNullableString(quietHoursStart)) {
      preferenceUpdates.quietHoursStart = quietHoursStart;
    }
    const quietHoursEnd = patch.quietHoursEnd;
    if (isNullableString(quietHoursEnd)) {
      preferenceUpdates.quietHoursEnd = quietHoursEnd;
    }
    const timezone = patch.timezone;
    if (isNullableString(timezone)) {
      preferenceUpdates.timezone = timezone;
    }
    if (Object.keys(preferenceUpdates).length > 0) {
      await this.updateUserPreference(userId, preferenceUpdates);
    }
  }

  private readCategoryPreferences(value: unknown): Record<PolicyChannel, boolean> {
    const saved = isRecord(value) ? value : {};
    return Object.fromEntries(
      POLICY_CHANNELS.map((channel) => [
        channel,
        typeof value === 'boolean'
          ? value
          : typeof saved[channel] === 'boolean'
            ? saved[channel]
            : true,
      ]),
    ) as Record<PolicyChannel, boolean>;
  }

  private async getRecentMessageNotifications(
    userId: string,
    windowMinutes: number,
  ): Promise<Notification[]> {
    const windowStart = new Date(Date.now() - windowMinutes * 60 * 1000);

    return this.notificationRepository.find({
      where: {
        userId,
        type: NotificationType.NEW_MESSAGE,
        createdAt: MoreThan(windowStart),
        isRead: false,
      },
      order: { createdAt: 'DESC' },
    });
  }

  private async getUserChannelPreferences(
    userId: string,
    type: NotificationType,
  ): Promise<{ inApp: boolean; email: boolean; push: boolean } | null> {
    const user = await this.userRepository.findOne({
      where: { id: Number(userId) },
    });
    if (!user) return null;

    return getNotificationChannelPreferences(
      user.notificationPreferences,
      type,
    );
  }

  private shouldSendNotification(
    preference: NotificationPreference,
    type: NotificationType,
  ): boolean {
    if (!preference.enableInAppNotifications) return false;

    switch (type) {
      case NotificationType.NEW_MESSAGE:
        return preference.inAppNewMessage;
      case NotificationType.MESSAGE_BATCH:
        return preference.inAppMessageBatch;
      default:
        return true;
    }
  }

  private async getTopicPreferenceForUser(
    userId: string,
    topic: string | undefined,
    preference: NotificationPreference,
  ): Promise<{ muted?: boolean; priority?: boolean } | undefined> {
    if (!topic) return undefined;

    const legacyPreference = preference.topicPreferences?.[topic];
    const user = await this.userRepository.findOne({
      where: { id: Number(userId) },
    });
    const userPreference =
      user?.notificationPreferences?.topicPreferences?.[topic];

    if (!legacyPreference && !userPreference) return undefined;
    return {
      muted: Boolean(legacyPreference?.muted || userPreference?.muted),
      priority: Boolean(legacyPreference?.priority || userPreference?.priority),
    };
  }

  private shouldSendEmail(
    preference: NotificationPreference,
    type: NotificationType,
  ): boolean {
    if (
      !preference.enableEmailNotifications ||
      !preference.emailAddress ||
      !preference.emailAddressVerified
    )
      return false;

    switch (type) {
      case NotificationType.NEW_MESSAGE:
        return preference.emailNewMessage;
      case NotificationType.MESSAGE_BATCH:
        return preference.emailMessageBatch;
      default:
        return false;
    }
  }

  private async isQuietHoursForUser(userId: string): Promise<boolean> {
    const user = await this.userRepository.findOne({
      where: { id: Number(userId) },
    });
    if (!user) return false;

    const prefs = user.notificationPreferences || {};
    if (!prefs.enableQuietHours) return false;

    const quietStart: string = prefs.quietHoursStart;
    const quietEnd: string = prefs.quietHoursEnd;
    if (!quietStart || !quietEnd) return false;

    return isQuietHoursAt(
      new Date(),
      quietStart,
      quietEnd,
      prefs.timezone || 'UTC',
    );
  }

  private isQuietHours(preference: NotificationPreference): boolean {
    if (
      !preference.enableQuietHours ||
      !preference.quietHoursStart ||
      !preference.quietHoursEnd
    ) {
      return false;
    }

    return isQuietHoursAt(
      new Date(),
      preference.quietHoursStart,
      preference.quietHoursEnd,
      preference.timezone || 'UTC',
    );
  }
}
