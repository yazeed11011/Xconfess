// src/confession/confession-revision.service.spec.ts
import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ConfessionRevisionService } from './confession-revision.service';
import { ConfessionRevision } from './entities/confession-revision.entity';
import { encryptConfession, decryptConfession } from '../utils/confession-encryption';

jest.mock('../utils/confession-encryption', () => ({
  encryptConfession: jest.fn((msg: string) => `enc:${msg}`),
  decryptConfession: jest.fn((msg: string) => msg.replace(/^enc:/, '')),
}));

const AES_KEY = '12345678901234567890123456789012';

function makeRevision(overrides: Partial<ConfessionRevision> = {}): ConfessionRevision {
  return {
    id: 'rev-1',
    confessionId: 'confession-1',
    encryptedMessage: 'enc:original text',
    version: 1,
    editedBy: 'anon-user-1',
    editReason: 'owner_edit',
    isRedacted: false,
    createdAt: new Date('2024-01-01'),
    confession: null as any,
    ...overrides,
  };
}

describe('ConfessionRevisionService', () => {
  let service: ConfessionRevisionService;

  const mockRevisionRepo = {
    find: jest.fn(),
    count: jest.fn(),
    update: jest.fn(),
    create: jest.fn(),
    save: jest.fn(),
  };

  const mockConfigService = {
    get: jest.fn((key: string, def?: string) => {
      if (key === 'app.confessionAesKey') return AES_KEY;
      return def ?? '';
    }),
  };

  const mockManager = {
    getRepository: jest.fn(() => ({
      count: jest.fn().mockResolvedValue(0),
      create: jest.fn((data: any) => ({ ...data })),
      save: jest.fn(async (entity: any) => ({ ...entity, id: 'rev-new' })),
      update: jest.fn(),
    })),
  };

  beforeEach(async () => {
    jest.clearAllMocks();

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ConfessionRevisionService,
        { provide: getRepositoryToken(ConfessionRevision), useValue: mockRevisionRepo },
        { provide: ConfigService, useValue: mockConfigService },
      ],
    }).compile();

    service = module.get<ConfessionRevisionService>(ConfessionRevisionService);
  });

  // ── recordRevision ────────────────────────────────────────────────────────

  describe('recordRevision', () => {
    it('encrypts the previous message and saves a revision with the next version number', async () => {
      const managerRepo = {
        count: jest.fn().mockResolvedValue(2),
        create: jest.fn((data: any) => data),
        save: jest.fn(async (entity: any) => ({ ...entity, id: 'rev-new' })),
        update: jest.fn(),
      };
      const manager: any = { getRepository: jest.fn(() => managerRepo) };

      const result = await service.recordRevision(
        manager,
        'confession-1',
        'original text',
        'anon-user-1',
        'owner_edit',
      );

      expect(encryptConfession).toHaveBeenCalledWith('original text', AES_KEY);
      expect(managerRepo.count).toHaveBeenCalledWith({ where: { confessionId: 'confession-1' } });
      expect(managerRepo.create).toHaveBeenCalledWith(
        expect.objectContaining({
          confessionId: 'confession-1',
          encryptedMessage: 'enc:original text',
          version: 3, // existing count 2 + 1
          editedBy: 'anon-user-1',
          editReason: 'owner_edit',
          isRedacted: false,
        }),
      );
      expect(result.id).toBe('rev-new');
    });

    it('assigns version 1 when no prior revisions exist', async () => {
      const managerRepo = {
        count: jest.fn().mockResolvedValue(0),
        create: jest.fn((data: any) => data),
        save: jest.fn(async (entity: any) => ({ ...entity, id: 'rev-1' })),
        update: jest.fn(),
      };
      const manager: any = { getRepository: jest.fn(() => managerRepo) };

      await service.recordRevision(manager, 'confession-1', 'text', null, 'owner_edit');

      expect(managerRepo.create).toHaveBeenCalledWith(
        expect.objectContaining({ version: 1 }),
      );
    });
  });

  // ── getRevisions ──────────────────────────────────────────────────────────

  describe('getRevisions', () => {
    it('returns revision summaries for the owner', async () => {
      mockRevisionRepo.find.mockResolvedValue([makeRevision()]);

      const result = await service.getRevisions(
        'confession-1',
        'anon-user-1',
        'anon-user-1',
        false,
      );

      expect(result).toHaveLength(1);
      expect(result[0].version).toBe(1);
      expect(result[0].editReason).toBe('owner_edit');
      // diff must not expose the actual message text
      expect(result[0].diff).toMatch(/\d+ characters/);
      expect(result[0].diff).not.toContain('original text');
    });

    it('returns revisions for a moderator even when not the owner', async () => {
      mockRevisionRepo.find.mockResolvedValue([makeRevision()]);

      const result = await service.getRevisions(
        'confession-1',
        'mod-user',
        'anon-user-1',
        true,
      );

      expect(result).toHaveLength(1);
    });

    it('throws ForbiddenException when a non-owner non-moderator requests revisions', async () => {
      await expect(
        service.getRevisions('confession-1', 'other-user', 'anon-user-1', false),
      ).rejects.toThrow(ForbiddenException);
    });

    it('excludes redacted revisions', async () => {
      mockRevisionRepo.find.mockResolvedValue([]);
      mockRevisionRepo.count.mockResolvedValue(1);

      const result = await service.getRevisions(
        'confession-1',
        'anon-user-1',
        'anon-user-1',
        true,
      );

      expect(result).toHaveLength(0);
    });
  });

  // ── redactRevisions ───────────────────────────────────────────────────────

  describe('redactRevisions', () => {
    it('marks all revisions for the confession as redacted', async () => {
      mockRevisionRepo.update.mockResolvedValue({ affected: 1 });

      await service.redactRevisions('confession-1');

      expect(mockRevisionRepo.update).toHaveBeenCalledWith(
        { confessionId: 'confession-1' },
        { isRedacted: true, encryptedMessage: '[REDACTED]' },
      );
    });

    it('uses the provided manager when inside a transaction', async () => {
      const managerRepo = { update: jest.fn().mockResolvedValue({ affected: 1 }) };
      const manager: any = { getRepository: jest.fn(() => managerRepo) };

      await service.redactRevisions('confession-1', manager);

      expect(managerRepo.update).toHaveBeenCalledWith(
        { confessionId: 'confession-1' },
        { isRedacted: true, encryptedMessage: '[REDACTED]' },
      );
    });
  });
});
