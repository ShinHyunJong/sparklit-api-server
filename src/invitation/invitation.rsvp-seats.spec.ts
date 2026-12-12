jest.mock('src/utils/mailjet.util', () => ({
  postRSVPmail: jest.fn().mockResolvedValue({ ok: true }),
}));

import { InvitationService } from './invitation.service';

// Seats belong to people of an RSVP (personIndex). When the couple edits the
// response, seats of people who are gone are freed in the same transaction
// as the row update, so both commit or roll back together.
describe('InvitationService — updateRSVP keeps seats in step', () => {
  // The transaction client is a separate object, so the tests can tell which
  // writes ran inside the transaction.
  const tx = {
    invitationRSVP: {
      findFirst: jest.fn(),
      updateMany: jest.fn(),
    },
    invitationSeatAssignment: {
      findMany: jest.fn(),
      deleteMany: jest.fn(),
      updateMany: jest.fn(),
    },
  };
  const fakePrisma = {
    invitation: { findFirst: jest.fn() },
    invitationRSVP: {
      findFirst: jest.fn(),
      findUnique: jest.fn(),
      updateMany: jest.fn(),
    },
    invitationGuestGroup: { updateMany: jest.fn() },
    invitationSeatAssignment: {
      findMany: jest.fn(),
      deleteMany: jest.fn(),
      updateMany: jest.fn(),
    },
    $transaction: jest.fn(),
  };
  const seats = tx.invitationSeatAssignment;
  const rsvpRow = {
    id: 7,
    name: 'Maria Santos',
    attending: true,
    pax: 2,
    companionList: null,
    guestNameList: JSON.stringify(['Juan Santos']),
  };
  let service: InvitationService;

  beforeEach(() => {
    jest.resetAllMocks();
    fakePrisma.$transaction.mockImplementation((fn) => fn(tx));
    fakePrisma.invitation.findFirst.mockResolvedValue({ id: 1, asSub: null });
    fakePrisma.invitationRSVP.findFirst.mockResolvedValue(rsvpRow);
    tx.invitationRSVP.findFirst.mockResolvedValue(rsvpRow);
    tx.invitationRSVP.updateMany.mockResolvedValue({ count: 1 });
    fakePrisma.invitationRSVP.findUnique.mockResolvedValue({
      id: 7,
      guestNameList: null,
    });
    seats.findMany.mockResolvedValue([{ personIndex: 0 }, { personIndex: 1 }]);
    service = new InvitationService(fakePrisma as any);
  });

  it("declining clears the response's seats", async () => {
    await service.updateRSVP('orig-uid', 7, 42, { attending: false } as any);

    expect(seats.deleteMany).toHaveBeenCalledWith({
      where: { rsvpId: 7, personIndex: { in: [0, 1] } },
    });
    expect(seats.deleteMany.mock.invocationCallOrder[0]).toBeLessThan(
      tx.invitationRSVP.updateMany.mock.invocationCallOrder[0],
    );
  });

  it('a decline frees seats and saves the row in one transaction', async () => {
    await service.updateRSVP('orig-uid', 7, 42, { attending: false } as any);

    expect(fakePrisma.$transaction).toHaveBeenCalledTimes(1);
    expect(seats.deleteMany).toHaveBeenCalled();
    expect(tx.invitationRSVP.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 7, invitationId: 1 },
        data: expect.objectContaining({ attending: false }),
      }),
    );
    expect(
      fakePrisma.invitationSeatAssignment.deleteMany,
    ).not.toHaveBeenCalled();
    expect(fakePrisma.invitationRSVP.updateMany).not.toHaveBeenCalled();
  });

  it('a failed row update fails the whole edit', async () => {
    tx.invitationRSVP.updateMany.mockRejectedValue(new Error('write failed'));

    await expect(
      service.updateRSVP('orig-uid', 7, 42, { attending: false } as any),
    ).rejects.toThrow('write failed');
  });

  it("clearing the companions frees the companion's seat, not the responder's", async () => {
    // Seats at personIndex 0 (Maria) and 1 (Juan Santos); pax stays 2.
    await service.updateRSVP('orig-uid', 7, 42, { companionList: [] } as any);

    expect(seats.deleteMany).toHaveBeenCalledTimes(1);
    expect(seats.deleteMany).toHaveBeenCalledWith({
      where: { rsvpId: 7, personIndex: { in: [1] } },
    });
    expect(seats.updateMany).not.toHaveBeenCalled();
  });

  it('editing only the phone leaves seats alone', async () => {
    await service.updateRSVP('orig-uid', 7, 42, { phone: '0917' } as any);

    expect(seats.findMany).not.toHaveBeenCalled();
    expect(tx.invitationRSVP.updateMany).toHaveBeenCalled();
  });

  it('an older client replacing the companion text moves seats by name', async () => {
    const twoCompanions = {
      id: 7,
      name: 'Maria Santos',
      attending: true,
      pax: 3,
      companionList: [
        { firstName: 'Juan', middleName: null, lastName: 'Santos' },
        { firstName: 'Lola', middleName: null, lastName: 'Cruz' },
      ],
      guestNameList: JSON.stringify(['Juan Santos', 'Lola Cruz']),
    };
    fakePrisma.invitationRSVP.findFirst.mockResolvedValue(twoCompanions);
    tx.invitationRSVP.findFirst.mockResolvedValue(twoCompanions);
    seats.findMany.mockResolvedValue([{ personIndex: 1 }, { personIndex: 2 }]);

    // The structured list is dropped, so the new text is what counts.
    await service.updateRSVP('orig-uid', 7, 42, {
      guestNameList: ['Lola Cruz'],
    } as any);

    expect(seats.deleteMany).toHaveBeenCalledWith({
      where: { rsvpId: 7, personIndex: { in: [1] } },
    });
    expect(seats.updateMany).toHaveBeenCalledWith({
      where: { rsvpId: 7, personIndex: 2 },
      data: { personIndex: 1 },
    });
  });
});
