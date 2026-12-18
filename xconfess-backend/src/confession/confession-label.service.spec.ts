import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import {
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { ConfessionLabelService } from './confession-label.service';
import { ConfessionLabel } from './entities/confession-label.entity';
import { ConfessionLabelAssignment } from './entities/confession-label-assignment.entity';
import { AnonymousConfession } from './entities/confession.entity';

const OWNER_A = 1;
const OWNER_B = 2;

function makeLabel(partial: Partial<ConfessionLabel> = {}): ConfessionLabel {
  return Object.assign(new ConfessionLabel(), {
    id: 10,
    ownerId: OWNER_A,
    name: 'my-label',
    createdAt: new Date(),
    ...partial,
  });
}

function makeConfession(id = 'conf-1'): AnonymousConfession {
  return Object.assign(new AnonymousConfession(), { id });
}

describe('ConfessionLabelService', () => {
  let service: ConfessionLabelService;
  let labelRepo: any;
  let assignmentRepo: any;
  let confessionRepo: any;

  beforeEach(async () => {
    labelRepo = {
      findOne: jest.fn(),
      find: jest.fn(),
      create: jest.fn(),
      save: jest.fn(),
      remove: jest.fn(),
    };
    assignmentRepo = {
      findOne: jest.fn(),
      find: jest.fn(),
      create: jest.fn(),
      save: jest.fn(),
      remove: jest.fn(),
    };
    confessionRepo = {
      findOne: jest.fn(),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ConfessionLabelService,
        { provide: getRepositoryToken(ConfessionLabel), useValue: labelRepo },
        { provide: getRepositoryToken(ConfessionLabelAssignment), useValue: assignmentRepo },
        { provide: getRepositoryToken(AnonymousConfession), useValue: confessionRepo },
      ],
    }).compile();

    service = module.get<ConfessionLabelService>(ConfessionLabelService);
  });

  // ── createLabel ──────────────────────────────────────────────────────────

  describe('createLabel', () => {
    it('creates a label for the owner', async () => {
      labelRepo.findOne.mockResolvedValue(null);
      const label = makeLabel();
      labelRepo.create.mockReturnValue(label);
      labelRepo.save.mockResolvedValue(label);

      const result = await service.createLabel(OWNER_A, { name: 'my-label' });

      expect(labelRepo.create).toHaveBeenCalledWith({ ownerId: OWNER_A, name: 'my-label' });
      expect(result).toBe(label);
    });

    it('throws ConflictException when the name already exists for the owner', async () => {
      labelRepo.findOne.mockResolvedValue(makeLabel());

      await expect(
        service.createLabel(OWNER_A, { name: 'my-label' }),
      ).rejects.toBeInstanceOf(ConflictException);
    });
  });

  // ── listLabels ───────────────────────────────────────────────────────────

  describe('listLabels', () => {
    it('returns only labels belonging to the owner', async () => {
      const labels = [makeLabel(), makeLabel({ id: 11, name: 'second' })];
      labelRepo.find.mockResolvedValue(labels);

      const result = await service.listLabels(OWNER_A);

      expect(labelRepo.find).toHaveBeenCalledWith(
        expect.objectContaining({ where: { ownerId: OWNER_A } }),
      );
      expect(result).toBe(labels);
    });
  });

  // ── renameLabel ──────────────────────────────────────────────────────────

  describe('renameLabel', () => {
    it('renames an owned label', async () => {
      const label = makeLabel();
      labelRepo.findOne
        .mockResolvedValueOnce(label) // requireOwned
        .mockResolvedValueOnce(null);  // conflict check
      labelRepo.save.mockResolvedValue({ ...label, name: 'renamed' });

      await service.renameLabel(OWNER_A, label.id, { name: 'renamed' });

      expect(label.name).toBe('renamed');
    });

    it('returns NotFoundException for a label owned by another user', async () => {
      // requireOwned: findOne returns label with different ownerId
      labelRepo.findOne.mockResolvedValue(makeLabel({ ownerId: OWNER_B }));

      await expect(
        service.renameLabel(OWNER_A, 10, { name: 'x' }),
      ).rejects.toBeInstanceOf(NotFoundException);
    });
  });

  // ── deleteLabel ──────────────────────────────────────────────────────────

  describe('deleteLabel', () => {
    it('deletes an owned label', async () => {
      const label = makeLabel();
      labelRepo.findOne.mockResolvedValue(label);
      labelRepo.remove.mockResolvedValue(undefined);

      const result = await service.deleteLabel(OWNER_A, label.id);

      expect(labelRepo.remove).toHaveBeenCalledWith(label);
      expect(result).toEqual({ deleted: true });
    });

    it('returns NotFoundException (not Forbidden) for another user label', async () => {
      labelRepo.findOne.mockResolvedValue(makeLabel({ ownerId: OWNER_B }));

      await expect(
        service.deleteLabel(OWNER_A, 10),
      ).rejects.toBeInstanceOf(NotFoundException);
    });
  });

  // ── assignLabel ──────────────────────────────────────────────────────────

  describe('assignLabel', () => {
    it('creates a new assignment', async () => {
      const label = makeLabel();
      labelRepo.findOne.mockResolvedValue(label);
      confessionRepo.findOne.mockResolvedValue(makeConfession());
      assignmentRepo.findOne.mockResolvedValue(null);
      const assignment = { id: 1, labelId: label.id, confessionId: 'conf-1' };
      assignmentRepo.create.mockReturnValue(assignment);
      assignmentRepo.save.mockResolvedValue(assignment);

      const result = await service.assignLabel(OWNER_A, {
        labelId: label.id,
        confessionId: 'conf-1',
      });

      expect(result).toBe(assignment);
    });

    it('returns existing assignment without creating a duplicate', async () => {
      const label = makeLabel();
      labelRepo.findOne.mockResolvedValue(label);
      confessionRepo.findOne.mockResolvedValue(makeConfession());
      const existing = { id: 1, labelId: label.id, confessionId: 'conf-1' };
      assignmentRepo.findOne.mockResolvedValue(existing);

      const result = await service.assignLabel(OWNER_A, {
        labelId: label.id,
        confessionId: 'conf-1',
      });

      expect(assignmentRepo.create).not.toHaveBeenCalled();
      expect(result).toBe(existing);
    });

    it('throws NotFoundException when confession does not exist', async () => {
      const label = makeLabel();
      labelRepo.findOne.mockResolvedValue(label);
      confessionRepo.findOne.mockResolvedValue(null);

      await expect(
        service.assignLabel(OWNER_A, { labelId: label.id, confessionId: 'missing' }),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('throws NotFoundException when label belongs to a different account', async () => {
      labelRepo.findOne.mockResolvedValue(makeLabel({ ownerId: OWNER_B }));

      await expect(
        service.assignLabel(OWNER_A, { labelId: 10, confessionId: 'conf-1' }),
      ).rejects.toBeInstanceOf(NotFoundException);
    });
  });

  // ── removeAssignment ─────────────────────────────────────────────────────

  describe('removeAssignment', () => {
    it('removes an assignment', async () => {
      const label = makeLabel();
      labelRepo.findOne.mockResolvedValue(label);
      const assignment = { id: 1, labelId: label.id, confessionId: 'conf-1' };
      assignmentRepo.findOne.mockResolvedValue(assignment);
      assignmentRepo.remove.mockResolvedValue(undefined);

      const result = await service.removeAssignment(OWNER_A, label.id, 'conf-1');

      expect(assignmentRepo.remove).toHaveBeenCalledWith(assignment);
      expect(result).toEqual({ removed: true });
    });
  });

  // ── listConfessionsByLabel ───────────────────────────────────────────────

  describe('listConfessionsByLabel', () => {
    it('returns confessions for an owned label', async () => {
      const label = makeLabel();
      labelRepo.findOne.mockResolvedValue(label);
      const confession = makeConfession();
      assignmentRepo.find.mockResolvedValue([
        { id: 1, labelId: label.id, confessionId: 'conf-1', confession },
      ]);

      const result = await service.listConfessionsByLabel(OWNER_A, label.id);

      expect(result).toEqual([confession]);
    });

    it('does not return confessions for another user label', async () => {
      labelRepo.findOne.mockResolvedValue(makeLabel({ ownerId: OWNER_B }));

      await expect(
        service.listConfessionsByLabel(OWNER_A, 10),
      ).rejects.toBeInstanceOf(NotFoundException);
    });
  });
});
