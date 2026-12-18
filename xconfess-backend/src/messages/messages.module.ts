import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Message } from './entities/message.entity';
import { MessagesService } from './messages.service';
import { MessageKeysService } from './message-keys.service';
import { MessagesController } from './messages.controller';
import { QuestionSessionController } from './question-session.controller';
import { QuestionSessionService } from './question-session.service';
import { QuestionSession } from './entities/question-session.entity';
import { QuestionSubmission } from './entities/question-submission.entity';
import { User } from '../user/entities/user.entity';
import { AnonymousConfession } from '../confession/entities/confession.entity';
import { UserAnonymousUser } from '../user/entities/user-anonymous-link.entity';
import { AnonymousUser } from '../user/entities/anonymous-user.entity';
import { UserModule } from '../user/user.module';
import { OutboxEvent } from '../common/entities/outbox-event.entity';
import { MessageRepository } from './repository/message.repository';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      Message,
      User,
      AnonymousConfession,
      UserAnonymousUser,
      AnonymousUser,
      OutboxEvent,
      QuestionSession,
      QuestionSubmission,
    ]),
    UserModule,
  ],
  providers: [
    MessagesService,
    MessageKeysService,
    MessageRepository,
    QuestionSessionService,
  ],
  controllers: [MessagesController, QuestionSessionController],
  exports: [MessagesService, QuestionSessionService],
})
export class MessagesModule {}
