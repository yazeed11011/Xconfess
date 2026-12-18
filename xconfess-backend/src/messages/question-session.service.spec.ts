import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { QuestionSessionService } from './question-session.service';
import {
  QuestionSession,
  QuestionSessionStatus,
} from './entities/question-session.entity';
import { QuestionSubmission } from './entities/question-submission.entity';

const OWNER_A = 1;
const OWNER_B = 2;

function future(offsetMs = 60_000): Date {
  return new Date(Date.now() + offsetMs);
}

function past(offsetMs = 60_000): Date {
  return new Date(Date.now() - offsetMs);
}

function makeSession(
  partial: Partial<QuestionSession> = {},
): QuestionSession {
  return Object.assign(new QuestionSession(), {
    id: 'sess-1',
    ownerId: OWNER_A,
    title: 'Ask me anything',
    description: null,
    status: QuestionSessionStatus.OPEN,
    expiresAt: future(),
    createdAt: new Date(),
    ...partial,
  });
}

describe('QuestionSessionService', () => {
  let service: QuestionSessionService;
  let sessionRepo: any;
  let submissionRepo: any;

  beforeEach(async () => {
    sessionRepo = {
      findOne: jest.fn(),
      find: jest.fn(),
      create: jest.fn(),
      save: jest.fn(),
    };
    submissionRepo = {
      findOne: jest.fn(),
      find: jest.fn(),
      create: jest.fn(),
      save: jest.fn(),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        QuestionSessionService,
        {
          provide: getRepositoryToken(QuestionSession),
          useValue: sessionRepo,
        },
        {
          provide: getRepositoryToken(QuestionSubmission),
          useValue: submissionRepo,
        },
      ],
    }).compile();

    service = module.get<QuestionSessionService>(QuestionSessionService);
  });

  // ── createSession ────────────────────────────────────────────────────────

  describe('createSession', () => {
    it('creates a session with a future expiry', async () => {
      const session = makeSession();
      sessionRepo.create.mockReturnValue(session);
      sessionRepo.save.mockResolvedValue(session);

      const result = await service.createSession(OWNER_A, {
        title: 'Ask me anything',
        expiresAt: future().toISOString(),
      });

      expect(sessionRepo.create).toHaveBeenCalledWith(
        expect.objectContaining({ ownerId: OWNER_A, status: QuestionSessionStatus.OPEN }),
      );
      expect(result).toBe(session);
    });

    it('rejects a past expiresAt', async () => {
      await expect(
        service.createSession(OWNER_A, {
          title: 'x',
          expiresAt: past().toISOString(),
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('rejects an invalid expiresAt string', async () => {
      await expect(
        service.createSession(OWNER_A, {
          title: 'x',
          expiresAt: 'not-a-date',
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });
  });

  // ── closeSession ─────────────────────────────────────────────────────────

  describe('closeSession', () => {
    it('marks an owned session as closed', async () => {
      const session = makeSession();
      sessionRepo.findOne.mockResolvedValue(session);
      sessionRepo.save.mockImplementation((s: QuestionSession) => Promise.resolve(s));

      const result = await service.closeSession(OWNER_A, 'sess-1');

      expect(result.status).toBe(QuestionSessionStatus.CLOSED);
    });

    it('returns NotFoundException for another owner session', async () => {
      sessionRepo.findOne.mockResolvedValue(makeSession({ ownerId: OWNER_B }));

      await expect(
        service.closeSession(OWNER_A, 'sess-1'),
      ).rejects.toBeInstanceOf(NotFoundException);
    });
  });

  // ── submitQuestion ───────────────────────────────────────────────────────

  describe('submitQuestion', () => {
    it('accepts a question for an open session', async () => {
      const session = makeSession();
      sessionRepo.findOne.mockResolvedValue(session);
      submissionRepo.create.mockReturnValue({});
      submissionRepo.save.mockResolvedValue({});

      const result = await service.submitQuestion('sess-1', {
        question: 'What is your favourite colour?',
      });

      expect(result).toEqual({ submitted: true });
    });

    it('rejects submission to a closed session', async () => {
      sessionRepo.findOne.mockResolvedValue(
        makeSession({ status: QuestionSessionStatus.CLOSED }),
      );

      await expect(
        service.submitQuestion('sess-1', { question: 'x' }),
      ).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('rejects submission to an expired session and auto-closes it', async () => {
      const session = makeSession({ expiresAt: past() });
      sessionRepo.findOne.mockResolvedValue(session);
      sessionRepo.save.mockResolvedValue(session);

      await expect(
        service.submitQuestion('sess-1', { question: 'x' }),
      ).rejects.toBeInstanceOf(ForbiddenException);

      expect(sessionRepo.save).toHaveBeenCalledWith(
        expect.objectContaining({ status: QuestionSessionStatus.CLOSED }),
      );
    });

    it('returns NotFoundException for a non-existent session', async () => {
      sessionRepo.findOne.mockResolvedValue(null);

      await expect(
        service.submitQuestion('missing', { question: 'x' }),
      ).rejects.toBeInstanceOf(NotFoundException);
    });
  });

  // ── reviewSubmissions ────────────────────────────────────────────────────

  describe('reviewSubmissions', () => {
    it('returns submissions for an owned session', async () => {
      const session = makeSession();
      sessionRepo.findOne.mockResolvedValue(session);
      const submissions = [
        { id: 1, sessionId: 'sess-1', question: 'Why?', submittedAt: new Date() },
      ];
      submissionRepo.find.mockResolvedValue(submissions);

      const result = await service.reviewSubmissions(OWNER_A, 'sess-1');

      expect(result).toBe(submissions);
    });

    it('does not return submissions for another owner session', async () => {
      sessionRepo.findOne.mockResolvedValue(makeSession({ ownerId: OWNER_B }));

      await expect(
        service.reviewSubmissions(OWNER_A, 'sess-1'),
      ).rejects.toBeInstanceOf(NotFoundException);
    });
  });

  // ── getSessionInfo ───────────────────────────────────────────────────────

  describe('getSessionInfo', () => {
    it('returns session info without ownerId', async () => {
      const session = makeSession();
      sessionRepo.findOne.mockResolvedValue(session);

      const result = await service.getSessionInfo('sess-1');

      expect((result as any).ownerId).toBeUndefined();
      expect(result.title).toBe('Ask me anything');
    });

    it('throws NotFoundException for a missing session', async () => {
      sessionRepo.findOne.mockResolvedValue(null);

      await expect(
        service.getSessionInfo('missing'),
      ).rejects.toBeInstanceOf(NotFoundException);
    });
  });
});
