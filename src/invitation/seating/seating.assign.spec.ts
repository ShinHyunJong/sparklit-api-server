import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { SeatingService } from './seating.service';

let mine: any = null;
let occupant: any = null;

const fakePrisma: any = {
  invitation: { findFirst: jest.fn() },
  invitationSeatingTable: { findFirst: jest.fn(), findMany: jest.fn() },
  invitationRSVP: { findFirst: jest.fn() },
  invitationSeatAssignment: {
    findFirst: jest.fn(({ where }) =>
      Promise.resolve(
        where.rsvpId !== undefined
          ? mine
          : where.seatingTableId !== undefined
            ? occupant
            : null,
      ),
    ),
    findMany: jest.fn(),
    create: jest.fn(),
    deleteMany: jest.fn().mockResolvedValue({ count: 1 }),
  },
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
const attending = (extra: object = {}) => ({
  id: 10,
  attending: true,
  pax: 2,
  companionList: null,
  guestNameList: null,
  ...extra,
});

describe('SeatingService assign', () => {
  let service: SeatingService;
  const assignment = fakePrisma.invitationSeatAssignment;

  beforeEach(() => {
    jest.clearAllMocks();
    mine = null;
    occupant = null;
    service = new SeatingService(fakePrisma);
    fakePrisma.invitation.findFirst.mockResolvedValue(paid);
    fakePrisma.invitationSeatingTable.findFirst.mockResolvedValue({
      id: 2,
      capacity: 4,
    });
    fakePrisma.invitationRSVP.findFirst.mockResolvedValue(attending());
    assignment.deleteMany.mockResolvedValue({ count: 1 });
  });

  it('list: locked wedding reads nothing', async () => {
    fakePrisma.invitation.findFirst.mockResolvedValue({
      ...paid,
      billingStatus: 'TRIAL',
    });
    await expect(service.list('u', 1)).resolves.toEqual({
      allowed: false,
      tables: [],
    });
    expect(fakePrisma.invitationSeatingTable.findMany).not.toHaveBeenCalled();
  });

  it('list: hides declined, out-of-range and legacy rows', async () => {
    fakePrisma.invitationSeatingTable.findMany.mockResolvedValue([
      {
        id: 2,
        name: 'T',
        shape: 'round',
        capacity: 4,
        order: 0,
        InvitationSeatAssignment: [
          {
            seatNumber: 3,
            rsvpId: 11,
            personIndex: 0,
            InvitationRSVP: { ...attending(), attending: false },
          },
          {
            seatNumber: 2,
            rsvpId: 12,
            personIndex: 3,
            InvitationRSVP: attending(),
          },
          {
            seatNumber: 6,
            rsvpId: 10,
            personIndex: 0,
            InvitationRSVP: attending(),
          },
          {
            seatNumber: 4,
            rsvpId: null,
            personIndex: null,
            InvitationRSVP: null,
          },
          {
            seatNumber: 2,
            rsvpId: 10,
            personIndex: -1,
            InvitationRSVP: attending(),
          },
          {
            seatNumber: 1,
            rsvpId: 10,
            personIndex: 0,
            InvitationRSVP: attending(),
          },
        ],
      },
    ]);
    const result = await service.list('u', 1);
    expect(result.allowed).toBe(true);
    expect(result.tables[0].seats).toEqual([
      { seatNumber: 1, rsvpId: 10, personIndex: 0 },
    ]);
  });

  it('assign: empty seat', async () => {
    await service.assign('u', 1, 2, {
      rsvpId: 10,
      personIndex: 1,
      seatNumber: 3,
    });
    expect(assignment.create).toHaveBeenCalledTimes(1);
    expect(assignment.create.mock.calls[0][0].data).toEqual({
      seatingTableId: 2,
      seatNumber: 3,
      rsvpId: 10,
      personIndex: 1,
    });
  });

  it('assign: moving deletes the old seat first', async () => {
    mine = { id: 50, seatingTableId: 1, seatNumber: 2 };
    await service.assign('u', 1, 2, {
      rsvpId: 10,
      personIndex: 1,
      seatNumber: 3,
    });
    expect(assignment.deleteMany).toHaveBeenCalledWith({ where: { id: 50 } });
    expect(assignment.deleteMany.mock.invocationCallOrder[0]).toBeLessThan(
      assignment.create.mock.invocationCallOrder[0],
    );
  });

  it('assign: seated guest onto a taken seat swaps', async () => {
    mine = { id: 50, seatingTableId: 1, seatNumber: 2 };
    occupant = {
      id: 60,
      rsvpId: 11,
      personIndex: 0,
      InvitationRSVP: attending(),
    };
    await service.assign('u', 1, 2, {
      rsvpId: 10,
      personIndex: 1,
      seatNumber: 3,
    });
    expect(assignment.create).toHaveBeenCalledTimes(2);
    expect(assignment.create.mock.calls[0][0].data).toEqual({
      seatingTableId: 2,
      seatNumber: 3,
      rsvpId: 10,
      personIndex: 1,
    });
    expect(assignment.create.mock.calls[1][0].data).toEqual({
      seatingTableId: 1,
      seatNumber: 2,
      rsvpId: 11,
      personIndex: 0,
    });
  });

  it('assign: unseated guest onto a taken seat bumps the other out', async () => {
    occupant = { id: 60, rsvpId: 11, personIndex: 0 };
    await service.assign('u', 1, 2, {
      rsvpId: 10,
      personIndex: 1,
      seatNumber: 3,
    });
    expect(assignment.create).toHaveBeenCalledTimes(1);
    expect(assignment.deleteMany).toHaveBeenCalledWith({ where: { id: 60 } });
  });

  it('assign: a legacy row in the seat is dropped', async () => {
    mine = { id: 50, seatingTableId: 1, seatNumber: 2 };
    occupant = { id: 61, rsvpId: null, personIndex: null };
    await service.assign('u', 1, 2, {
      rsvpId: 10,
      personIndex: 1,
      seatNumber: 3,
    });
    expect(assignment.create).toHaveBeenCalledTimes(1);
    expect(assignment.deleteMany).toHaveBeenCalledWith({ where: { id: 61 } });
  });

  it("assign: a declined guest's leftover seat is dropped, not swapped", async () => {
    mine = { id: 50, seatingTableId: 1, seatNumber: 2 };
    occupant = {
      id: 62,
      rsvpId: 11,
      personIndex: 0,
      InvitationRSVP: attending({ attending: false }),
    };
    await service.assign('u', 1, 2, {
      rsvpId: 10,
      personIndex: 1,
      seatNumber: 3,
    });
    expect(assignment.deleteMany).toHaveBeenCalledWith({ where: { id: 62 } });
    expect(assignment.create).toHaveBeenCalledTimes(1);
    expect(assignment.create.mock.calls[0][0].data).toEqual({
      seatingTableId: 2,
      seatNumber: 3,
      rsvpId: 10,
      personIndex: 1,
    });
  });

  it('assign: a row removed a moment ago is a 409', async () => {
    mine = { id: 50, seatingTableId: 1, seatNumber: 2 };
    assignment.deleteMany.mockResolvedValueOnce({ count: 0 });
    await expect(
      service.assign('u', 1, 2, { rsvpId: 10, personIndex: 1, seatNumber: 3 }),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(assignment.create).not.toHaveBeenCalled();
  });

  it('assign: same seat again is a no-op', async () => {
    mine = { id: 50, seatingTableId: 2, seatNumber: 3 };
    occupant = mine;
    await expect(
      service.assign('u', 1, 2, { rsvpId: 10, personIndex: 1, seatNumber: 3 }),
    ).resolves.toEqual({ assigned: true });
    expect(assignment.create).not.toHaveBeenCalled();
    expect(assignment.deleteMany).not.toHaveBeenCalled();
  });

  it('assign: seat past capacity', async () => {
    await expect(
      service.assign('u', 1, 2, { rsvpId: 10, personIndex: 0, seatNumber: 5 }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it("assign: another wedding's table", async () => {
    fakePrisma.invitationSeatingTable.findFirst.mockResolvedValue(null);
    await expect(
      service.assign('u', 1, 2, { rsvpId: 10, personIndex: 0, seatNumber: 1 }),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('assign: declined guest', async () => {
    fakePrisma.invitationRSVP.findFirst.mockResolvedValue(
      attending({ attending: false }),
    );
    await expect(
      service.assign('u', 1, 2, { rsvpId: 10, personIndex: 0, seatNumber: 1 }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('assign: companion index past pax', async () => {
    await expect(
      service.assign('u', 1, 2, { rsvpId: 10, personIndex: 2, seatNumber: 1 }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it("assign: another wedding's RSVP", async () => {
    fakePrisma.invitationRSVP.findFirst.mockResolvedValue(null);
    await expect(
      service.assign('u', 1, 2, { rsvpId: 10, personIndex: 0, seatNumber: 1 }),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('assign: locked wedding is a 403', async () => {
    fakePrisma.invitation.findFirst.mockResolvedValue({
      ...paid,
      billingStatus: 'TRIAL',
    });
    await expect(
      service.assign('u', 1, 2, { rsvpId: 10, personIndex: 0, seatNumber: 1 }),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('assign: a seat taken a moment ago is a 409', async () => {
    assignment.create.mockRejectedValueOnce(
      Object.assign(new Error('dup'), { code: 'P2002' }),
    );
    await expect(
      service.assign('u', 1, 2, { rsvpId: 10, personIndex: 0, seatNumber: 1 }),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it("unassign: removes that person's seat", async () => {
    await expect(service.unassign('u', 1, 10, 1)).resolves.toEqual({
      unassigned: true,
    });
    expect(assignment.deleteMany).toHaveBeenCalledWith({
      where: { rsvpId: 10, personIndex: 1 },
    });
  });
});
