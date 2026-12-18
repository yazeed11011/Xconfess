// src/confession/topic-subscription.controller.ts
import {
  Controller,
  Post,
  Get,
  Patch,
  Delete,
  Body,
  Param,
  UseGuards,
  Req,
  HttpCode,
  HttpStatus,
  ValidationPipe,
} from '@nestjs/common';
import { Request } from 'express';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { TopicSubscriptionService } from './topic-subscription.service';
import {
  CreateTopicSubscriptionDto,
  UpdateTopicSubscriptionDto,
} from './dto/topic-subscription.dto';
import {
  ApiTags,
  ApiOperation,
  ApiBearerAuth,
} from '@nestjs/swagger';

@ApiTags('topic-subscriptions')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('topic-subscriptions')
export class TopicSubscriptionController {
  constructor(private readonly subscriptionService: TopicSubscriptionService) {}

  @Post()
  @ApiOperation({ summary: 'Subscribe to a topic' })
  async subscribe(
    @Req() req: Request & { user?: { id?: number } },
    @Body(new ValidationPipe({ whitelist: true })) dto: CreateTopicSubscriptionDto,
  ) {
    const userId = req.user?.id;
    if (!userId) throw new Error('Authenticated user id missing');
    return this.subscriptionService.subscribe(userId, dto);
  }

  @Get()
  @ApiOperation({ summary: 'List subscriptions for the authenticated user' })
  async list(@Req() req: Request & { user?: { id?: number } }) {
    const userId = req.user?.id;
    if (!userId) throw new Error('Authenticated user id missing');
    return this.subscriptionService.list(userId, userId);
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Update (pause or resume) a subscription' })
  async update(
    @Param('id') id: string,
    @Req() req: Request & { user?: { id?: number } },
    @Body(new ValidationPipe({ whitelist: true })) dto: UpdateTopicSubscriptionDto,
  ) {
    const userId = req.user?.id;
    if (!userId) throw new Error('Authenticated user id missing');
    return this.subscriptionService.update(id, userId, dto);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Remove a subscription' })
  async remove(
    @Param('id') id: string,
    @Req() req: Request & { user?: { id?: number } },
  ) {
    const userId = req.user?.id;
    if (!userId) throw new Error('Authenticated user id missing');
    await this.subscriptionService.remove(id, userId);
  }
}
