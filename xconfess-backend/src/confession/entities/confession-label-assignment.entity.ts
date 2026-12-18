import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  ManyToOne,
  JoinColumn,
  Index,
  CreateDateColumn,
} from 'typeorm';
import { ConfessionLabel } from './confession-label.entity';
import { AnonymousConfession } from './confession.entity';

/**
 * Associates a private label with a saved confession for the label's owner.
 * Deleting the parent label cascades and removes all its assignments.
 */
@Entity('confession_label_assignments')
@Index(['labelId', 'confessionId'], { unique: true })
export class ConfessionLabelAssignment {
  @PrimaryGeneratedColumn()
  id: number;

  @Column({ name: 'label_id' })
  labelId: number;

  @ManyToOne(() => ConfessionLabel, { nullable: false, onDelete: 'CASCADE' })
  @JoinColumn({ name: 'label_id' })
  label: ConfessionLabel;

  @Column({ name: 'confession_id', type: 'varchar' })
  confessionId: string;

  @ManyToOne(() => AnonymousConfession, { nullable: false, onDelete: 'CASCADE' })
  @JoinColumn({ name: 'confession_id' })
  confession: AnonymousConfession;

  @CreateDateColumn({ name: 'assigned_at' })
  assignedAt: Date;
}
