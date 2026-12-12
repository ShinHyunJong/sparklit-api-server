jest.mock('src/utils/mailjet.util', () => ({
  postRSVPmail: jest.fn().mockResolvedValue({ ok: true }),
}));

import { InvitationService } from './invitation.service';

// Seats belong to people of an RSVP (personIndex). When the couple edits the
// response, seats of people who are gone are freed before the row is saved.
describe('InvitationService — updateRSVP keeps seats in step', () => {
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
  };
  const seats = fakePrisma.invitationSeatAssignment;
  let service: InvitationService;

  beforeEach(() => {
    jest.resetAllMocks();
    fakePrisma.invitation.findFirst.mockResolvedValue({ id: 1, asSub: null });
    fakePrisma.invitationRSVP.findFirst.mockResolvedValue({
      id: 7,
      name: 'Maria Santos',
      attending: true,
      pax: 2,
      companionList: null,
      guestNameList: JSON.stringify(['Juan Santos']),
    });
    fakePrisma.invitationRSVP.updateMany.mockResolvedValue({ count: 1 });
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
      fakePrisma.invitationRSVP.updateMany.mock.invocationCallOrder[0],
    );
  });

  it('editing only the phone leaves seats alone', async () => {
    await service.updateRSVP('orig-uid', 7, 42, { phone: '0917' } as any);

    expect(seats.findMany).not.toHaveBeenCalled();
    expect(fakePrisma.invitationRSVP.updateMany).toHaveBeenCalled();
  });

  it('an older client replacing the companion text moves seats by name', async () => {
    fakePrisma.invitationRSVP.findFirst.mockResolvedValue({
      id: 7,
      name: 'Maria Santos',
      attending: true,
      pax: 3,
      companionList: [
        { firstName: 'Juan', middleName: null, lastName: 'Santos' },
        { firstName: 'Lola', middleName: null, lastName: 'Cruz' },
      ],
      guestNameList: JSON.stringify(['Juan Santos', 'Lola Cruz']),
    });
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
