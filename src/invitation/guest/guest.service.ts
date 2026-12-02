import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { getEffectivePlanFeatures } from 'src/constants/planFeatures';
import { PrismaService } from 'src/prisma/prisma.service';
import { CreateGuestDto, LinkGuestDto, UpdateGuestDto } from '../dto/guest.dto';
import { BILLING_SELECT } from '../sub/sub.helper';
import { fullName, matchGuests, Person, RsvpRow } from './guest-match';

const RSVP_SELECT = {
  id: true,
  name: true,
  firstName: true,
  middleName: true,
  lastName: true,
  guestNameList: true,
  companionList: true,
  attending: true,
  subTitle: true,
  createdAt: true,
} as const;

const NO_LINK = {
  linkedRsvpId: null,
  linkedAs: null,
  linkedCompanionIndex: null,
} as const;

const clean = (value?: string | null) =>
  (value ?? '').trim().replace(/\s+/g, ' ');

/** How many companions a response lists, structured or as plain names. */
function companionCount(
  rsvp: Pick<RsvpRow, 'companionList' | 'guestNameList'>,
) {
  if (Array.isArray(rsvp.companionList)) return rsvp.companionList.length;
  try {
    const names = JSON.parse(rsvp.guestNameList ?? '[]');
    return Array.isArray(names) ? names.length : 0;
  } catch {
    return 0;
  }
}

// Guests of a wedding. Rows live on the original invitation; a copy's uid
// resolves to its wedding. Rows without a first name belong to the retired
// per-guest password feature and are never listed or counted here.
@Injectable()
export class GuestService {
  constructor(private readonly prismaService: PrismaService) {}

  private async wedding(uniqueId: string, userId: number) {
    const row = await this.prismaService.invitation.findFirst({
      where: { uniqueId, userId },
      select: {
        id: true,
        ...BILLING_SELECT,
        user: { select: { isAdmin: true } },
        asSub: {
          select: {
            invitationId: true,
            invitation: { select: BILLING_SELECT },
          },
        },
      },
    });
    if (!row) throw new NotFoundException('Invitation not found');
    const billing = row.asSub?.invitation ?? row;
    const limit = row.user?.isAdmin
      ? -1
      : getEffectivePlanFeatures(billing.billingStatus, billing.currentPlanCode)
          .maxGuests;
    return { id: row.asSub?.invitationId ?? row.id, limit };
  }

  private guestsOf(invitationId: number) {
    return { invitationId, firstName: { not: null } };
  }

  private async ownedGuest(invitationId: number, id: number) {
    const guest = await this.prismaService.invitationGuestGroup.findFirst({
      where: { id, ...this.guestsOf(invitationId) },
    });
    if (!guest) throw new NotFoundException('Guest not found');
    return guest;
  }

  async list(uniqueId: string, userId: number) {
    const wedding = await this.wedding(uniqueId, userId);
    const [guests, rsvps] = await Promise.all([
      this.prismaService.invitationGuestGroup.findMany({
        where: this.guestsOf(wedding.id),
        orderBy: [{ order: 'asc' }, { id: 'asc' }],
      }),
      this.prismaService.invitationRSVP.findMany({
        where: { invitationId: wedding.id },
        select: RSVP_SELECT,
      }),
    ]);

    const { matches, unmatched } = matchGuests(guests, rsvps);
    const rsvpById = new Map(rsvps.map((rsvp) => [rsvp.id, rsvp]));
    const mainName = (rsvpId: number) => {
      const rsvp = rsvpById.get(rsvpId);
      return rsvp ? fullName(rsvp) || clean(rsvp.name) : '';
    };
    const describe = (person: Person) => ({
      ...person,
      mainName: mainName(person.rsvpId),
      attending: rsvpById.get(person.rsvpId)?.attending ?? null,
    });

    return {
      guests: guests.map((guest) => {
        const match = matches.get(guest.id);
        const rsvp = match && rsvpById.get(match.rsvpId);
        return {
          id: guest.id,
          firstName: guest.firstName,
          middleName: guest.middleName,
          lastName: guest.lastName,
          side: guest.side,
          memo: guest.memo,
          match:
            match && rsvp
              ? {
                  rsvpId: match.rsvpId,
                  as: match.as,
                  companionIndex: match.companionIndex,
                  manual: match.manual,
                  attending: rsvp.attending,
                  name: match.name,
                  mainName: mainName(match.rsvpId),
                  subTitle: rsvp.subTitle,
                  respondedAt: rsvp.createdAt,
                }
              : null,
        };
      }),
      unmatched: unmatched.map(describe),
      limit: wedding.limit,
    };
  }

  async create(uniqueId: string, userId: number, body: CreateGuestDto) {
    const wedding = await this.wedding(uniqueId, userId);
    const firstName = clean(body.firstName);
    const lastName = clean(body.lastName);
    const middleName = clean(body.middleName) || null;
    if (!firstName || !lastName) {
      throw new BadRequestException('First and last name are required.');
    }

    if (wedding.limit === 0) {
      throw new ForbiddenException('Upgrade your plan to manage guests.');
    }
    if (wedding.limit > 0) {
      const count = await this.prismaService.invitationGuestGroup.count({
        where: this.guestsOf(wedding.id),
      });
      if (count >= wedding.limit) {
        throw new ForbiddenException(
          `Your plan allows up to ${wedding.limit} guests.`,
        );
      }
    }

    return this.prismaService.invitationGuestGroup.create({
      data: {
        invitationId: wedding.id,
        firstName,
        middleName,
        lastName,
        name: fullName({ firstName, middleName, lastName }),
        side: body.side ?? 'both',
        memo: clean(body.memo) || null,
      },
    });
  }

  async update(
    uniqueId: string,
    userId: number,
    id: number,
    body: UpdateGuestDto,
  ) {
    const wedding = await this.wedding(uniqueId, userId);
    const guest = await this.ownedGuest(wedding.id, id);

    const firstName =
      body.firstName === undefined ? guest.firstName : clean(body.firstName);
    const lastName =
      body.lastName === undefined ? guest.lastName : clean(body.lastName);
    const middleName =
      body.middleName === undefined
        ? guest.middleName
        : clean(body.middleName) || null;
    if (!firstName || !lastName) {
      throw new BadRequestException('First and last name are required.');
    }

    return this.prismaService.invitationGuestGroup.update({
      where: { id },
      data: {
        firstName,
        middleName,
        lastName,
        name: fullName({ firstName, middleName, lastName }),
        ...(body.side !== undefined && { side: body.side }),
        ...(body.memo !== undefined && { memo: clean(body.memo) || null }),
      },
    });
  }

  async remove(uniqueId: string, userId: number, id: number) {
    const wedding = await this.wedding(uniqueId, userId);
    await this.ownedGuest(wedding.id, id);
    await this.prismaService.invitationGuestGroup.delete({ where: { id } });
    return { deleted: true };
  }

  /** Manually ties a guest to the responder or one companion of an RSVP. */
  async link(uniqueId: string, userId: number, id: number, body: LinkGuestDto) {
    const wedding = await this.wedding(uniqueId, userId);
    await this.ownedGuest(wedding.id, id);

    const isCompanion = body.as === 'companion';
    if (isCompanion && !Number.isInteger(body.companionIndex)) {
      throw new BadRequestException('Choose which companion to link.');
    }
    const rsvp = await this.prismaService.invitationRSVP.findFirst({
      where: { id: body.rsvpId, invitationId: wedding.id },
      select: RSVP_SELECT,
    });
    if (!rsvp) throw new NotFoundException('RSVP not found');
    if (isCompanion && body.companionIndex >= companionCount(rsvp)) {
      throw new BadRequestException('That companion is not on this RSVP.');
    }

    const link = {
      linkedRsvpId: rsvp.id,
      linkedAs: body.as,
      linkedCompanionIndex: isCompanion ? body.companionIndex : null,
    };
    // One person, one guest: whoever held this person lets go.
    await this.prismaService.invitationGuestGroup.updateMany({
      where: { invitationId: wedding.id, ...link },
      data: NO_LINK,
    });
    await this.prismaService.invitationGuestGroup.update({
      where: { id },
      data: link,
    });
    return { linked: true };
  }

  async unlink(uniqueId: string, userId: number, id: number) {
    const wedding = await this.wedding(uniqueId, userId);
    await this.ownedGuest(wedding.id, id);
    await this.prismaService.invitationGuestGroup.update({
      where: { id },
      data: NO_LINK,
    });
    return { unlinked: true };
  }
}
