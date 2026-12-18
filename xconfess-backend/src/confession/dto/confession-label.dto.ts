import {
  IsString,
  IsNotEmpty,
  MaxLength,
  IsOptional,
  IsInt,
} from 'class-validator';
import { LABEL_NAME_MAX_LENGTH } from '../entities/confession-label.entity';

export class CreateLabelDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(LABEL_NAME_MAX_LENGTH)
  name: string;
}

export class RenameLabelDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(LABEL_NAME_MAX_LENGTH)
  name: string;
}

export class AssignLabelDto {
  @IsInt()
  labelId: number;

  @IsString()
  @IsNotEmpty()
  confessionId: string;
}

export class FilterByLabelDto {
  @IsOptional()
  @IsInt()
  labelId?: number;
}
