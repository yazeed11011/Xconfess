import {
  Injectable,
  BadRequestException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, LessThan } from 'typeorm';
import { QuestionSession, QuestionSessionStatus } from './entities/question-session.entity';
import { QuestionSubmission } from './entities/question-submission.entity';
import {
  CreateQuestionSessionDto,
  SubmitQuestionDto,
} from './dto/question-session.dto';

@Injectable()
export class QuestionSessionService {
  constructor(
    @InjectRepository(QuestionSession)
    private readonly sessionRepo: Repository<QuestionSession>,
    @InjectRepository(QuestionSubmission)
    private readonly submissionRepo: Repository<QuestionSubmission>,
  ) {}

  // ── Owner operations ────────────────────────────────────────────────────

  async createSession(
    ownerId: number,
    dto: CreateQuestionSessionDto,
  ): Promise<QuestionSession> {
    const expiresAt = new Date(dto.expiresAt);
    if (isNaN(expiresAt.getTime()) || expiresAt <= new Date()) {
      throw new BadRequestException('expiresAt must be a future datetime');
    }
    const session = this.sessionRepo.create({
      ownerId,
      title: dto.title,
      description: dto.description ?? null,
      expiresAt,
      status: QuestionSessionStatus.OPEN,
    });
    return this.sessionRepo.save(session);
  }

  async listOwnedSessions(ownerId: number): Promise<QuestionSession[]> {
    return this.sessionRepo.find({
      where: { ownerId },
      order: { createdAt: 'DESC' },
    });
  }

  async closeSession(ownerId: number, sessionId: string): Promise<QuestionSession> {
    const session = await this.requireOwned(ownerId, sessionId);
    session.status = QuestionSessionStatus.CLOSED;
    return this.sessionRepo.save(session);
  }

  /**
   * Review submitted questions for an owned session.
   * Submitter identities are never stored, so this returns only question text
   * and submission timestamps.
   */
  async reviewSubmissions(ownerId: number, sessionId: string): Promise<QuestionSubmission[]> {
    await this.requireOwned(ownerId, sessionId);
    return this.submissionRepo.find({
      where: { sessionId },
      // Explicitly select only fields that cannot reveal submitter identity.
      select: ['id', 'sessionId', 'question', 'submittedAt'],
      order: { submittedAt: 'DESC' },
    });
  }

  // ── Submitter operations (anonymous) ────────────────────────────────────

  /**
   * Submit a question to an open session. No submitter identity is recorded.
   */
  async submitQuestion(
    sessionId: string,
    dto: SubmitQuestionDto,
  ): Promise<{ submitted: true }> {
    const session = await this.sessionRepo.findOne({ where: { id: sessionId } });
    if (!session) {
      throw new NotFoundException('Session not found');
    }

    if (
      session.status === QuestionSessionStatus.CLOSED ||
      new Date() > session.expiresAt
    ) {
      // Auto-close if the expiry has passed.
      if (session.status === QuestionSessionStatus.OPEN && new Date() > session.expiresAt) {
        session.status = QuestionSessionStatus.CLOSED;
        await this.sessionRepo.save(session);
      }
      throw new ForbiddenException('This session is no longer accepting questions');
    }

    const submission = this.submissionRepo.create({
      sessionId,
      question: dto.question,
    });
    await this.submissionRepo.save(submission);
    return { submitted: true };
  }

  /** Public summary of a session (no question content, no submitter data). */
  async getSessionInfo(sessionId: string): Promise<Pick<QuestionSession, 'id' | 'title' | 'description' | 'status' | 'expiresAt' | 'createdAt'>> {
    const session = await this.sessionRepo.findOne({ where: { id: sessionId } });
    if (!session) {
      throw new NotFoundException('Session not found');
    }
    // Strip ownerId from the public-facing response.
    const { ownerId: _ownerId, owner: _owner, ...info } = session as any;
    return info;
  }

  // ── Private ─────────────────────────────────────────────────────────────

  private async requireOwned(ownerId: number, sessionId: string): Promise<QuestionSession> {
    const session = await this.sessionRepo.findOne({ where: { id: sessionId } });
    if (!session) {
      throw new NotFoundException('Session not found');
    }
    // Return NotFound (not Forbidden) to avoid leaking session existence.
    if (session.ownerId !== ownerId) {
      throw new NotFoundException('Session not found');
    }
    return session;
  }
}
