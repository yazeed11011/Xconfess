import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  ManyToOne,
  JoinColumn,
  Index,
} from 'typeorm';
import { User } from '../../user/entities/user.entity';

export enum QuestionSessionStatus {
  OPEN = 'open',
  CLOSED = 'closed',
}

/**
 * A time-bounded session through which a defined audience can submit
 * anonymous questions to an author. Recipient identities are never stored
 * or returned to the author.
 */
@Entity('question_sessions')
export class QuestionSession {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  /** The user who owns and reviews the submitted questions. */
  @Column({ name: 'owner_id' })
  ownerId: number;

  @ManyToOne(() => User, { nullable: false, onDelete: 'CASCADE' })
  @JoinColumn({ name: 'owner_id' })
  owner: User;

  @Column({ type: 'varchar', length: 255 })
  title: string;

  @Column({ type: 'text', nullable: true })
  description: string | null;

  @Column({
    type: 'enum',
    enum: QuestionSessionStatus,
    default: QuestionSessionStatus.OPEN,
  })
  status: QuestionSessionStatus;

  @Column({ name: 'expires_at', type: 'timestamp' })
  expiresAt: Date;

  @CreateDateColumn({ name: 'created_at' })
  createdAt: Date;
}
