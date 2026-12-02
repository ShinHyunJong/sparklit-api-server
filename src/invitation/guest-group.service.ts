import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from 'src/prisma/prisma.service';
import { assertNotSub } from './sub/sub.helper';

@Injectable()
export class GuestGroupService {
  constructor(private readonly prismaService: PrismaService) {}

  private async assertOwnership(uniqueId: string, userId: number) {
    const invitation = await this.prismaService.invitation.findFirst({
      where: { uniqueId, userId },
      select: { id: true },
    });
    if (!invitation) {
      throw new NotFoundException('Invitation not found');
    }
    return invitation;
  }

  // ─── Guest Settings ───

  // Public (isPublic) and Private (isPasswordProtected) are independent
  // switches, but at least one must stay on. Turning one off is guarded on the
  // other being on *in the same UPDATE*, so two quick toggles can't race into a
  // both-off row.
  async updateGuestSettings(
    uniqueId: string,
    userId: number,
    data: {
      isPublic?: boolean;
      isPasswordProtected?: boolean;
      universalPassword?: string;
      accessMode?: string;
      guestListEnabled?: boolean;
    },
  ) {
    await this.assertOwnership(uniqueId, userId);
    await assertNotSub(this.prismaService, uniqueId);

    const turningPublicOff = data.isPublic === false;
    const turningPrivateOff = data.isPasswordProtected === false;
    if (turningPublicOff && turningPrivateOff) {
      throw new BadRequestException(
        'Public and Private cannot both be turned off',
      );
    }

    const { count } = await this.prismaService.invitation.updateMany({
      where: {
        uniqueId,
        // Public may go off while Private is on or a group invitation (Sub)
        // still gives guests a way in.
        ...(turningPublicOff &&
          data.isPasswordProtected === undefined && {
            OR: [{ isPasswordProtected: true }, { subList: { some: {} } }],
          }),
        ...(turningPrivateOff &&
          data.isPublic === undefined && { isPublic: true }),
      },
      data: {
        ...(data.isPublic !== undefined && { isPublic: data.isPublic }),
        ...(data.isPasswordProtected !== undefined && {
          isPasswordProtected: data.isPasswordProtected,
        }),
        ...(data.universalPassword !== undefined && {
          universalPassword: data.universalPassword,
        }),
        ...(data.accessMode !== undefined && {
          accessMode: data.accessMode,
        }),
        ...(data.guestListEnabled !== undefined && {
          guestListEnabled: data.guestListEnabled,
        }),
      },
    });

    const saved = await this.prismaService.invitation.findUnique({
      where: { uniqueId },
      select: {
        isPublic: true,
        isPasswordProtected: true,
        universalPassword: true,
        accessMode: true,
        guestListEnabled: true,
      },
    });

    // No row matched: either the guard failed (the other switch is off) or
    // MySQL reported an unchanged row as 0 affected. Only the former is an
    // error — it's the case where the switch we tried to turn off is still on.
    if (
      count === 0 &&
      ((turningPublicOff && saved?.isPublic) ||
        (turningPrivateOff && saved?.isPasswordProtected))
    ) {
      throw new BadRequestException(
        'At least one of Public or Private must stay on',
      );
    }

    return saved;
  }

  // ─── Verify Password (Public) ───
  //
  // Access policy:
  //   isPasswordProtected = false                       → OPEN
  //   isPasswordProtected = true  + universalPassword   → COMMON   (match universal)
  //   isPasswordProtected = true  + no universalPassword → SPECIFIC (match per-guest name + password)
  //
  // Name match is normalized (lowercase + all whitespace stripped).

  private normalizeName(value: string | null | undefined): string {
    return (value ?? '').toLowerCase().replace(/\s+/g, '');
  }

  async verifyPassword(uniqueId: string, password: string, name?: string) {
    const invitation = await this.prismaService.invitation.findUnique({
      where: { uniqueId },
      select: {
        id: true,
        isPasswordProtected: true,
        universalPassword: true,
      },
    });

    if (!invitation) {
      throw new NotFoundException('Invitation not found');
    }

    // OPEN
    if (!invitation.isPasswordProtected) {
      return { verified: true, guestGroup: null };
    }

    // COMMON — universalPassword present
    if (invitation.universalPassword) {
      if (invitation.universalPassword === password) {
        return { verified: true, guestGroup: null };
      }
      return { verified: false, guestGroup: null };
    }

    // SPECIFIC — per-guest name + password
    const normalizedName = this.normalizeName(name);
    if (!normalizedName) {
      return { verified: false, guestGroup: null };
    }

    const candidates = await this.prismaService.invitationGuestGroup.findMany({
      where: { invitationId: invitation.id, password },
      select: {
        id: true,
        name: true,
        maxPax: true,
        rsvpTitle: true,
        layoutOverride: true,
      },
    });

    const guestGroup = candidates.find(
      (g) => this.normalizeName(g.name) === normalizedName,
    );

    if (!guestGroup) {
      return { verified: false, guestGroup: null };
    }

    return { verified: true, guestGroup };
  }

  // ─── Seating Tables ───

  async getSeatingTables(uniqueId: string, userId: number) {
    const invitation = await this.assertOwnership(uniqueId, userId);
    return this.prismaService.invitationSeatingTable.findMany({
      where: { invitationId: invitation.id },
      include: {
        InvitationSeatAssignment: {
          include: {
            InvitationGuestGroup: {
              select: { id: true, name: true, side: true },
            },
          },
          orderBy: { seatNumber: 'asc' },
        },
      },
      orderBy: [{ order: 'asc' }, { id: 'asc' }],
    });
  }

  async createSeatingTable(
    uniqueId: string,
    userId: number,
    data: { name: string; capacity: number },
  ) {
    const invitation = await this.assertOwnership(uniqueId, userId);
    return this.prismaService.invitationSeatingTable.create({
      data: {
        invitationId: invitation.id,
        name: data.name,
        capacity: data.capacity,
      },
    });
  }

  async updateSeatingTable(
    uniqueId: string,
    userId: number,
    tableId: number,
    data: { name?: string; capacity?: number },
  ) {
    const invitation = await this.assertOwnership(uniqueId, userId);
    const table = await this.prismaService.invitationSeatingTable.findFirst({
      where: { id: tableId, invitationId: invitation.id },
    });
    if (!table) throw new NotFoundException('Table not found');

    return this.prismaService.invitationSeatingTable.update({
      where: { id: tableId },
      data,
    });
  }

  async deleteSeatingTable(
    uniqueId: string,
    userId: number,
    tableId: number,
  ) {
    const invitation = await this.assertOwnership(uniqueId, userId);
    const table = await this.prismaService.invitationSeatingTable.findFirst({
      where: { id: tableId, invitationId: invitation.id },
    });
    if (!table) throw new NotFoundException('Table not found');

    await this.prismaService.invitationSeatingTable.delete({
      where: { id: tableId },
    });
    return { deleted: true };
  }

  async assignSeat(
    uniqueId: string,
    userId: number,
    tableId: number,
    guestGroupId: number,
    seatNumber?: number,
  ) {
    const invitation = await this.assertOwnership(uniqueId, userId);

    const table = await this.prismaService.invitationSeatingTable.findFirst({
      where: { id: tableId, invitationId: invitation.id },
      include: { _count: { select: { InvitationSeatAssignment: true } } },
    });
    if (!table) throw new NotFoundException('Table not found');

    if (table._count.InvitationSeatAssignment >= table.capacity) {
      throw new BadRequestException('Table is full');
    }

    const group = await this.prismaService.invitationGuestGroup.findFirst({
      where: { id: guestGroupId, invitationId: invitation.id },
    });
    if (!group) throw new NotFoundException('Guest group not found');

    // Remove existing assignment if any
    await this.prismaService.invitationSeatAssignment
      .deleteMany({ where: { guestGroupId } })
      .catch(() => {});

    return this.prismaService.invitationSeatAssignment.create({
      data: {
        seatingTableId: tableId,
        guestGroupId,
        seatNumber: seatNumber ?? null,
      },
    });
  }

  async unassignSeat(
    uniqueId: string,
    userId: number,
    tableId: number,
    guestGroupId: number,
  ) {
    await this.assertOwnership(uniqueId, userId);

    await this.prismaService.invitationSeatAssignment.deleteMany({
      where: { seatingTableId: tableId, guestGroupId },
    });

    return { unassigned: true };
  }
}
