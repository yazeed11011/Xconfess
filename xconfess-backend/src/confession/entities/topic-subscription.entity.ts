// src/confession/entities/topic-subscription.entity.ts
import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
  Index,
  Unique,
} from 'typeorm';

/**
 * Persists a user's opt-in to receive updates for a specific topic.
 * The (userId, topic) pair is unique so subscribe operations are idempotent.
 */
@Entity('topic_subscriptions')
@Unique(['userId', 'topic'])
export class TopicSubscription {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  /** Registered user who owns this subscription. */
  @Index()
  @Column({ name: 'user_id', type: 'int' })
  userId: number;

  /** Canonical slug of the subscribed topic. */
  @Index()
  @Column({ type: 'varchar', length: 128 })
  topic: string;

  /**
   * When false the subscription exists but no delivery should be triggered.
   * This lets users pause without losing their list.
   */
  @Column({ name: 'is_active', default: true })
  isActive: boolean;

  @CreateDateColumn({ name: 'created_at' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at' })
  updatedAt: Date;
}
