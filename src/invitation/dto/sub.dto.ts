import {
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  MaxLength,
  Min,
} from 'class-validator';

export const SUB_TITLE_MAX = 100;
export const SUB_PASSWORD_MAX = 100;

export class CreateSubDto {
  @IsString()
  @MaxLength(SUB_TITLE_MAX)
  title: string;

  /** 'copy' duplicates the original's current content; 'blank' starts empty. */
  @IsIn(['copy', 'blank'])
  mode: 'copy' | 'blank';

  /** Private = guests enter `password` before the invitation opens. */
  @IsOptional()
  @IsBoolean()
  isPrivate?: boolean;

  @IsOptional()
  @IsString()
  @MaxLength(SUB_PASSWORD_MAX)
  password?: string;
}

export class UpdateSubDto {
  @IsOptional()
  @IsString()
  @MaxLength(SUB_TITLE_MAX)
  title?: string;

  @IsOptional()
  @IsInt()
  @Min(0)
  order?: number;

  @IsOptional()
  @IsArray()
  @IsInt({ each: true })
  hiddenPlaceIds?: number[];

  @IsOptional()
  @IsArray()
  @IsInt({ each: true })
  hiddenPlaceTimeIds?: number[];

  @IsOptional()
  @IsBoolean()
  isPrivate?: boolean;

  @IsOptional()
  @IsString()
  @MaxLength(SUB_PASSWORD_MAX)
  password?: string;
}
