import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsInt,
  IsOptional,
  IsString,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';

const NAME_PART_MAX = 50;

/** One person's name as the RSVP form collects it. */
export class RsvpPersonDto {
  @IsOptional()
  @IsString()
  @MaxLength(NAME_PART_MAX)
  firstName?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(NAME_PART_MAX)
  middleName?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(NAME_PART_MAX)
  lastName?: string | null;
}

export class RsvpDto {
  // Older clients send a single `name`; the current form sends the parts and
  // the server joins them. One of the two is required (checked in the service).
  @IsOptional()
  @IsString()
  name?: string;

  @IsOptional()
  @IsString()
  @MaxLength(NAME_PART_MAX)
  firstName?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(NAME_PART_MAX)
  middleName?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(NAME_PART_MAX)
  lastName?: string | null;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => RsvpPersonDto)
  companionList?: RsvpPersonDto[];

  @IsOptional()
  @IsString()
  side: string;

  @IsString()
  phone: string;

  @IsString()
  email: string;

  @IsBoolean()
  attending: boolean;

  @IsOptional()
  @IsInt()
  @Min(1)
  pax?: number;

  @IsOptional()
  @IsString()
  remark?: string;

  @IsOptional()
  @IsString()
  food?: string;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  guestNameList?: string[];

  @IsOptional()
  @IsInt()
  @Min(1)
  guestGroupId?: number;
}

/** A guest the couple adds themselves on the Manage Guests page. */
export class AddRsvpDto {
  @IsString()
  @MaxLength(NAME_PART_MAX)
  firstName: string;

  @IsOptional()
  @IsString()
  @MaxLength(NAME_PART_MAX)
  middleName?: string | null;

  @IsString()
  @MaxLength(NAME_PART_MAX)
  lastName: string;

  @IsBoolean()
  attending: boolean;

  @IsOptional()
  @IsInt()
  @Min(1)
  pax?: number;

  @IsOptional()
  @IsString()
  @MaxLength(20)
  phone?: string;

  @IsOptional()
  @IsString()
  @MaxLength(255)
  email?: string;
}

export class UpdateRsvpDto {
  @IsOptional()
  @IsString()
  name?: string;

  // The RSVP page edits the name as parts; `name` alone is the older form.
  @IsOptional()
  @IsString()
  @MaxLength(NAME_PART_MAX)
  firstName?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(NAME_PART_MAX)
  middleName?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(NAME_PART_MAX)
  lastName?: string | null;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => RsvpPersonDto)
  companionList?: RsvpPersonDto[];

  @IsOptional()
  @IsString()
  phone?: string;

  @IsOptional()
  @IsString()
  email?: string;

  @IsOptional()
  @IsBoolean()
  attending?: boolean;

  @IsOptional()
  @IsInt()
  @Min(1)
  pax?: number | null;

  @IsOptional()
  @IsString()
  remark?: string | null;

  @IsOptional()
  @IsString()
  food?: string | null;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  guestNameList?: string[] | null;
}
