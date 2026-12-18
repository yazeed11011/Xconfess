import {
  Injectable,
  ConflictException,
  NotFoundException,
  ForbiddenException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { ConfessionLabel } from './entities/confession-label.entity';
import { ConfessionLabelAssignment } from './entities/confession-label-assignment.entity';
import { AnonymousConfession } from './entities/confession.entity';
import {
  CreateLabelDto,
  RenameLabelDto,
  AssignLabelDto,
} from './dto/confession-label.dto';

@Injectable()
export class ConfessionLabelService {
  constructor(
    @InjectRepository(ConfessionLabel)
    private readonly labelRepo: Repository<ConfessionLabel>,
    @InjectRepository(ConfessionLabelAssignment)
    private readonly assignmentRepo: Repository<ConfessionLabelAssignment>,
    @InjectRepository(AnonymousConfession)
    private readonly confessionRepo: Repository<AnonymousConfession>,
  ) {}

  // ── Label CRUD ──────────────────────────────────────────────────────────

  async createLabel(ownerId: number, dto: CreateLabelDto): Promise<ConfessionLabel> {
    const existing = await this.labelRepo.findOne({
      where: { ownerId, name: dto.name },
    });
    if (existing) {
      throw new ConflictException('A label with that name already exists');
    }
    const label = this.labelRepo.create({ ownerId, name: dto.name });
    return this.labelRepo.save(label);
  }

  async listLabels(ownerId: number): Promise<ConfessionLabel[]> {
    return this.labelRepo.find({ where: { ownerId }, order: { name: 'ASC' } });
  }

  async renameLabel(
    ownerId: number,
    labelId: number,
    dto: RenameLabelDto,
  ): Promise<ConfessionLabel> {
    const label = await this.requireOwned(ownerId, labelId);
    const conflict = await this.labelRepo.findOne({
      where: { ownerId, name: dto.name },
    });
    if (conflict && conflict.id !== label.id) {
      throw new ConflictException('A label with that name already exists');
    }
    label.name = dto.name;
    return this.labelRepo.save(label);
  }

  /**
   * Delete a label and cascade-remove all its assignments.
   * Only the owner may delete their labels.
   */
  async deleteLabel(ownerId: number, labelId: number): Promise<{ deleted: true }> {
    const label = await this.requireOwned(ownerId, labelId);
    await this.labelRepo.remove(label);
    return { deleted: true };
  }

  // ── Assignments ─────────────────────────────────────────────────────────

  async assignLabel(ownerId: number, dto: AssignLabelDto): Promise<ConfessionLabelAssignment> {
    const label = await this.requireOwned(ownerId, dto.labelId);

    const confession = await this.confessionRepo.findOne({
      where: { id: dto.confessionId },
    });
    if (!confession) {
      throw new NotFoundException('Confession not found');
    }

    const existing = await this.assignmentRepo.findOne({
      where: { labelId: label.id, confessionId: dto.confessionId },
    });
    if (existing) {
      return existing;
    }

    const assignment = this.assignmentRepo.create({
      labelId: label.id,
      confessionId: dto.confessionId,
    });
    return this.assignmentRepo.save(assignment);
  }

  async removeAssignment(
    ownerId: number,
    labelId: number,
    confessionId: string,
  ): Promise<{ removed: true }> {
    const label = await this.requireOwned(ownerId, labelId);
    const assignment = await this.assignmentRepo.findOne({
      where: { labelId: label.id, confessionId },
    });
    if (!assignment) {
      throw new NotFoundException('Assignment not found');
    }
    await this.assignmentRepo.remove(assignment);
    return { removed: true };
  }

  /**
   * List confessions that have a given label assigned.
   * Only returns confessions for labels owned by the requesting user.
   */
  async listConfessionsByLabel(
    ownerId: number,
    labelId: number,
  ): Promise<AnonymousConfession[]> {
    const label = await this.requireOwned(ownerId, labelId);
    const assignments = await this.assignmentRepo.find({
      where: { labelId: label.id },
      relations: ['confession'],
      order: { assignedAt: 'DESC' },
    });
    return assignments.map((a) => a.confession).filter(Boolean);
  }

  // ── Private ─────────────────────────────────────────────────────────────

  private async requireOwned(
    ownerId: number,
    labelId: number,
  ): Promise<ConfessionLabel> {
    const label = await this.labelRepo.findOne({ where: { id: labelId } });
    if (!label) {
      throw new NotFoundException('Label not found');
    }
    // Return NotFound instead of Forbidden to avoid leaking label existence.
    if (label.ownerId !== ownerId) {
      throw new NotFoundException('Label not found');
    }
    return label;
  }
}
