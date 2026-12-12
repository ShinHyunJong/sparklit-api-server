import {
  IsArray,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

export const TABLE_SHAPES = ['round', 'long', 'square'] as const;
export type TableShape = (typeof TABLE_SHAPES)[number];

export const TABLE_CAPACITY_MAX = 20;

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
