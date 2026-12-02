import {
  IsEnum,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  MaxLength,
  Min,
} from 'class-validator';

export const GUEST_NAME_MAX = 50;
const SIDES = ['groom', 'bride', 'both'] as const;
export type GuestSide = (typeof SIDES)[number];

export class CreateGuestDto {
  @IsString()
  @MaxLength(GUEST_NAME_MAX)
  firstName: string;

  @IsOptional()
  @IsString()
  @MaxLength(GUEST_NAME_MAX)
  middleName?: string | null;

  @IsString()
  @MaxLength(GUEST_NAME_MAX)
  lastName: string;

  @IsOptional()
  @IsEnum(SIDES)
  side?: GuestSide;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  memo?: string | null;
}

export class UpdateGuestDto {
  @IsOptional()
  @IsString()
  @MaxLength(GUEST_NAME_MAX)
  firstName?: string;

  @IsOptional()
  @IsString()
  @MaxLength(GUEST_NAME_MAX)
  middleName?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(GUEST_NAME_MAX)
  lastName?: string;

  @IsOptional()
  @IsEnum(SIDES)
  side?: GuestSide;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  memo?: string | null;
}

export class LinkGuestDto {
  @IsInt()
  @Min(1)
  rsvpId: number;

  @IsIn(['main', 'companion'])
  as: 'main' | 'companion';

  @IsOptional()
  @IsInt()
  @Min(0)
  companionIndex?: number;
}
