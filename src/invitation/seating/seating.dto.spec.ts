import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { CreateSeatingTableDto, MoveSeatingTablesDto } from './seating.dto';

const errorsOf = async (cls: new () => object, body: object) =>
  (
    await validate(plainToInstance(cls, body), {
      whitelist: true,
      forbidNonWhitelisted: true,
    })
  ).map((e) => e.property);

describe('seating DTOs', () => {
  it('a table needs its number of seats', async () => {
    const table = { name: 'Table 1', shape: 'round' };
    expect(await errorsOf(CreateSeatingTableDto, table)).toEqual(['capacity']);
    expect(
      await errorsOf(CreateSeatingTableDto, { ...table, capacity: 0 }),
    ).toEqual(['capacity']);
    expect(
      await errorsOf(CreateSeatingTableDto, { ...table, capacity: 8 }),
    ).toEqual([]);
  });

  it('a stage or an entrance needs none', async () => {
    for (const shape of ['stage', 'entrance']) {
      expect(
        await errorsOf(CreateSeatingTableDto, {
          name: shape,
          shape,
          posX: 0,
          posY: -140,
        }),
      ).toEqual([]);
    }
  });

  it('a direction is 0 to 359 degrees, and optional', async () => {
    const move = (rotation?: number) => ({
      positions: [
        { id: 1, posX: 0, posY: 0, ...(rotation != null && { rotation }) },
      ],
    });
    expect(await errorsOf(MoveSeatingTablesDto, move())).toEqual([]);
    expect(await errorsOf(MoveSeatingTablesDto, move(315))).toEqual([]);
    expect(await errorsOf(MoveSeatingTablesDto, move(360))).toEqual([
      'positions',
    ]);
  });
});
