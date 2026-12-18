import {
  Controller,
  Get,
  Post,
  Patch,
  Delete,
  Param,
  Body,
  Req,
  UseGuards,
  ParseIntPipe,
} from '@nestjs/common';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { ConfessionLabelService } from './confession-label.service';
import {
  CreateLabelDto,
  RenameLabelDto,
  AssignLabelDto,
} from './dto/confession-label.dto';

/**
 * Private label management for saved confessions.
 * All routes require authentication; every read/write is scoped to the
 * authenticated user — labels from other accounts are never returned.
 */
@Controller('confession-labels')
@UseGuards(JwtAuthGuard)
export class ConfessionLabelController {
  constructor(private readonly labelService: ConfessionLabelService) {}

  private ownerId(req: any): number {
    return Number(req.user?.id ?? req.user?.sub);
  }

  /** List the caller's labels. */
  @Get()
  async listLabels(@Req() req: any) {
    return this.labelService.listLabels(this.ownerId(req));
  }

  /** Create a new label. */
  @Post()
  async createLabel(@Body() dto: CreateLabelDto, @Req() req: any) {
    return this.labelService.createLabel(this.ownerId(req), dto);
  }

  /** Rename an existing label. */
  @Patch(':labelId')
  async renameLabel(
    @Param('labelId', ParseIntPipe) labelId: number,
    @Body() dto: RenameLabelDto,
    @Req() req: any,
  ) {
    return this.labelService.renameLabel(this.ownerId(req), labelId, dto);
  }

  /** Delete a label and remove all its assignments. */
  @Delete(':labelId')
  async deleteLabel(
    @Param('labelId', ParseIntPipe) labelId: number,
    @Req() req: any,
  ) {
    return this.labelService.deleteLabel(this.ownerId(req), labelId);
  }

  /** Assign a label to a confession. */
  @Post('assign')
  async assignLabel(@Body() dto: AssignLabelDto, @Req() req: any) {
    return this.labelService.assignLabel(this.ownerId(req), dto);
  }

  /** Remove a label assignment from a confession. */
  @Delete(':labelId/confessions/:confessionId')
  async removeAssignment(
    @Param('labelId', ParseIntPipe) labelId: number,
    @Param('confessionId') confessionId: string,
    @Req() req: any,
  ) {
    return this.labelService.removeAssignment(
      this.ownerId(req),
      labelId,
      confessionId,
    );
  }

  /** List confessions tagged with a specific label. */
  @Get(':labelId/confessions')
  async listConfessionsByLabel(
    @Param('labelId', ParseIntPipe) labelId: number,
    @Req() req: any,
  ) {
    return this.labelService.listConfessionsByLabel(this.ownerId(req), labelId);
  }
}
