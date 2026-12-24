import {
  Controller,
  Get,
  Patch,
  Put,
  Body,
  Param,
  Query,
  UseGuards,
  Request,
  Post,
} from '@nestjs/common';
import { NotificationService } from './services/notification.service';
import {
  UpdateNotificationPreferenceDto,
  NotificationQueryDto,
  NotificationPolicyPreviewDto,
  RequestNotificationEmailVerificationDto,
  VerifyNotificationEmailDto,
} from './dto/notification.dto';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { NotificationChannelVerificationService } from './services/notification-channel-verification.service';

@Controller('notifications')
@UseGuards(JwtAuthGuard)
export class NotificationController {
  constructor(
    private readonly notificationService: NotificationService,
    private readonly channelVerificationService: NotificationChannelVerificationService,
  ) {}

  @Get()
  async getNotifications(@Request() req, @Query() query: NotificationQueryDto) {
    const userId = req.user.id;
    return this.notificationService.getUserNotifications(userId, query);
  }

  @Get('unread-count')
  async getUnreadCount(@Request() req) {
    const userId = req.user.id;
    const { unreadCount } = await this.notificationService.getUserNotifications(
      userId,
      { page: 1, limit: 1, unreadOnly: true },
    );
    return { unreadCount };
  }

  @Patch(':id/read')
  async markAsRead(@Request() req, @Param('id') id: string) {
    const userId = req.user.id;
    return this.notificationService.markAsRead(id, userId);
  }

  @Patch('read-all')
  async markAllAsRead(@Request() req) {
    const userId = req.user.id;
    await this.notificationService.markAllAsRead(userId);
    return { message: 'All notifications marked as read' };
  }

  @Get('preferences')
  async getPreferences(@Request() req) {
    const userId = req.user.id;
    return this.notificationService.getUserPreference(userId);
  }

  @Post('preferences/preview')
  async previewPreferences(
    @Request() req,
    @Body() dto: NotificationPolicyPreviewDto,
  ) {
    return this.notificationService.previewPolicy(String(req.user.id), dto);
  }

  @Post('preferences/email-verification')
  async requestEmailVerification(
    @Request() req,
    @Body() dto: RequestNotificationEmailVerificationDto,
  ) {
    return this.channelVerificationService.requestEmailVerification(
      Number(req.user.id),
      dto.email,
    );
  }

  @Post('preferences/email-verification/confirm')
  async verifyEmail(@Request() req, @Body() dto: VerifyNotificationEmailDto) {
    return this.channelVerificationService.verifyEmail(
      Number(req.user.id),
      dto.token,
    );
  }

  @Get(':id/delivery-status')
  async getDeliveryStatus(@Request() req, @Param('id') id: string) {
    return this.notificationService.getNotificationDeliveryStatus(
      id,
      String(req.user.id),
    );
  }

  @Put('preferences')
  async updatePreferences(
    @Request() req,
    @Body() dto: UpdateNotificationPreferenceDto,
  ) {
    const userId = req.user.id;
    return this.notificationService.updateUserPreference(userId, dto);
  }

  @Get('preferences/effective')
  async getEffectivePreferences(@Request() req) {
    return this.notificationService.getEffectiveNotificationPolicy(
      String(req.user.id),
    );
  }

  @Put('preferences/effective')
  async updateEffectivePreferences(
    @Request() req,
    @Body() dto: unknown,
  ) {
    const userId = String(req.user.id);
    await this.notificationService.updateEffectiveNotificationPreferences(
      userId,
      dto,
    );
    return this.notificationService.getEffectiveNotificationPolicy(userId);
  }

  @Delete('history')
  async clearNotificationHistory(
    @Request() req,
    @Query('retentionDays') retentionDays?: string,
    @Query('limit') limit?: string,
  ) {
    const days =
      retentionDays === undefined
        ? DEFAULT_NOTIFICATION_RETENTION_DAYS
        : Number(retentionDays);
    const batchSize = limit === undefined ? 50 : Number(limit);

    if (days !== 0 && !isNotificationRetentionDays(days)) {
      throw new BadRequestException(
        `retentionDays must be 0, ${[30, 90, 180, 365].join(', ')}`,
      );
    }
    if (
      !Number.isInteger(batchSize) ||
      batchSize < 1 ||
      batchSize > MAX_NOTIFICATION_CLEANUP_BATCH_SIZE
    ) {
      throw new BadRequestException(
        `limit must be an integer between 1 and ${MAX_NOTIFICATION_CLEANUP_BATCH_SIZE}`,
      );
    }

    const userId = String(req.user.id);
    const result = await this.notificationService.clearNotificationHistory(
      userId,
      days,
      batchSize,
    );
    await this.notificationGateway.syncUser(userId);
    return result;
  }
}
