import { BadRequestException } from '@nestjs/common';
import { InvitationService } from './invitation.service';

// A Sub row carries stale copies of the wedding facts; the original's values
// must win, and lock/plan state must come from the original.
describe('InvitationService — reading a Sub', () => {
  const parent = {
    id: 1,
    uniqueId: 'renamed-slug',
    userId: 42,
    date: new Date('2027-05-01T00:00:00Z'),
    timezone: 'Asia/Manila',
    groomFirstName: 'Juan',
    brideFirstName: 'Maria',
    billingStatus: 'PAID',
    currentPlanCode: 'PREMIUM',
    watermarkEnabled: false,
    placeList: [
      { id: 1, timeList: [{ id: 10, time: null }] },
      { id: 2, timeList: [] },
    ],
    photoList: [],
    _count: { invitationRSVP: 7 },
  };
  const subRow = {
    id: 9,
    uniqueId: 'sub-uid',
    userId: 42,
    date: new Date('2020-01-01T00:00:00Z'),
    timezone: 'UTC',
    groomFirstName: 'stale',
    brideFirstName: 'stale',
    greetingTitle: 'Hello friends',
    isPasswordProtected: true,
    universalPassword: 'secret',
    billingStatus: 'TRIAL',
    currentPlanCode: null,
    watermarkEnabled: true,
    user: { country: 'PH', isAdmin: false },
    placeList: [],
    InvitationDressColor: [],
    photoList: [],
    _count: { invitationRSVP: 0, subList: 0 },
    asSub: {
      id: 5,
      title: 'Friends',
      hiddenPlaceIds: [2],
      hiddenPlaceTimeIds: null,
      invitation: parent,
    },
  };
  const fakePrisma = {
    invitation: { findUnique: jest.fn(), update: jest.fn() },
  };
  let service: InvitationService;

  beforeEach(() => {
    jest.clearAllMocks();
    service = new InvitationService(fakePrisma as any);
  });

  it('findOne(sub) returns the original date, names, places and plan', async () => {
    fakePrisma.invitation.findUnique.mockResolvedValue(subRow);

    const result: any = await service.findOne('sub-uid');

    expect(result.date).toEqual(parent.date);
    expect(result.groomFirstName).toBe('Juan');
    expect(result.timezone).toBe('Asia/Manila');
    expect(result.greetingTitle).toBe('Hello friends');
    expect(result.placeList.map((p: any) => p.id)).toEqual([1]);
    expect(result.sub).toEqual({
      id: 5,
      title: 'Friends',
      parentUniqueId: 'renamed-slug',
      parentInvitationId: 1, // payment for a Sub goes to its wedding
    });
    expect(result.planFeatures.maxSubs).toBe(-1);
    expect(result.watermarkEnabled).toBe(false);
    expect(result.rsvpResponseCount).toBe(7);
    expect(result.subCount).toBe(0);
    expect(result.asSub).toBeUndefined();
    // The password is only for the owner (subs list), never the public read.
    expect(result.universalPassword).toBeUndefined();
    expect(fakePrisma.invitation.update).not.toHaveBeenCalled();
  });

  it('findOne(original) reports no sub and the number of subs', async () => {
    fakePrisma.invitation.findUnique.mockResolvedValue({
      ...parent,
      user: { country: 'PH', isAdmin: false },
      InvitationDressColor: [],
      _count: { invitationRSVP: 7, subList: 2 },
      asSub: null,
    });

    const result: any = await service.findOne('renamed-slug');

    expect(result.sub).toBeNull();
    expect(result.subCount).toBe(2);
  });

  it('assertNotLocked(sub) refuses edits once the original is no longer PREMIUM', async () => {
    fakePrisma.invitation.findUnique.mockResolvedValue({
      ...subRow,
      asSub: {
        ...subRow.asSub,
        invitation: { ...parent, billingStatus: 'TRIAL', currentPlanCode: null },
      },
    });

    await expect(
      (service as any).assertNotLocked('sub-uid'),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('assertNotLocked(sub) allows edits while the original is PREMIUM', async () => {
    fakePrisma.invitation.findUnique.mockResolvedValue(subRow);

    await expect(
      (service as any).assertNotLocked('sub-uid'),
    ).resolves.toBeUndefined();
  });
});
