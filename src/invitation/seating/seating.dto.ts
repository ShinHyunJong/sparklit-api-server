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
  ValidateIf,
  ValidateNested,
} from 'class-validator';

export const TABLE_SHAPES = ['round', 'long', 'square'] as const;
export type TableShape = (typeof TABLE_SHAPES)[number];

/** Things on the floor plan nobody sits at: stored as a table with 0 seats. */
export const FIXTURE_SHAPES = ['entrance', 'stage'] as const;
export type FixtureShape = (typeof FIXTURE_SHAPES)[number];
export const isFixture = (shape: string): shape is FixtureShape =>
  (FIXTURE_SHAPES as readonly string[]).includes(shape);

export const TABLE_CAPACITY_MAX = 100;
/** How far from the floor plan's origin a table may sit, in drawing units. */
export const TABLE_POSITION_MAX = 100000;

export class CreateSeatingTableDto {
  @IsString()
  @MaxLength(100)
  name: string;

  @IsIn([...TABLE_SHAPES, ...FIXTURE_SHAPES])
  shape: TableShape | FixtureShape;

  // Ignored for a fixture, which has no seats.
  @ValidateIf((body: CreateSeatingTableDto) => !isFixture(body.shape))
  @IsInt()
  @Min(1)
  @Max(TABLE_CAPACITY_MAX)
  capacity?: number;

  @IsOptional()
  @IsInt()
  @Min(-TABLE_POSITION_MAX)
  @Max(TABLE_POSITION_MAX)
  posX?: number;

  @IsOptional()
  @IsInt()
  @Min(-TABLE_POSITION_MAX)
  @Max(TABLE_POSITION_MAX)
  posY?: number;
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

  /** Degrees clockwise. Omitted = the direction stays as it is. */
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(359)
  rotation?: number;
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
