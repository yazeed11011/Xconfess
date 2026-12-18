/**
 * Issue #504: Tests for moderation-aware confession export annotations.
 * Verifies that exports include stable, privacy-reviewed moderation status
 * fields and correctly omit reviewer identity and private evidence.
 */
import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { ConfigService } from '@nestjs/config';
import { getQueueToken } from '@nestjs/bullmq';
import { DataExportService } from './data-export.service';
import { ExportRequest } from './entities/export-request.entity';
import { ExportChunk } from './entities/export-chunk.entity';
import { User } from '../user/entities/user.entity';
import { AuditLogService } from '../audit-log/audit-log.service';
import { EXPORT_QUEUE_NAME } from './data-export.constants';

function makeUser(overrides: Partial<User> = {}): User {
  return {
    id: 1,
    is_active: true,
    privacySettings: {
      isDiscoverable: true,
      canReceiveReplies: true,
      showReactions: true,
      dataProcessingConsent: true,
    },
    ...overrides,
  } as User;
}

function makeConfession(overrides: Record<string, any> = {}): any {
  return {
    id: 'confession-1',
    message: 'enc:some confession text',
    gender: 'male',
    created_at: new Date('2024-01-01'),
    view_count: 5,
    isAnchored: false,
    stellarTxHash: null,
    isDeleted: false,
    deletedAt: null,
    isHidden: false,
    moderationStatus: 'approved',
    moderationScore: 0.1,
    moderationFlags: [],
    ...overrides,
  };
}

describe('DataExportService — moderation annotation (Issue 504)', () => {
  let service: DataExportService;

  const makeRepo = () => ({
    findOne: jest.fn(),
    find: jest.fn(),
    create: jest.fn(),
    save: jest.fn(),
    update: jest.fn(),
    createQueryBuilder: jest.fn(),
    manager: {
      connection: {
        createQueryRunner: jest.fn(() => ({
          connect: jest.fn().mockResolvedValue(undefined),
          release: jest.fn().mockResolvedValue(undefined),
          manager: { getRepository: jest.fn() },
        })),
      },
      getRepository: jest.fn(),
    },
  });

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        DataExportService,
        { provide: getRepositoryToken(ExportRequest), useValue: makeRepo() },
        { provide: getRepositoryToken(ExportChunk), useValue: { findOne: jest.fn(), delete: jest.fn() } },
        { provide: getRepositoryToken(User), useValue: makeRepo() },
        { provide: getQueueToken('export-queue'), useValue: { add: jest.fn() } },
        {
          provide: ConfigService,
          useValue: { get: jest.fn((key: string, def?: any) => def) },
        },
        {
          provide: AuditLogService,
          useValue: { logExportLifecycleEvent: jest.fn().mockResolvedValue(undefined) },
        },
      ],
    }).compile();

    service = module.get<DataExportService>(DataExportService);
  });

  // ── success path: moderationAnnotation is always present ─────────────────

  describe('moderationAnnotation on visible confessions', () => {
    it('includes moderationAnnotation on a non-redacted confession', () => {
      const confession = makeConfession({ moderationStatus: 'approved' });
      const user = makeUser();

      const result = (service as any).redactConfessionForExport(confession, user);

      expect(result._redacted).toBe(false);
      expect(result.moderationAnnotation).toBeDefined();
      expect(result.moderationAnnotation.status).toBe('approved');
      expect(result.moderationAnnotation.wasAffectedByModeration).toBe(false);
    });

    it('does not include reviewer identity or private evidence on a visible confession', () => {
      const confession = makeConfession({ moderationStatus: 'approved' });
      const result = (service as any).redactConfessionForExport(confession, makeUser());

      expect(result.moderationAnnotation.reviewedBy).toBeUndefined();
      expect(result.moderationAnnotation.reviewNotes).toBeUndefined();
      expect(result.moderationAnnotation.moderationScore).toBeUndefined();
      expect(result.moderationAnnotation.moderationFlags).toBeUndefined();
    });
  });

  // ── moderated confession: annotation explains the moderation ─────────────

  describe('moderationAnnotation on moderated confessions', () => {
    it('includes moderationAnnotation and sets wasAffectedByModeration=true', () => {
      const confession = makeConfession({
        isHidden: true,
        moderationStatus: 'rejected',
        moderationScore: 0.95,
        moderationFlags: ['hate_speech'],
      });
      const result = (service as any).redactConfessionForExport(confession, makeUser());

      expect(result._redacted).toBe(true);
      expect(result._reason).toBe('moderated');
      expect(result.moderationAnnotation.status).toBe('rejected');
      expect(result.moderationAnnotation.wasAffectedByModeration).toBe(true);
    });

    it('omits reviewer identity from moderated confession exports', () => {
      const confession = makeConfession({ isHidden: true, moderationStatus: 'rejected' });
      const result = (service as any).redactConfessionForExport(confession, makeUser());

      expect(result.moderationAnnotation.reviewedBy).toBeUndefined();
      expect(result.moderationAnnotation.reviewNotes).toBeUndefined();
    });

    it('does not expose internal score or flags in the annotation object', () => {
      const confession = makeConfession({
        isHidden: true,
        moderationStatus: 'rejected',
        moderationScore: 0.99,
        moderationFlags: ['nsfw', 'violence'],
      });
      const result = (service as any).redactConfessionForExport(confession, makeUser());

      // Scores and flags belong in metadata when present — not in moderationAnnotation
      expect(result.moderationAnnotation.moderationScore).toBeUndefined();
      expect(result.moderationAnnotation.moderationFlags).toBeUndefined();
    });
  });

  // ── deleted confession ────────────────────────────────────────────────────

  describe('moderationAnnotation on deleted confessions', () => {
    it('still includes moderationAnnotation when the confession is deleted', () => {
      const confession = makeConfession({
        isDeleted: true,
        deletedAt: new Date('2024-06-01'),
        moderationStatus: 'approved',
      });
      const result = (service as any).redactConfessionForExport(confession, makeUser());

      expect(result._redacted).toBe(true);
      expect(result._reason).toBe('deleted');
      expect(result.moderationAnnotation).toBeDefined();
      expect(result.moderationAnnotation.status).toBe('approved');
    });
  });

  // ── authorization: only the requester's eligible records ─────────────────

  describe('export eligibility — only requester records', () => {
    it('redacts content for deactivated accounts', () => {
      const user = makeUser({ is_active: false });
      const confession = makeConfession({ moderationStatus: 'approved' });

      const result = (service as any).redactConfessionForExport(confession, user);

      expect(result._redacted).toBe(true);
      expect(result._reason).toBe('user_deactivated');
      expect(result.moderationAnnotation).toBeDefined();
    });
  });

  // ── manifest documents the new fields ────────────────────────────────────

  describe('buildExportManifest', () => {
    it('includes moderationAnnotation fields in the manifest', () => {
      const manifest = service.buildExportManifest();
      const jsonFields = manifest.files[0].fields;
      const annotationField = jsonFields.find(
        (f) => f.name === 'confessions[].moderationAnnotation',
      );
      expect(annotationField).toBeDefined();
      expect(annotationField?.description).toContain('reviewer identity');
    });

    it('documents moderationAnnotation.status and wasAffectedByModeration', () => {
      const manifest = service.buildExportManifest();
      const jsonFields = manifest.files[0].fields;
      const statusField = jsonFields.find(
        (f) => f.name === 'confessions[].moderationAnnotation.status',
      );
      const affectedField = jsonFields.find(
        (f) => f.name === 'confessions[].moderationAnnotation.wasAffectedByModeration',
      );
      expect(statusField).toBeDefined();
      expect(affectedField).toBeDefined();
    });
  });
});
