import {
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

export const SUB_TITLE_MAX = 100;
export const SUB_PASSWORD_MAX = 100;
export const SUB_MAX_PAX_MAX = 100;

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

  /**
   * Seats one RSVP may take on this invitation, the guest included (1 = no
   * companions). Omitted: a copy keeps the original's value.
   */
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(SUB_MAX_PAX_MAX)
  rsvpMaxPax?: number;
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
