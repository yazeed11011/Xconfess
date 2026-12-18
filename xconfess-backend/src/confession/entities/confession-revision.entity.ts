// src/confession/entities/confession-revision.entity.ts
import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  ManyToOne,
  JoinColumn,
  Index,
} from 'typeorm';
import { AnonymousConfession } from './confession.entity';

/**
 * Stores a single version snapshot created atomically with each edit.
 * Content is stored encrypted (same envelope scheme as the parent).
 * Only the confession owner or an authorised moderator may access these rows.
 */
@Entity('confession_revisions')
export class ConfessionRevision {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Index()
  @Column({ name: 'confession_id', type: 'uuid' })
  confessionId: string;

  @ManyToOne(() => AnonymousConfession, { onDelete: 'CASCADE', nullable: false })
  @JoinColumn({ name: 'confession_id' })
  confession: AnonymousConfession;

  /** The encrypted message text at this version. */
  @Column({ name: 'encrypted_message', type: 'text' })
  encryptedMessage: string;

  /** Sequential version counter (1-based) for user-facing display. */
  @Column({ name: 'version', type: 'int' })
  version: number;

  /** anonymousUserId of whoever made this edit — owner or moderator. */
  @Column({ name: 'edited_by', type: 'varchar', nullable: true })
  editedBy: string | null;

  /**
   * Coarse edit reason label — never surfaces internal moderation signals.
   * Valid values: 'owner_edit' | 'moderator_edit'.
   */
  @Column({ name: 'edit_reason', type: 'varchar', length: 32, default: 'owner_edit' })
  editReason: string;

  /**
   * Soft-delete flag applied when the parent is deleted or when
   * the retention policy requires purging prior versions.
   */
  @Column({ name: 'is_redacted', default: false })
  isRedacted: boolean;

  @CreateDateColumn({ name: 'created_at' })
  createdAt: Date;
}
