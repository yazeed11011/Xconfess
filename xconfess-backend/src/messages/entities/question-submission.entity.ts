import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  ManyToOne,
  JoinColumn,
} from 'typeorm';
import { QuestionSession } from './question-session.entity';

/**
 * An anonymous question submitted to a session. The submitter's identity is
 * never stored — only the question text is persisted.
 */
@Entity('question_submissions')
export class QuestionSubmission {
  @PrimaryGeneratedColumn()
  id: number;

  @Column({ name: 'session_id', type: 'varchar' })
  sessionId: string;

  @ManyToOne(() => QuestionSession, { nullable: false, onDelete: 'CASCADE' })
  @JoinColumn({ name: 'session_id' })
  session: QuestionSession;

  /** Free-text question from an anonymous submitter. */
  @Column({ type: 'text' })
  question: string;

  @CreateDateColumn({ name: 'submitted_at' })
  submittedAt: Date;
}
