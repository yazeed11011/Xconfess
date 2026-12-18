// src/confession/dto/topic-subscription.dto.ts
import { IsString, Length, IsBoolean, IsOptional } from 'class-validator';

export class CreateTopicSubscriptionDto {
  @IsString()
  @Length(1, 128)
  topic: string;
}

export class UpdateTopicSubscriptionDto {
  @IsBoolean()
  isActive: boolean;
}

export class TopicSubscriptionResponseDto {
  id: string;
  topic: string;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}
