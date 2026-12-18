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

/** Maximum length for a label name, enforced at the DB and DTO level. */
export const LABEL_NAME_MAX_LENGTH = 64;

/**
 * A private, owner-scoped label that a user can create and assign to saved
 * confessions. Labels are never visible to other users or confession authors.
 */
@Entity('confession_labels')
@Index(['ownerId', 'name'], { unique: true })
export class ConfessionLabel {
  @PrimaryGeneratedColumn()
  id: number;

  @Column({ name: 'owner_id' })
  ownerId: number;

  @ManyToOne(() => User, { nullable: false, onDelete: 'CASCADE' })
  @JoinColumn({ name: 'owner_id' })
  owner: User;

  @Column({ type: 'varchar', length: LABEL_NAME_MAX_LENGTH })
  name: string;

  @CreateDateColumn({ name: 'created_at' })
  createdAt: Date;
}
