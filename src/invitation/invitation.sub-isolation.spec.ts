import { BadRequestException } from '@nestjs/common';

jest.mock('src/constants', () => ({
  ...jest.requireActual('src/constants'),
  GOOGLE_PLACES_API_KEY: 'test-key',
  PAYMONGO_SECRET_KEY: 'test-key',
}));

import { InvitationService } from './invitation.service';
import { PlacesService } from 'src/place/place.service';
import { PaymentService } from 'src/payment/payment.service';

const SUB_ROW = { asSub: { id: 5 } };
const NOT_SUB_WHERE = { asSub: { is: null } };

// Sub content rows are Invitation rows; they must never surface as weddings
// of their own or accept writes to the wedding facts.
describe('Sub rows stay out of wedding-level paths', () => {
  const fakePrisma = {
    invitation: {
      findMany: jest.fn().mockResolvedValue([]),
      findUnique: jest.fn(),
      findFirst: jest.fn().mockResolvedValue(null),
      update: jest.fn(),
    },
  };

  beforeEach(() => jest.clearAllMocks());

  it('findAll lists only originals', async () => {
    const service = new InvitationService(fakePrisma as any);
    await service.findAll(42);
    expect(fakePrisma.invitation.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { userId: 42, ...NOT_SUB_WHERE } }),
    );
  });

  it('updateInvitation (names, date) is refused for a Sub uid', async () => {
    const service = new InvitationService(fakePrisma as any);
    jest.spyOn(service as any, 'assertInvitationOwnership').mockResolvedValue(9);
    jest.spyOn(service as any, 'assertNotLocked').mockResolvedValue(undefined);
    fakePrisma.invitation.findUnique.mockResolvedValue(SUB_ROW);

    await expect(
      service.updateInvitation('sub-uid', 42, { date: '2027-01-01' } as any),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(fakePrisma.invitation.update).not.toHaveBeenCalled();
  });

  it('adding a place through a Sub uid is refused', async () => {
    const service = new PlacesService({} as any, fakePrisma as any);
    fakePrisma.invitation.findUnique.mockResolvedValue({ id: 9, ...SUB_ROW });

    await expect(
      service.postPlace('sub-uid', { googlePlaceId: 'g' } as any),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it.each([
    ['createCheckoutSession', (s: PaymentService) => s.createCheckoutSession(42, 9, 'PREMIUM' as any)],
    ['createUpgradeCheckoutSession', (s: PaymentService) => s.createUpgradeCheckoutSession(42, 9)],
    ['getUpgradeInfo', (s: PaymentService) => s.getUpgradeInfo(42, 9)],
  ])('%s never finds a Sub row', async (_name, call) => {
    const service = new PaymentService(fakePrisma as any, {} as any);
    await expect(call(service)).rejects.toBeInstanceOf(BadRequestException);
    expect(fakePrisma.invitation.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 9, userId: 42, ...NOT_SUB_WHERE },
      }),
    );
  });
});

// The studio list shows each wedding with its group invitations, so each
// original carries what the card needs: plan, response count and venues.
describe('findAll — studio wedding cards', () => {
  it('returns plan features, response count and named venues', async () => {
    const prisma = {
      invitation: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 1,
            uniqueId: 'orig',
            billingStatus: 'PAID',
            currentPlanCode: 'PREMIUM',
            date: null,
            user: { isAdmin: false },
            photoList: [],
            placeList: [
              { id: 7, place: { name: 'Church' }, timeList: [{ id: 70, time: null, name: 'Ceremony' }] },
            ],
            _count: { invitationRSVP: 4, subList: 2 },
          },
        ]),
      },
    };
    const service = new InvitationService(prisma as any);

    const [card]: any[] = await service.findAll(42);

    expect(card.planFeatures.maxSubs).toBe(-1);
    expect(card.rsvpResponseCount).toBe(4);
    expect(card.subCount).toBe(2);
    expect(card.placeList).toEqual([
      { id: 7, place: { name: 'Church' }, timeList: [{ id: 70, time: null, name: 'Ceremony' }] },
    ]);
  });
});
