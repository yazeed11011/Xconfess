// src/confession/topic-subscription.service.spec.ts
import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { TopicSubscriptionService } from './topic-subscription.service';
import { TopicSubscription } from './entities/topic-subscription.entity';

function makeSub(overrides: Partial<TopicSubscription> = {}): TopicSubscription {
  return {
    id: 'sub-1',
    userId: 42,
    topic: 'mental-health',
    isActive: true,
    createdAt: new Date('2024-01-01'),
    updatedAt: new Date('2024-01-01'),
    ...overrides,
  } as TopicSubscription;
}

describe('TopicSubscriptionService', () => {
  let service: TopicSubscriptionService;

  const mockRepo = {
    findOne: jest.fn(),
    find: jest.fn(),
    create: jest.fn(),
    save: jest.fn(),
    update: jest.fn(),
    delete: jest.fn(),
    count: jest.fn(),
  };

  beforeEach(async () => {
    jest.clearAllMocks();

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        TopicSubscriptionService,
        { provide: getRepositoryToken(TopicSubscription), useValue: mockRepo },
      ],
    }).compile();

    service = module.get<TopicSubscriptionService>(TopicSubscriptionService);
  });

  // ── subscribe ─────────────────────────────────────────────────────────────

  describe('subscribe', () => {
    it('creates a new subscription when none exists', async () => {
      mockRepo.findOne.mockResolvedValue(null);
      const saved = makeSub();
      mockRepo.create.mockReturnValue(saved);
      mockRepo.save.mockResolvedValue(saved);

      const result = await service.subscribe(42, { topic: 'Mental Health' });

      expect(mockRepo.create).toHaveBeenCalledWith(
        expect.objectContaining({ userId: 42, topic: 'mental-health', isActive: true }),
      );
      expect(result.topic).toBe('mental-health');
      expect(result.isActive).toBe(true);
    });

    it('returns the existing subscription when already subscribed (idempotent)', async () => {
      const existing = makeSub();
      mockRepo.findOne.mockResolvedValue(existing);

      const result = await service.subscribe(42, { topic: 'mental-health' });

      expect(mockRepo.create).not.toHaveBeenCalled();
      expect(result.id).toBe('sub-1');
    });

    it('re-activates a paused subscription instead of creating a duplicate', async () => {
      const paused = makeSub({ isActive: false });
      mockRepo.findOne.mockResolvedValue(paused);
      mockRepo.update.mockResolvedValue({ affected: 1 });

      const result = await service.subscribe(42, { topic: 'mental-health' });

      expect(mockRepo.update).toHaveBeenCalledWith(
        { id: 'sub-1' },
        { isActive: true },
      );
      expect(result.isActive).toBe(true);
    });

    it('normalises topic slugs before persisting', async () => {
      mockRepo.findOne.mockResolvedValue(null);
      const saved = makeSub({ topic: 'ai-tools' });
      mockRepo.create.mockReturnValue(saved);
      mockRepo.save.mockResolvedValue(saved);

      await service.subscribe(42, { topic: '  AI  Tools  ' });

      expect(mockRepo.create).toHaveBeenCalledWith(
        expect.objectContaining({ topic: 'ai-tools' }),
      );
    });
  });

  // ── list ──────────────────────────────────────────────────────────────────

  describe('list', () => {
    it('returns all subscriptions for the requesting user', async () => {
      const subs = [makeSub(), makeSub({ id: 'sub-2', topic: 'ai-tools' })];
      mockRepo.find.mockResolvedValue(subs);

      const result = await service.list(42, 42);

      expect(result).toHaveLength(2);
      expect(mockRepo.find).toHaveBeenCalledWith(
        expect.objectContaining({ where: { userId: 42 } }),
      );
    });

    it('throws ForbiddenException when requesting another user\'s subscriptions', async () => {
      await expect(service.list(42, 99)).rejects.toThrow(ForbiddenException);
      expect(mockRepo.find).not.toHaveBeenCalled();
    });
  });

  // ── update ────────────────────────────────────────────────────────────────

  describe('update', () => {
    it('updates isActive for the owner\'s subscription', async () => {
      mockRepo.findOne.mockResolvedValue(makeSub());
      mockRepo.update.mockResolvedValue({ affected: 1 });

      const result = await service.update('sub-1', 42, { isActive: false });

      expect(mockRepo.update).toHaveBeenCalledWith({ id: 'sub-1' }, { isActive: false });
      expect(result.isActive).toBe(false);
    });

    it('throws NotFoundException for a missing subscription', async () => {
      mockRepo.findOne.mockResolvedValue(null);
      await expect(service.update('nope', 42, { isActive: false })).rejects.toThrow(NotFoundException);
    });

    it('throws ForbiddenException when a different user tries to update', async () => {
      mockRepo.findOne.mockResolvedValue(makeSub({ userId: 99 }));
      await expect(service.update('sub-1', 42, { isActive: false })).rejects.toThrow(ForbiddenException);
    });
  });

  // ── remove ────────────────────────────────────────────────────────────────

  describe('remove', () => {
    it('deletes the subscription permanently', async () => {
      mockRepo.findOne.mockResolvedValue(makeSub());
      mockRepo.delete.mockResolvedValue({ affected: 1 });

      await service.remove('sub-1', 42);

      expect(mockRepo.delete).toHaveBeenCalledWith({ id: 'sub-1' });
    });

    it('throws ForbiddenException when a different user tries to remove', async () => {
      mockRepo.findOne.mockResolvedValue(makeSub({ userId: 99 }));
      await expect(service.remove('sub-1', 42)).rejects.toThrow(ForbiddenException);
    });

    it('throws NotFoundException for a non-existent subscription', async () => {
      mockRepo.findOne.mockResolvedValue(null);
      await expect(service.remove('nope', 42)).rejects.toThrow(NotFoundException);
    });
  });

  // ── hasActiveSubscription ─────────────────────────────────────────────────

  describe('hasActiveSubscription', () => {
    it('returns true when an active subscription exists', async () => {
      mockRepo.findOne.mockResolvedValue(makeSub());

      const result = await service.hasActiveSubscription(42, 'mental-health');

      expect(result).toBe(true);
      expect(mockRepo.findOne).toHaveBeenCalledWith({
        where: { userId: 42, topic: 'mental-health', isActive: true },
      });
    });

    it('returns false when no active subscription exists', async () => {
      mockRepo.findOne.mockResolvedValue(null);

      const result = await service.hasActiveSubscription(42, 'mental-health');

      expect(result).toBe(false);
    });

    it('returns false for unsubscribed topics (no delivery should trigger)', async () => {
      mockRepo.findOne.mockResolvedValue(null);

      const result = await service.hasActiveSubscription(42, 'some-other-topic');

      expect(result).toBe(false);
    });
  });
});
