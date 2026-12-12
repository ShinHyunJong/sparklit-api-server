import { BadRequestException, NotFoundException } from '@nestjs/common';

jest.mock('src/utils/mailjet.util', () => ({
  postRSVPmail: jest.fn().mockResolvedValue({ ok: true }),
}));

import { postRSVPmail } from 'src/utils/mailjet.util';
import { InvitationService } from './invitation.service';

// The couple adds a guest themselves on the Manage Guests page. It is stored
// as an RSVP row of the wedding, without the notification mail a guest's own
// reply sends.
describe('InvitationService — addRSVP (added by the couple)', () => {
  const fakePrisma = {
    invitation: { findUnique: jest.fn(), findFirst: jest.fn() },
    invitationRSVP: { create: jest.fn() },
  };
  let service: InvitationService;
  const created = () => fakePrisma.invitationRSVP.create.mock.calls[0][0].data;
  const guest = { firstName: ' Ana ', lastName: 'Reyes', attending: true };

  beforeEach(() => {
    jest.resetAllMocks();
    fakePrisma.invitation.findFirst.mockResolvedValue({ id: 1, asSub: null });
    fakePrisma.invitation.findUnique.mockResolvedValue({
      billingStatus: 'PAID',
      _count: { invitationRSVP: 40 },
    });
    fakePrisma.invitationRSVP.create.mockImplementation(({ data }) => ({
      id: 9,
      ...data,
    }));
    service = new InvitationService(fakePrisma as any);
  });

  it('stores the guest as a response of the wedding, without a mail', async () => {
    const row = await service.addRSVP('orig-uid', 5, {
      ...guest,
      middleName: '',
      pax: 3,
      phone: '0917',
    } as any);

    expect(fakePrisma.invitation.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { uniqueId: 'orig-uid', userId: 5 } }),
    );
    expect(created()).toEqual(
      expect.objectContaining({
        invitationId: 1,
        subId: null,
        firstName: 'Ana',
        middleName: null,
        lastName: 'Reyes',
        name: 'Ana Reyes',
        attending: true,
        pax: 3,
        phone: '0917',
        email: null,
      }),
    );
    expect(postRSVPmail).not.toHaveBeenCalled();
    expect(row).toEqual(expect.objectContaining({ id: 9, name: 'Ana Reyes' }));
  });

  it('counts one person when pax is not given', async () => {
    await service.addRSVP('orig-uid', 5, guest as any);
    expect(created().pax).toBe(1);
  });

  it('adds to the wedding when the uid is a group invitation', async () => {
    fakePrisma.invitation.findFirst.mockResolvedValue({
      id: 2,
      asSub: { invitationId: 1 },
    });
    await service.addRSVP('sub-uid', 5, guest as any);
    expect(created().invitationId).toBe(1);
  });

  it('rejects a guest without a name', async () => {
    await expect(
      service.addRSVP('orig-uid', 5, {
        firstName: ' ',
        attending: true,
      } as any),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(fakePrisma.invitationRSVP.create).not.toHaveBeenCalled();
  });

  it("rejects someone else's invitation", async () => {
    fakePrisma.invitation.findFirst.mockResolvedValue(null);
    await expect(
      service.addRSVP('orig-uid', 6, guest as any),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(fakePrisma.invitationRSVP.create).not.toHaveBeenCalled();
  });

  it('keeps the 5-response limit of an unpaid invitation', async () => {
    fakePrisma.invitation.findUnique.mockResolvedValue({
      billingStatus: 'TRIAL',
      _count: { invitationRSVP: 5 },
    });
    await expect(
      service.addRSVP('orig-uid', 5, guest as any),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(fakePrisma.invitationRSVP.create).not.toHaveBeenCalled();
  });
});
