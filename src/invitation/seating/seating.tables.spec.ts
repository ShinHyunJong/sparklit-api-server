import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { SeatingService } from './seating.service';

const fakePrisma: any = {
  invitation: { findFirst: jest.fn() },
  invitationSeatingTable: {
    findFirst: jest.fn(),
    findMany: jest.fn(),
    create: jest.fn(),
    update: jest.fn(),
    delete: jest.fn(),
    aggregate: jest.fn(),
  },
  invitationSeatAssignment: { findMany: jest.fn(), deleteMany: jest.fn() },
  $transaction: jest.fn((arg) =>
    typeof arg === 'function' ? arg(fakePrisma) : Promise.all(arg),
  ),
};
const paid = {
  id: 1,
  billingStatus: 'PAID',
  user: { isAdmin: false },
  asSub: null,
};
const body = { name: 'Table 1', shape: 'round' as const, capacity: 8 };

describe('SeatingService tables', () => {
  let service: SeatingService;

  beforeEach(() => {
    jest.clearAllMocks();
    service = new SeatingService(fakePrisma);
    fakePrisma.invitation.findFirst.mockResolvedValue(paid);
    fakePrisma.invitationSeatingTable.aggregate.mockResolvedValue({
      _max: { order: null },
    });
    fakePrisma.invitationSeatingTable.create.mockResolvedValue({ id: 1 });
    fakePrisma.invitationSeatingTable.findFirst.mockResolvedValue({
      id: 4,
      invitationId: 1,
      capacity: 10,
    });
    fakePrisma.invitationSeatAssignment.findMany.mockResolvedValue([]);
  });

  it("rejects someone else's invitation", async () => {
    fakePrisma.invitation.findFirst.mockResolvedValue(null);
    await expect(service.createTable('u', 2, body)).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('locked on an unpaid wedding', async () => {
    fakePrisma.invitation.findFirst.mockResolvedValue({
      ...paid,
      billingStatus: 'TRIAL',
    });
    await expect(service.createTable('u', 1, body)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(fakePrisma.invitationSeatingTable.create).not.toHaveBeenCalled();
  });

  it('an admin may use it unpaid', async () => {
    fakePrisma.invitation.findFirst.mockResolvedValue({
      ...paid,
      billingStatus: 'TRIAL',
      user: { isAdmin: true },
    });
    await service.createTable('u', 1, body);
    expect(fakePrisma.invitationSeatingTable.create).toHaveBeenCalled();
  });

  it("a copy's uid lands on its wedding", async () => {
    fakePrisma.invitation.findFirst.mockResolvedValue({
      ...paid,
      id: 2,
      billingStatus: 'TRIAL',
      asSub: { invitationId: 7, invitation: { billingStatus: 'PAID' } },
    });
    await service.createTable('u', 1, body);
    expect(
      fakePrisma.invitationSeatingTable.create.mock.calls[0][0].data
        .invitationId,
    ).toBe(7);
  });

  it('trims the name and appends to the end', async () => {
    fakePrisma.invitationSeatingTable.aggregate.mockResolvedValue({
      _max: { order: 4 },
    });
    await service.createTable('u', 1, {
      name: '  Table 3 ',
      shape: 'long',
      capacity: 8,
    });
    expect(
      fakePrisma.invitationSeatingTable.create.mock.calls[0][0].data,
    ).toEqual({
      invitationId: 1,
      name: 'Table 3',
      shape: 'long',
      capacity: 8,
      order: 5,
    });
  });

  it('a blank name is refused', async () => {
    await expect(
      service.createTable('u', 1, { ...body, name: '   ' }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('shrinking below a seated guest is refused', async () => {
    fakePrisma.invitationSeatAssignment.findMany.mockResolvedValue([
      { seatNumber: 9, rsvpId: 3 },
    ]);
    const err: any = await service
      .updateTable('u', 1, 4, { capacity: 8 })
      .catch((e) => e);
    expect(err).toBeInstanceOf(BadRequestException);
    expect(err.message).toContain('seats 9+');
    expect(fakePrisma.invitationSeatingTable.update).not.toHaveBeenCalled();
  });

  it('shrinking past a legacy row drops the row', async () => {
    fakePrisma.invitationSeatAssignment.findMany.mockResolvedValue([
      { id: 5, seatNumber: 9, rsvpId: null },
    ]);
    await service.updateTable('u', 1, 4, { capacity: 8 });
    expect(fakePrisma.invitationSeatAssignment.deleteMany).toHaveBeenCalled();
    expect(fakePrisma.invitationSeatingTable.update).toHaveBeenCalled();
  });

  it("reorder needs exactly the wedding's tables", async () => {
    fakePrisma.invitationSeatingTable.findMany.mockResolvedValue([
      { id: 1 },
      { id: 2 },
      { id: 3 },
    ]);
    await expect(service.orderTables('u', 1, [1, 2])).rejects.toBeInstanceOf(
      BadRequestException,
    );
    await service.orderTables('u', 1, [3, 1, 2]);
    const calls = fakePrisma.invitationSeatingTable.update.mock.calls.map(
      (c) => ({ id: c[0].where.id, order: c[0].data.order }),
    );
    expect(calls).toEqual([
      { id: 3, order: 0 },
      { id: 1, order: 1 },
      { id: 2, order: 2 },
    ]);
  });

  it("moving saves each table's position, for the wedding's tables only", async () => {
    fakePrisma.invitationSeatingTable.findMany.mockResolvedValue([
      { id: 1 },
      { id: 2 },
    ]);
    await expect(
      service.moveTables('u', 1, [
        { id: 1, posX: 10, posY: -20 },
        { id: 2, posX: 0, posY: 0 },
      ]),
    ).resolves.toEqual({ moved: 2 });
    expect(
      fakePrisma.invitationSeatingTable.findMany.mock.calls[0][0].where,
    ).toEqual({ invitationId: expect.any(Number), id: { in: [1, 2] } });
    expect(
      fakePrisma.invitationSeatingTable.update.mock.calls.map((c) => c[0]),
    ).toEqual([
      { where: { id: 1 }, data: { posX: 10, posY: -20 } },
      { where: { id: 2 }, data: { posX: 0, posY: 0 } },
    ]);
  });

  it("moving another wedding's table, or one table twice, saves nothing", async () => {
    fakePrisma.invitationSeatingTable.findMany.mockResolvedValue([{ id: 1 }]);
    await expect(
      service.moveTables('u', 1, [
        { id: 1, posX: 1, posY: 1 },
        { id: 99, posX: 1, posY: 1 },
      ]),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      service.moveTables('u', 1, [
        { id: 1, posX: 1, posY: 1 },
        { id: 1, posX: 2, posY: 2 },
      ]),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(fakePrisma.invitationSeatingTable.update).not.toHaveBeenCalled();
  });

  it("deleting another wedding's table is a 404", async () => {
    fakePrisma.invitationSeatingTable.findFirst.mockResolvedValue(null);
    await expect(service.deleteTable('u', 1, 99)).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('a stage is stored without seats, where it was put', async () => {
    await service.createTable('u', 1, {
      name: 'Stage',
      shape: 'stage',
      capacity: 8,
      posX: 120,
      posY: -140,
    });
    expect(fakePrisma.invitationSeatingTable.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        name: 'Stage',
        shape: 'stage',
        capacity: 0,
        posX: 120,
        posY: -140,
      }),
    });
  });

  it('a stage cannot be given seats later', async () => {
    fakePrisma.invitationSeatingTable.findFirst.mockResolvedValue({
      id: 4,
      invitationId: 1,
      shape: 'stage',
      capacity: 0,
    });
    await expect(
      service.updateTable('u', 1, 4, { capacity: 5 }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      service.updateTable('u', 1, 4, { shape: 'round' }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(fakePrisma.invitationSeatingTable.update).not.toHaveBeenCalled();
  });

  it('saves the direction when given, and leaves it alone otherwise', async () => {
    fakePrisma.invitationSeatingTable.findMany.mockResolvedValue([
      { id: 4 },
      { id: 5 },
    ]);
    await service.moveTables('u', 1, [
      { id: 4, posX: 1, posY: 2, rotation: 45 },
      { id: 5, posX: 3, posY: 4 },
    ]);
    expect(fakePrisma.invitationSeatingTable.update).toHaveBeenCalledWith({
      where: { id: 4 },
      data: { posX: 1, posY: 2, rotation: 45 },
    });
    expect(fakePrisma.invitationSeatingTable.update).toHaveBeenCalledWith({
      where: { id: 5 },
      data: { posX: 3, posY: 4 },
    });
  });
});
