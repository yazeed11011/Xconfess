// src/confession/confession-revision.service.ts
import {
  Injectable,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, EntityManager } from 'typeorm';
import { ConfessionRevision } from './entities/confession-revision.entity';
import {
  encryptConfession,
  decryptConfession,
} from '../utils/confession-encryption';
import { ConfigService } from '@nestjs/config';

export interface RevisionSummary {
  id: string;
  version: number;
  editReason: string;
  createdAt: Date;
  diff: string;
}

@Injectable()
export class ConfessionRevisionService {
  constructor(
    @InjectRepository(ConfessionRevision)
    private readonly revisionRepo: Repository<ConfessionRevision>,
    private readonly configService: ConfigService,
  ) {}

  private get aesKey(): string {
    return this.configService.get<string>('app.confessionAesKey', '');
  }

  /**
   * Records a new revision atomically with the edit.
   * Must be called inside the same transaction used to update the confession.
   */
  async recordRevision(
    manager: EntityManager,
    confessionId: string,
    previousMessage: string,
    editedBy: string | null,
    editReason: 'owner_edit' | 'moderator_edit',
  ): Promise<ConfessionRevision> {
    const existing = await manager.getRepository(ConfessionRevision).count({
      where: { confessionId },
    });
    const version = existing + 1;

    const encryptedMessage = encryptConfession(previousMessage, this.aesKey);

    const revision = manager.getRepository(ConfessionRevision).create({
      confessionId,
      encryptedMessage,
      version,
      editedBy: editedBy ?? null,
      editReason,
      isRedacted: false,
    });

    return manager.getRepository(ConfessionRevision).save(revision);
  }

  /**
   * Returns revision summaries for a confession.
   * Access is restricted to the owner (identified by anonymousUserId) or a moderator.
   */
  async getRevisions(
    confessionId: string,
    requestorAnonUserId: string,
    ownerAnonUserId: string,
    isModerator: boolean,
  ): Promise<RevisionSummary[]> {
    if (!isModerator && requestorAnonUserId !== ownerAnonUserId) {
      throw new ForbiddenException('Only the confession owner may view revision history');
    }

    const revisions = await this.revisionRepo.find({
      where: { confessionId, isRedacted: false },
      order: { version: 'ASC' },
    });

    if (revisions.length === 0 && !isModerator) {
      // Also validates the confession exists for the owner
      const count = await this.revisionRepo.count({ where: { confessionId } });
      if (count === 0) {
        throw new NotFoundException(`No revisions found for confession ${confessionId}`);
      }
    }

    return revisions.map((r) => {
      const decrypted = decryptConfession(r.encryptedMessage, this.aesKey);
      return {
        id: r.id,
        version: r.version,
        editReason: r.editReason,
        createdAt: r.createdAt,
        // Provide a character-count diff — does not expose the actual text,
        // which could reveal previously deleted or restricted content.
        diff: `${decrypted.length} characters`,
      };
    });
  }

  /**
   * Applies the retention policy: redact all revisions for a confession
   * when the parent is deleted or when explicitly requested.
   * Operates within the caller's transaction if one is provided.
   */
  async redactRevisions(
    confessionId: string,
    manager?: EntityManager,
  ): Promise<void> {
    const repo = manager
      ? manager.getRepository(ConfessionRevision)
      : this.revisionRepo;

    await repo.update(
      { confessionId },
      { isRedacted: true, encryptedMessage: '[REDACTED]' },
    );
  }
}
