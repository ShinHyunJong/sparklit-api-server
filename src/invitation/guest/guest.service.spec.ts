import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { GuestService } from './guest.service';

describe('GuestService', () => {
  const premium = {
    id: 1,
    billingStatus: 'PAID',
    currentPlanCode: 'PREMIUM',
    user: { isAdmin: false },
    asSub: null,
  };
  const guestRow = (extra: any = {}) => ({
    id: 10,
    invitationId: 1,
    firstName: 'Maria',
    middleName: null,
    lastName: 'Santos',
    side: 'bride',
    memo: null,
    linkedRsvpId: null,
    linkedAs: null,
    linkedCompanionIndex: null,
    ...extra,
  });
  const rsvpRow = (extra: any = {}) => ({
    id: 100,
    name: 'Maria Santos',
    firstName: 'Maria',
    middleName: null,
    lastName: 'Santos',
    guestNameList: null,
    companionList: null,
    attending: true,
    subTitle: null,
    createdAt: new Date('2026-12-01T00:00:00Z'),
    ...extra,
  });

  const fakePrisma = {
    invitation: { findFirst: jest.fn() },
    invitationGuestGroup: {
      findMany: jest.fn(),
      findFirst: jest.fn(),
      count: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
      updateMany: jest.fn(),
      delete: jest.fn(),
    },
    invitationRSVP: { findMany: jest.fn(), findFirst: jest.fn() },
  };
  let service: GuestService;

  beforeEach(() => {
    jest.resetAllMocks();
    fakePrisma.invitation.findFirst.mockResolvedValue(premium);
    fakePrisma.invitationGuestGroup.findMany.mockResolvedValue([]);
    fakePrisma.invitationGuestGroup.count.mockResolvedValue(0);
    fakePrisma.invitationGuestGroup.create.mockImplementation(({ data }) => ({
      id: 10,
      ...data,
    }));
    fakePrisma.invitationGuestGroup.update.mockImplementation(({ data }) => ({
      ...guestRow(),
      ...data,
    }));
    fakePrisma.invitationRSVP.findMany.mockResolvedValue([]);
    service = new GuestService(fakePrisma as any);
  });

  describe('list', () => {
    it('rejects an invitation the user does not own', async () => {
      fakePrisma.invitation.findFirst.mockResolvedValue(null);
      await expect(service.list('nope', 42)).rejects.toBeInstanceOf(
        NotFoundException,
      );
      expect(fakePrisma.invitation.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({ where: { uniqueId: 'nope', userId: 42 } }),
      );
    });

    it('reads the wedding when given a copy, and skips legacy rows', async () => {
      fakePrisma.invitation.findFirst.mockResolvedValue({
        id: 9,
        billingStatus: 'TRIAL',
        currentPlanCode: null,
        user: { isAdmin: false },
        asSub: {
          invitationId: 1,
          invitation: { billingStatus: 'PAID', currentPlanCode: 'STANDARD' },
        },
      });

      const result = await service.list('sub-uid', 42);

      expect(fakePrisma.invitationGuestGroup.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { invitationId: 1, firstName: { not: null } },
        }),
      );
      expect(fakePrisma.invitationRSVP.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ where: { invitationId: 1 } }),
      );
      expect(result.limit).toBe(50);
    });

    it('returns each guest with the response they matched', async () => {
      fakePrisma.invitationGuestGroup.findMany.mockResolvedValue([
        guestRow(),
        guestRow({ id: 11, firstName: 'Juan' }),
        guestRow({ id: 12, firstName: 'Paolo', lastName: 'Reyes' }),
      ]);
      fakePrisma.invitationRSVP.findMany.mockResolvedValue([
        rsvpRow({
          subTitle: 'Family',
          companionList: [
            { firstName: 'Juan', lastName: 'Santos' },
            { firstName: 'Lola', lastName: 'Cruz' },
          ],
          guestNameList: JSON.stringify(['Juan Santos', 'Lola Cruz']),
        }),
      ]);

      const result = await service.list('orig', 42);

      expect(result.guests[0]).toEqual({
        id: 10,
        firstName: 'Maria',
        middleName: null,
        lastName: 'Santos',
        side: 'bride',
        memo: null,
        match: {
          rsvpId: 100,
          as: 'main',
          companionIndex: null,
          manual: false,
          attending: true,
          name: 'Maria Santos',
          mainName: 'Maria Santos',
          subTitle: 'Family',
          respondedAt: new Date('2026-12-01T00:00:00Z'),
        },
      });
      expect(result.guests[1].match).toEqual(
        expect.objectContaining({
          as: 'companion',
          companionIndex: 0,
          mainName: 'Maria Santos',
        }),
      );
      expect(result.guests[2].match).toBeNull();
      expect(result.unmatched).toEqual([
        {
          rsvpId: 100,
          as: 'companion',
          companionIndex: 1,
          name: 'Lola Cruz',
          mainName: 'Maria Santos',
          attending: true,
        },
      ]);
      expect(result.limit).toBe(-1);
    });
  });

  describe('create', () => {
    it('stores trimmed name parts and the joined name on the wedding', async () => {
      await service.create('orig', 42, {
        firstName: '  Maria ',
        middleName: ' Cruz',
        lastName: 'Santos ',
        side: 'bride',
        memo: 'college',
      });

      expect(fakePrisma.invitationGuestGroup.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          invitationId: 1,
          firstName: 'Maria',
          middleName: 'Cruz',
          lastName: 'Santos',
          name: 'Maria Cruz Santos',
          side: 'bride',
          memo: 'college',
        }),
      });
    });

    it('stores an empty middle name as null', async () => {
      await service.create('orig', 42, {
        firstName: 'Maria',
        middleName: '  ',
        lastName: 'Santos',
      });
      expect(fakePrisma.invitationGuestGroup.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          middleName: null,
          name: 'Maria Santos',
          side: 'both',
        }),
      });
    });

    it('rejects a blank first or last name', async () => {
      await expect(
        service.create('orig', 42, { firstName: '  ', lastName: 'Santos' }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('is locked on a plan without guests', async () => {
      fakePrisma.invitation.findFirst.mockResolvedValue({
        ...premium,
        billingStatus: 'TRIAL',
        currentPlanCode: null,
      });
      await expect(
        service.create('orig', 42, { firstName: 'Maria', lastName: 'Santos' }),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(fakePrisma.invitationGuestGroup.create).not.toHaveBeenCalled();
    });

    it('stops at the plan limit, counting only real guests', async () => {
      fakePrisma.invitation.findFirst.mockResolvedValue({
        ...premium,
        currentPlanCode: 'STANDARD',
      });
      fakePrisma.invitationGuestGroup.count.mockResolvedValue(50);
      await expect(
        service.create('orig', 42, { firstName: 'Maria', lastName: 'Santos' }),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(fakePrisma.invitationGuestGroup.count).toHaveBeenCalledWith({
        where: { invitationId: 1, firstName: { not: null } },
      });
    });

    it('lets an admin past the limit', async () => {
      fakePrisma.invitation.findFirst.mockResolvedValue({
        ...premium,
        billingStatus: 'TRIAL',
        currentPlanCode: null,
        user: { isAdmin: true },
      });
      await service.create('orig', 42, {
        firstName: 'Maria',
        lastName: 'Santos',
      });
      expect(fakePrisma.invitationGuestGroup.create).toHaveBeenCalled();
    });
  });

  describe('update', () => {
    it('rejects a guest of another wedding', async () => {
      fakePrisma.invitationGuestGroup.findFirst.mockResolvedValue(null);
      await expect(
        service.update('orig', 42, 10, { memo: 'x' }),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(fakePrisma.invitationGuestGroup.findFirst).toHaveBeenCalledWith({
        where: { id: 10, invitationId: 1, firstName: { not: null } },
      });
    });

    it('rebuilds the joined name from the changed parts', async () => {
      fakePrisma.invitationGuestGroup.findFirst.mockResolvedValue(
        guestRow({ middleName: 'Cruz' }),
      );
      await service.update('orig', 42, 10, {
        lastName: 'Reyes',
        middleName: '',
      });
      expect(fakePrisma.invitationGuestGroup.update).toHaveBeenCalledWith({
        where: { id: 10 },
        data: expect.objectContaining({
          lastName: 'Reyes',
          middleName: null,
          name: 'Maria Reyes',
        }),
      });
    });
  });

  describe('link', () => {
    beforeEach(() => {
      fakePrisma.invitationGuestGroup.findFirst.mockResolvedValue(guestRow());
      fakePrisma.invitationRSVP.findFirst.mockResolvedValue(
        rsvpRow({ guestNameList: JSON.stringify(['Lola Cruz', 'Tito Boy']) }),
      );
    });

    it('needs a companion index to link a companion', async () => {
      await expect(
        service.link('orig', 42, 10, { rsvpId: 100, as: 'companion' }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('rejects a companion index the response does not have', async () => {
      await expect(
        service.link('orig', 42, 10, {
          rsvpId: 100,
          as: 'companion',
          companionIndex: 2,
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('rejects a response of another wedding', async () => {
      fakePrisma.invitationRSVP.findFirst.mockResolvedValue(null);
      await expect(
        service.link('orig', 42, 10, { rsvpId: 100, as: 'main' }),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(fakePrisma.invitationRSVP.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({ where: { id: 100, invitationId: 1 } }),
      );
    });

    it('takes the person over from any guest already linked to them', async () => {
      await service.link('orig', 42, 10, {
        rsvpId: 100,
        as: 'companion',
        companionIndex: 1,
      });

      expect(fakePrisma.invitationGuestGroup.updateMany).toHaveBeenCalledWith({
        where: {
          invitationId: 1,
          linkedRsvpId: 100,
          linkedAs: 'companion',
          linkedCompanionIndex: 1,
        },
        data: {
          linkedRsvpId: null,
          linkedAs: null,
          linkedCompanionIndex: null,
        },
      });
      expect(fakePrisma.invitationGuestGroup.update).toHaveBeenCalledWith({
        where: { id: 10 },
        data: {
          linkedRsvpId: 100,
          linkedAs: 'companion',
          linkedCompanionIndex: 1,
        },
      });
    });

    it('stores no index for a responder link', async () => {
      await service.link('orig', 42, 10, {
        rsvpId: 100,
        as: 'main',
        companionIndex: 1,
      });
      expect(fakePrisma.invitationGuestGroup.update).toHaveBeenCalledWith({
        where: { id: 10 },
        data: {
          linkedRsvpId: 100,
          linkedAs: 'main',
          linkedCompanionIndex: null,
        },
      });
    });
  });

  it('unlink clears the manual link', async () => {
    fakePrisma.invitationGuestGroup.findFirst.mockResolvedValue(
      guestRow({ linkedRsvpId: 100, linkedAs: 'main' }),
    );
    await service.unlink('orig', 42, 10);
    expect(fakePrisma.invitationGuestGroup.update).toHaveBeenCalledWith({
      where: { id: 10 },
      data: { linkedRsvpId: null, linkedAs: null, linkedCompanionIndex: null },
    });
  });

  it('remove deletes a guest of this wedding only', async () => {
    fakePrisma.invitationGuestGroup.findFirst.mockResolvedValue(null);
    await expect(service.remove('orig', 42, 10)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(fakePrisma.invitationGuestGroup.delete).not.toHaveBeenCalled();
  });

  describe('review fixes', () => {
    const long = 'A'.repeat(50);

    it('rejects a name whose joined form does not fit the name column', async () => {
      await expect(
        service.create('orig', 42, {
          firstName: long,
          middleName: long,
          lastName: long,
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(fakePrisma.invitationGuestGroup.create).not.toHaveBeenCalled();
    });

    it('rejects a name with nothing to match on', async () => {
      await expect(
        service.create('orig', 42, { firstName: '.', lastName: 'Santos' }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('reject remembers the person and drops a manual link to them', async () => {
      fakePrisma.invitationGuestGroup.findFirst.mockResolvedValue(
        guestRow({
          linkedRsvpId: 100,
          linkedAs: 'main',
          rejectedMatches: [{ rsvpId: 7, as: 'companion', companionIndex: 1 }],
        }),
      );

      await service.reject('orig', 42, 10, { rsvpId: 100, as: 'main' });

      expect(fakePrisma.invitationGuestGroup.update).toHaveBeenCalledWith({
        where: { id: 10 },
        data: {
          rejectedMatches: [
            { rsvpId: 7, as: 'companion', companionIndex: 1 },
            { rsvpId: 100, as: 'main', companionIndex: null },
          ],
          linkedRsvpId: null,
          linkedAs: null,
          linkedCompanionIndex: null,
        },
      });
    });

    it('reject keeps a manual link to someone else', async () => {
      fakePrisma.invitationGuestGroup.findFirst.mockResolvedValue(
        guestRow({ linkedRsvpId: 55, linkedAs: 'main' }),
      );
      await service.reject('orig', 42, 10, { rsvpId: 100, as: 'main' });
      expect(fakePrisma.invitationGuestGroup.update).toHaveBeenCalledWith({
        where: { id: 10 },
        data: {
          rejectedMatches: [{ rsvpId: 100, as: 'main', companionIndex: null }],
        },
      });
    });

    it('linking a person by hand forgets that they were rejected', async () => {
      fakePrisma.invitationGuestGroup.findFirst.mockResolvedValue(
        guestRow({
          rejectedMatches: [
            { rsvpId: 100, as: 'main', companionIndex: null },
            { rsvpId: 7, as: 'main', companionIndex: null },
          ],
        }),
      );
      fakePrisma.invitationRSVP.findFirst.mockResolvedValue(rsvpRow());

      await service.link('orig', 42, 10, { rsvpId: 100, as: 'main' });

      expect(fakePrisma.invitationGuestGroup.update).toHaveBeenCalledWith({
        where: { id: 10 },
        data: {
          linkedRsvpId: 100,
          linkedAs: 'main',
          linkedCompanionIndex: null,
          rejectedMatches: [{ rsvpId: 7, as: 'main', companionIndex: null }],
        },
      });
    });
  });
});
