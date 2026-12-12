import { BadRequestException } from '@nestjs/common';

jest.mock('src/utils/mailjet.util', () => ({
  postRSVPmail: jest.fn().mockResolvedValue({ ok: true }),
}));

import { postRSVPmail } from 'src/utils/mailjet.util';
import { InvitationService } from './invitation.service';

// The RSVP form sends First / Middle / Last. The joined `name` and
// `guestNameList` are always stored too, so every older reader keeps working.
describe('InvitationService — RSVP name parts', () => {
  const wedding = {
    id: 1,
    uniqueId: 'orig-uid',
    billingStatus: 'PAID',
    groomFirstName: 'Juan',
    brideFirstName: 'Maria',
    user: { email: 'owner@example.com' },
    _count: { invitationRSVP: 0 },
    asSub: null,
  };
  const base = { email: 'g@example.com', phone: '1', attending: true, pax: 2 };
  const fakePrisma = {
    invitation: { findUnique: jest.fn(), findFirst: jest.fn() },
    invitationRSVP: {
      create: jest.fn(),
      findFirst: jest.fn(),
      findUnique: jest.fn(),
      updateMany: jest.fn(),
    },
    invitationGuestGroup: { updateMany: jest.fn() },
    invitationSeatAssignment: {
      findMany: jest.fn().mockResolvedValue([]),
      deleteMany: jest.fn(),
      updateMany: jest.fn(),
    },
    // updateRSVP runs its writes in a transaction; the fake is its own client.
    $transaction: jest.fn(),
  };
  let service: InvitationService;
  const created = () => fakePrisma.invitationRSVP.create.mock.calls[0][0].data;

  beforeEach(() => {
    jest.resetAllMocks();
    fakePrisma.$transaction.mockImplementation((fn) => fn(fakePrisma));
    (postRSVPmail as jest.Mock).mockResolvedValue({ ok: true });
    fakePrisma.invitation.findUnique.mockResolvedValue(wedding);
    fakePrisma.invitation.findFirst.mockResolvedValue({ id: 1, asSub: null });
    fakePrisma.invitationRSVP.updateMany.mockResolvedValue({ count: 1 });
    // resetAllMocks drops the default above: no seats.
    fakePrisma.invitationSeatAssignment.findMany.mockResolvedValue([]);
    fakePrisma.invitationRSVP.findUnique.mockResolvedValue({
      id: 7,
      guestNameList: null,
    });
    service = new InvitationService(fakePrisma as any);
  });

  describe('postRSVP', () => {
    it('stores the name parts and the joined name', async () => {
      await service.postRSVP('orig-uid', {
        ...base,
        firstName: ' Maria ',
        middleName: 'Cruz',
        lastName: 'Santos',
      } as any);

      expect(created()).toEqual(
        expect.objectContaining({
          firstName: 'Maria',
          middleName: 'Cruz',
          lastName: 'Santos',
          name: 'Maria Cruz Santos',
        }),
      );
      expect(postRSVPmail).toHaveBeenCalledWith(
        'owner@example.com',
        'Juan & Maria',
        expect.objectContaining({ guestName: 'Maria Cruz Santos' }),
      );
    });

    it('stores an empty middle name as null', async () => {
      await service.postRSVP('orig-uid', {
        ...base,
        firstName: 'Maria',
        middleName: ' ',
        lastName: 'Santos',
      } as any);
      expect(created()).toEqual(
        expect.objectContaining({ middleName: null, name: 'Maria Santos' }),
      );
    });

    it('stores companions as parts and as joined names', async () => {
      await service.postRSVP('orig-uid', {
        ...base,
        firstName: 'Maria',
        lastName: 'Santos',
        companionList: [
          { firstName: 'Juan', middleName: 'C', lastName: 'Santos' },
          { firstName: ' ', lastName: '' },
          { firstName: 'Lola', lastName: 'Cruz' },
        ],
      } as any);

      expect(created().companionList).toEqual([
        { firstName: 'Juan', middleName: 'C', lastName: 'Santos' },
        { firstName: 'Lola', middleName: null, lastName: 'Cruz' },
      ]);
      expect(created().guestNameList).toBe(
        JSON.stringify(['Juan C Santos', 'Lola Cruz']),
      );
    });

    it('still accepts the old single name and plain companion names', async () => {
      await service.postRSVP('orig-uid', {
        ...base,
        name: 'Maria Santos',
        guestNameList: ['Juan Santos'],
      } as any);

      const data = created();
      expect(data).toEqual(
        expect.objectContaining({
          name: 'Maria Santos',
          firstName: null,
          middleName: null,
          lastName: null,
          guestNameList: JSON.stringify(['Juan Santos']),
        }),
      );
      expect(data.companionList ?? null).toBeNull();
    });

    it('rejects a name too long for the name column', async () => {
      const long = 'A'.repeat(50);
      await expect(
        service.postRSVP('orig-uid', {
          ...base,
          firstName: long,
          middleName: long,
          lastName: long,
        } as any),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(fakePrisma.invitationRSVP.create).not.toHaveBeenCalled();
    });

    it('rejects a response without any name', async () => {
      await expect(
        service.postRSVP('orig-uid', { ...base, firstName: 'Maria' } as any),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(fakePrisma.invitationRSVP.create).not.toHaveBeenCalled();
    });
  });

  describe('updateRSVP (owner edits the single name on the RSVP page)', () => {
    const existing = {
      id: 7,
      name: 'Maria Cruz Santos',
      guestNameList: JSON.stringify(['Juan Santos']),
    };
    const updated = () =>
      fakePrisma.invitationRSVP.updateMany.mock.calls[0][0].data;

    beforeEach(() => {
      fakePrisma.invitationRSVP.findFirst.mockResolvedValue(existing);
    });

    it('drops the name parts when the name changes', async () => {
      await service.updateRSVP('orig-uid', 7, 42, {
        name: 'Mariah Santos',
      } as any);
      expect(updated()).toEqual(
        expect.objectContaining({
          name: 'Mariah Santos',
          firstName: null,
          middleName: null,
          lastName: null,
        }),
      );
    });

    it('keeps the name parts when the name is unchanged', async () => {
      await service.updateRSVP('orig-uid', 7, 42, {
        name: 'Maria Cruz Santos',
        phone: '2',
      } as any);
      expect(updated()).not.toHaveProperty('firstName');
      expect(updated()).not.toHaveProperty('companionList');
    });

    it('drops structured companions and manual companion links when the companions change', async () => {
      await service.updateRSVP('orig-uid', 7, 42, {
        guestNameList: ['Juan Santos', 'Lola Cruz'],
      } as any);

      expect(updated()).toHaveProperty('companionList');
      expect(updated().companionList).not.toEqual(expect.any(Array));
      expect(fakePrisma.invitationGuestGroup.updateMany).toHaveBeenCalledWith({
        where: { linkedRsvpId: 7, linkedAs: 'companion' },
        data: {
          linkedRsvpId: null,
          linkedAs: null,
          linkedCompanionIndex: null,
        },
      });
    });

    it('leaves companions alone when the list is unchanged', async () => {
      await service.updateRSVP('orig-uid', 7, 42, {
        guestNameList: ['Juan Santos'],
      } as any);
      expect(updated()).not.toHaveProperty('companionList');
      expect(fakePrisma.invitationGuestGroup.updateMany).not.toHaveBeenCalled();
    });
  });

  describe('updateRSVP with name parts (RSVP page edits First / Middle / Last)', () => {
    const updated = () =>
      fakePrisma.invitationRSVP.updateMany.mock.calls[0][0].data;

    beforeEach(() => {
      fakePrisma.invitationRSVP.findFirst.mockResolvedValue({
        id: 7,
        name: 'Maria Santos',
        guestNameList: JSON.stringify(['Juan Santos', 'Lola Cruz']),
      });
    });

    it('stores the parts and the joined name', async () => {
      await service.updateRSVP('orig-uid', 7, 42, {
        firstName: ' Maria ',
        middleName: 'Cruz',
        lastName: 'Santos',
      } as any);
      expect(updated()).toEqual(
        expect.objectContaining({
          firstName: 'Maria',
          middleName: 'Cruz',
          lastName: 'Santos',
          name: 'Maria Cruz Santos',
        }),
      );
    });

    it('keeps a half-typed name: last name still empty', async () => {
      await service.updateRSVP('orig-uid', 7, 42, {
        firstName: 'Madonna',
        middleName: '',
        lastName: '',
      } as any);
      expect(updated()).toEqual(
        expect.objectContaining({
          firstName: 'Madonna',
          middleName: null,
          lastName: null,
          name: 'Madonna',
        }),
      );
    });

    it('refuses to blank the whole name', async () => {
      await expect(
        service.updateRSVP('orig-uid', 7, 42, {
          firstName: ' ',
          middleName: '',
          lastName: '',
        } as any),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('stores companions as parts, keeps half-typed ones, drops empty ones', async () => {
      await service.updateRSVP('orig-uid', 7, 42, {
        companionList: [
          { firstName: 'Juan', middleName: 'C', lastName: 'Santos' },
          { firstName: '', middleName: '', lastName: '' },
          { firstName: 'Lola', lastName: '' },
        ],
      } as any);
      expect(updated().companionList).toEqual([
        { firstName: 'Juan', middleName: 'C', lastName: 'Santos' },
        { firstName: 'Lola', middleName: null, lastName: null },
      ]);
      expect(updated().guestNameList).toBe(
        JSON.stringify(['Juan C Santos', 'Lola']),
      );
      // Same number of companions: positions still mean the same people.
      expect(fakePrisma.invitationGuestGroup.updateMany).not.toHaveBeenCalled();
    });

    it('drops manual companion links when the number of companions changes', async () => {
      await service.updateRSVP('orig-uid', 7, 42, {
        companionList: [{ firstName: 'Juan', lastName: 'Santos' }],
      } as any);
      expect(fakePrisma.invitationGuestGroup.updateMany).toHaveBeenCalledWith({
        where: { linkedRsvpId: 7, linkedAs: 'companion' },
        data: {
          linkedRsvpId: null,
          linkedAs: null,
          linkedCompanionIndex: null,
        },
      });
    });

    it('clears companions with an empty list', async () => {
      await service.updateRSVP('orig-uid', 7, 42, { companionList: [] } as any);
      expect(updated().guestNameList).toBeNull();
      expect(updated().companionList).not.toEqual(expect.any(Array));
    });
  });
});
