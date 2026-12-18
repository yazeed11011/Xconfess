import {
  IsString,
  IsNotEmpty,
  MaxLength,
  IsOptional,
  IsDateString,
} from 'class-validator';

export class CreateQuestionSessionDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  title: string;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  description?: string;

  /** ISO-8601 datetime at which the session automatically closes. */
  @IsDateString()
  expiresAt: string;
}

export class SubmitQuestionDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(1000)
  question: string;
}
