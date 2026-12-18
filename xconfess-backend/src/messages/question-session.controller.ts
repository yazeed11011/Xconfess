import {
  Controller,
  Get,
  Post,
  Patch,
  Param,
  Body,
  Req,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { QuestionSessionService } from './question-session.service';
import {
  CreateQuestionSessionDto,
  SubmitQuestionDto,
} from './dto/question-session.dto';

/**
 * Anonymous question sessions.
 *
 * Owner routes require authentication; submission is intentionally public so
 * that any recipient in the audience can submit without an account.
 */
@Controller('question-sessions')
export class QuestionSessionController {
  constructor(private readonly sessionService: QuestionSessionService) {}

  private ownerId(req: any): number {
    return Number(req.user?.id ?? req.user?.sub);
  }

  // ── Owner routes ────────────────────────────────────────────────────────

  @Post()
  @UseGuards(JwtAuthGuard)
  async createSession(@Body() dto: CreateQuestionSessionDto, @Req() req: any) {
    return this.sessionService.createSession(this.ownerId(req), dto);
  }

  @Get('mine')
  @UseGuards(JwtAuthGuard)
  async listOwnedSessions(@Req() req: any) {
    return this.sessionService.listOwnedSessions(this.ownerId(req));
  }

  @Patch(':sessionId/close')
  @UseGuards(JwtAuthGuard)
  async closeSession(@Param('sessionId') sessionId: string, @Req() req: any) {
    return this.sessionService.closeSession(this.ownerId(req), sessionId);
  }

  @Get(':sessionId/submissions')
  @UseGuards(JwtAuthGuard)
  async reviewSubmissions(
    @Param('sessionId') sessionId: string,
    @Req() req: any,
  ) {
    return this.sessionService.reviewSubmissions(this.ownerId(req), sessionId);
  }

  // ── Public routes (no authentication) ───────────────────────────────────

  /** Public metadata for a session, shown before a submitter decides to participate. */
  @Get(':sessionId')
  async getSessionInfo(@Param('sessionId') sessionId: string) {
    return this.sessionService.getSessionInfo(sessionId);
  }

  /**
   * Submit a question. No authentication required; no submitter identity is
   * stored or returned to the session owner.
   */
  @Post(':sessionId/submit')
  async submitQuestion(
    @Param('sessionId') sessionId: string,
    @Body() dto: SubmitQuestionDto,
  ) {
    return this.sessionService.submitQuestion(sessionId, dto);
  }
}
