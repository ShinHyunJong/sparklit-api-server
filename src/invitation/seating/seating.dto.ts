import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';

export const TABLE_SHAPES = ['round', 'long', 'square'] as const;
export type TableShape = (typeof TABLE_SHAPES)[number];

export const TABLE_CAPACITY_MAX = 100;

export class CreateSeatingTableDto {
  @IsString()
  @MaxLength(100)
  name: string;

  @IsIn(TABLE_SHAPES)
  shape: TableShape;

  @IsInt()
  @Min(1)
  @Max(TABLE_CAPACITY_MAX)
  capacity: number;
}

export class UpdateSeatingTableDto {
  @IsOptional()
  @IsString()
  @MaxLength(100)
  name?: string;

  @IsOptional()
  @IsIn(TABLE_SHAPES)
  shape?: TableShape;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(TABLE_CAPACITY_MAX)
  capacity?: number;
}

export class OrderSeatingTablesDto {
  @IsArray()
  @IsInt({ each: true })
  ids: number[];
}

/** How far from the floor plan's origin a table may sit, in drawing units. */
export const TABLE_POSITION_MAX = 100000;
/** More than any wedding has tables; bounds one request's work. */
export const TABLE_POSITIONS_MAX = 500;

export class SeatingTablePositionDto {
  @IsInt()
  id: number;

  @IsInt()
  @Min(-TABLE_POSITION_MAX)
  @Max(TABLE_POSITION_MAX)
  posX: number;

  @IsInt()
  @Min(-TABLE_POSITION_MAX)
  @Max(TABLE_POSITION_MAX)
  posY: number;
}

export class MoveSeatingTablesDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(TABLE_POSITIONS_MAX)
  @ValidateNested({ each: true })
  @Type(() => SeatingTablePositionDto)
  positions: SeatingTablePositionDto[];
}

export class AssignSeatDto {
  @IsInt()
  rsvpId: number;

  @IsInt()
  @Min(0)
  personIndex: number;

  @IsInt()
  @Min(1)
  seatNumber: number;
}
