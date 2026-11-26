import { BadRequestException } from '@nestjs/common';

jest.mock('src/utils/mailjet.util', () => ({
  postRSVPmail: jest.fn().mockResolvedValue({ ok: true }),
}));

import { postRSVPmail } from 'src/utils/mailjet.util';
import { InvitationService } from './invitation.service';

// RSVPs sent through a Sub link belong to the wedding (the original) and
// remember which Sub they came from.
describe('InvitationService — RSVPs from Subs', () => {
  const wedding = {
    id: 1,
    uniqueId: 'orig-uid',
    billingStatus: 'PAID',
    groomFirstName: 'Juan',
    brideFirstName: 'Maria',
    _count: { invitationRSVP: 0 },
  };
  const subRow = {
    id: 9,
    uniqueId: 'sub-uid',
    billingStatus: 'TRIAL',
    groomFirstName: 'stale',
    brideFirstName: 'stale',
    user: { email: 'owner@example.com' },
    _count: { invitationRSVP: 0 },
    asSub: { id: 5, title: 'Friends', invitation: wedding },
  };
  const body = { name: 'Guest', email: 'g@example.com', phone: '1', attending: true, pax: 2 } as any;
  const fakePrisma = {
    invitation: { findUnique: jest.fn(), findFirst: jest.fn() },
    invitationRSVP: { create: jest.fn(), findMany: jest.fn(), deleteMany: jest.fn() },
  };
  let service: InvitationService;

  beforeEach(() => {
    jest.clearAllMocks();
    service = new InvitationService(fakePrisma as any);
  });

  it('stores a Sub RSVP on the wedding with its source', async () => {
    fakePrisma.invitation.findUnique.mockResolvedValue(subRow);

    await service.postRSVP('sub-uid', body);

    expect(fakePrisma.invitationRSVP.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        invitationId: 1,
        subId: 5,
        subTitle: 'Friends',
      }),
    });
    expect(postRSVPmail).toHaveBeenCalledWith(
      'owner@example.com',
      'Juan & Maria',
      expect.objectContaining({
        rsvpDashboardUrl: 'https://sparklit.co/rsvp?uid=orig-uid',
      }),
    );
  });

  it('applies the trial limit to the whole wedding', async () => {
    fakePrisma.invitation.findUnique.mockResolvedValue({
      ...subRow,
      asSub: {
        ...subRow.asSub,
        invitation: { ...wedding, billingStatus: 'TRIAL', _count: { invitationRSVP: 5 } },
      },
    });

    await expect(service.postRSVP('sub-uid', body)).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(fakePrisma.invitationRSVP.create).not.toHaveBeenCalled();
  });

  it('original RSVPs have no source', async () => {
    fakePrisma.invitation.findUnique.mockResolvedValue({
      ...wedding,
      user: { email: 'owner@example.com' },
      asSub: null,
    });

    await service.postRSVP('orig-uid', body);

    expect(fakePrisma.invitationRSVP.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ invitationId: 1, subId: null, subTitle: null }),
    });
  });

  it('lists the wedding RSVPs with the current Sub title, falling back to the snapshot', async () => {
    fakePrisma.invitation.findFirst.mockResolvedValue({ id: 9, asSub: { invitationId: 1 } });
    fakePrisma.invitationRSVP.findMany.mockResolvedValue([
      { id: 1, subId: 5, subTitle: 'Old name', sub: { title: 'Friends' }, guestNameList: null },
      { id: 2, subId: null, subTitle: 'Deleted group', sub: null, guestNameList: null },
      { id: 3, subId: null, subTitle: null, sub: null, guestNameList: null },
    ]);

    const list: any[] = await service.getRSVPlist('sub-uid', 42);

    expect(fakePrisma.invitationRSVP.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { invitationId: 1 } }),
    );
    expect(list.map((r) => r.subTitle)).toEqual(['Friends', 'Deleted group', null]);
    expect(list[0]).not.toHaveProperty('sub');
  });

  it('deleting an RSVP through a Sub uid targets the wedding', async () => {
    fakePrisma.invitation.findFirst.mockResolvedValue({ id: 9, asSub: { invitationId: 1 } });
    fakePrisma.invitationRSVP.deleteMany.mockResolvedValue({ count: 1 });

    await service.deleteRSVP('sub-uid', 77, 42);

    expect(fakePrisma.invitationRSVP.deleteMany).toHaveBeenCalledWith({
      where: { id: 77, invitationId: 1 },
    });
  });
});
