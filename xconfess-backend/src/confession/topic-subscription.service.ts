// src/confession/topic-subscription.service.ts
import {
  Injectable,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { TopicSubscription } from './entities/topic-subscription.entity';
import {
  CreateTopicSubscriptionDto,
  TopicSubscriptionResponseDto,
  UpdateTopicSubscriptionDto,
} from './dto/topic-subscription.dto';

@Injectable()
export class TopicSubscriptionService {
  constructor(
    @InjectRepository(TopicSubscription)
    private readonly subscriptionRepo: Repository<TopicSubscription>,
  ) {}

  private normalize(topic: string): string {
    return topic.toLowerCase().trim().replace(/[^a-z0-9]+/g, '-').slice(0, 128);
  }

  private toResponse(sub: TopicSubscription): TopicSubscriptionResponseDto {
    return {
      id: sub.id,
      topic: sub.topic,
      isActive: sub.isActive,
      createdAt: sub.createdAt,
      updatedAt: sub.updatedAt,
    };
  }

  /**
   * Subscribe to a topic. Idempotent — returns the existing subscription if
   * one already exists rather than throwing.
   */
  async subscribe(
    userId: number,
    dto: CreateTopicSubscriptionDto,
  ): Promise<TopicSubscriptionResponseDto> {
    const topic = this.normalize(dto.topic);

    const existing = await this.subscriptionRepo.findOne({
      where: { userId, topic },
    });

    if (existing) {
      // Re-activate if previously paused
      if (!existing.isActive) {
        await this.subscriptionRepo.update({ id: existing.id }, { isActive: true });
        return this.toResponse({ ...existing, isActive: true });
      }
      return this.toResponse(existing);
    }

    const created = this.subscriptionRepo.create({ userId, topic, isActive: true });
    const saved = await this.subscriptionRepo.save(created);
    return this.toResponse(saved);
  }

  /**
   * List all subscriptions for a user.
   * Cross-account access is rejected — callers must pass their own userId.
   */
  async list(userId: number, requestingUserId: number): Promise<TopicSubscriptionResponseDto[]> {
    if (userId !== requestingUserId) {
      throw new ForbiddenException('You may only list your own subscriptions');
    }
    const subs = await this.subscriptionRepo.find({
      where: { userId },
      order: { createdAt: 'ASC' },
    });
    return subs.map((s) => this.toResponse(s));
  }

  /**
   * Update isActive for a single subscription.
   * Rejects requests from users who do not own the subscription.
   */
  async update(
    id: string,
    userId: number,
    dto: UpdateTopicSubscriptionDto,
  ): Promise<TopicSubscriptionResponseDto> {
    const sub = await this.subscriptionRepo.findOne({ where: { id } });
    if (!sub) throw new NotFoundException(`Subscription ${id} not found`);
    if (sub.userId !== userId) {
      throw new ForbiddenException('You may only update your own subscriptions');
    }

    await this.subscriptionRepo.update({ id }, { isActive: dto.isActive });
    return this.toResponse({ ...sub, isActive: dto.isActive });
  }

  /**
   * Remove a subscription permanently.
   * An unsubscribed topic will produce no further subscription-driven delivery.
   * Rejects requests from users who do not own the subscription.
   */
  async remove(id: string, userId: number): Promise<void> {
    const sub = await this.subscriptionRepo.findOne({ where: { id } });
    if (!sub) throw new NotFoundException(`Subscription ${id} not found`);
    if (sub.userId !== userId) {
      throw new ForbiddenException('You may only remove your own subscriptions');
    }
    await this.subscriptionRepo.delete({ id });
  }

  /**
   * Check whether a user has an active subscription for a topic.
   * Used internally before triggering subscription-driven delivery.
   */
  async hasActiveSubscription(userId: number, topic: string): Promise<boolean> {
    const normalized = this.normalize(topic);
    const sub = await this.subscriptionRepo.findOne({
      where: { userId, topic: normalized, isActive: true },
    });
    return sub !== null;
  }
}
