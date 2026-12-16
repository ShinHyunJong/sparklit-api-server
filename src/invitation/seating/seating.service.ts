import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from 'src/prisma/prisma.service';
import { BILLING_SELECT } from '../sub/sub.helper';
import {
  AssignSeatDto,
  CreateSeatingTableDto,
  isFixture,
  UpdateSeatingTableDto,
} from './seating.dto';
import { personCount } from './seat-people';

const LOCKED = 'Purchase a plan to use seating tables.';

export type SeatView = {
  seatNumber: number;
  rsvpId: number;
  personIndex: number;
};
export type TableView = {
  id: number;
  name: string;
  shape: string;
  capacity: number;
  order: number;
  /** Place in the Layout view; null until the couple places the table. */
  posX: number | null;
  posY: number | null;
  /** Degrees clockwise. */
  rotation: number;
  seats: SeatView[];
};

const RSVP_SELECT = {
  attending: true,
  pax: true,
  companionList: true,
  guestNameList: true,
} as const;

@Injectable()
export class SeatingService {
  constructor(private readonly prismaService: PrismaService) {}

  /** The uid's wedding id (a copy resolves to its wedding) and plan gate. */
  private async wedding(
    uniqueId: string,
    userId: number,
  ): Promise<{ id: number; allowed: boolean }> {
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
    return {
      id: row.asSub?.invitationId ?? row.id,
      allowed: !!row.user?.isAdmin || billing.billingStatus === 'PAID',
    };
  }

  private async writable(uniqueId: string, userId: number) {
    const wedding = await this.wedding(uniqueId, userId);
    if (!wedding.allowed) throw new ForbiddenException(LOCKED);
    return wedding;
  }

  private cleanName(name: string) {
    const trimmed = name.trim();
    if (!trimmed) throw new BadRequestException('Please enter a table name.');
    return trimmed;
  }

  async createTable(
    uniqueId: string,
    userId: number,
    body: CreateSeatingTableDto,
  ) {
    const wedding = await this.writable(uniqueId, userId);
    const name = this.cleanName(body.name);
    const last = await this.prismaService.invitationSeatingTable.aggregate({
      where: { invitationId: wedding.id },
      _max: { order: true },
    });
    return this.prismaService.invitationSeatingTable.create({
      data: {
        invitationId: wedding.id,
        name,
        shape: body.shape,
        capacity: isFixture(body.shape) ? 0 : body.capacity,
        ...(body.posX !== undefined && { posX: body.posX }),
        ...(body.posY !== undefined && { posY: body.posY }),
        order: (last._max.order ?? -1) + 1,
      },
    });
  }

  async updateTable(
    uniqueId: string,
    userId: number,
    tableId: number,
    body: UpdateSeatingTableDto,
  ) {
    const wedding = await this.writable(uniqueId, userId);
    const table = await this.prismaService.invitationSeatingTable.findFirst({
      where: { id: tableId, invitationId: wedding.id },
    });
    if (!table) throw new NotFoundException('Table not found');

    if (
      isFixture(table.shape) &&
      (body.shape !== undefined || body.capacity !== undefined)
    ) {
      throw new BadRequestException('This item has no seats.');
    }

    const data: { name?: string; shape?: string; capacity?: number } = {};
    if (body.name !== undefined) data.name = this.cleanName(body.name);
    if (body.shape !== undefined) data.shape = body.shape;
    if (body.capacity !== undefined) data.capacity = body.capacity;

    if (body.capacity !== undefined && body.capacity < table.capacity) {
      const beyond = await this.prismaService.invitationSeatAssignment.findMany(
        {
          where: {
            seatingTableId: tableId,
            seatNumber: { gt: body.capacity },
          },
          select: { id: true, seatNumber: true, rsvpId: true },
        },
      );
      if (beyond.some((row) => row.rsvpId != null)) {
        throw new BadRequestException(
          `Move the guests in seats ${body.capacity + 1}+ first.`,
        );
      }
      if (beyond.length) {
        await this.prismaService.invitationSeatAssignment.deleteMany({
          where: { id: { in: beyond.map((row) => row.id) } },
        });
      }
    }

    return this.prismaService.invitationSeatingTable.update({
      where: { id: tableId },
      data,
    });
  }

  async orderTables(
    uniqueId: string,
    userId: number,
    ids: number[],
  ): Promise<{ ordered: true }> {
    const wedding = await this.writable(uniqueId, userId);
    const tables = await this.prismaService.invitationSeatingTable.findMany({
      where: { invitationId: wedding.id },
      select: { id: true },
    });
    const known = new Set(tables.map((table) => table.id));
    const given = new Set(ids);
    if (
      given.size !== ids.length ||
      given.size !== known.size ||
      ids.some((id) => !known.has(id))
    ) {
      throw new BadRequestException('Table list is out of date.');
    }
    await this.prismaService.$transaction(
      ids.map((id, order) =>
        this.prismaService.invitationSeatingTable.update({
          where: { id },
          data: { order },
        }),
      ),
    );
    return { ordered: true };
  }

  /**
   * Saves where tables sit in the Layout view and, when given, which way
   * they face. Any subset of the wedding's
   * tables may be given; a table that is not the wedding's (or is given
   * twice) fails the whole request.
   */
  async moveTables(
    uniqueId: string,
    userId: number,
    positions: {
      id: number;
      posX: number;
      posY: number;
      rotation?: number;
    }[],
  ): Promise<{ moved: number }> {
    const wedding = await this.writable(uniqueId, userId);
    const ids = positions.map((p) => p.id);
    const tables = await this.prismaService.invitationSeatingTable.findMany({
      where: { invitationId: wedding.id, id: { in: ids } },
      select: { id: true },
    });
    if (new Set(ids).size !== ids.length || tables.length !== ids.length) {
      throw new BadRequestException('Table list is out of date.');
    }
    await this.prismaService.$transaction(
      positions.map(({ id, posX, posY, rotation }) =>
        this.prismaService.invitationSeatingTable.update({
          where: { id },
          data: { posX, posY, ...(rotation !== undefined && { rotation }) },
        }),
      ),
    );
    return { moved: positions.length };
  }

  async deleteTable(
    uniqueId: string,
    userId: number,
    tableId: number,
  ): Promise<{ deleted: true }> {
    const wedding = await this.writable(uniqueId, userId);
    const table = await this.prismaService.invitationSeatingTable.findFirst({
      where: { id: tableId, invitationId: wedding.id },
      select: { id: true },
    });
    if (!table) throw new NotFoundException('Table not found');
    await this.prismaService.invitationSeatingTable.delete({
      where: { id: tableId },
    });
    return { deleted: true };
  }

  async list(
    uniqueId: string,
    userId: number,
  ): Promise<{ allowed: boolean; tables: TableView[] }> {
    const wedding = await this.wedding(uniqueId, userId);
    if (!wedding.allowed) return { allowed: false, tables: [] };
    const tables = await this.prismaService.invitationSeatingTable.findMany({
      where: { invitationId: wedding.id },
      orderBy: [{ order: 'asc' }, { id: 'asc' }],
      include: {
        InvitationSeatAssignment: {
          include: { InvitationRSVP: { select: RSVP_SELECT } },
        },
      },
    });
    return {
      allowed: true,
      tables: tables.map((table) => ({
        id: table.id,
        name: table.name,
        shape: table.shape,
        capacity: table.capacity,
        order: table.order ?? 0,
        posX: table.posX,
        posY: table.posY,
        rotation: table.rotation,
        seats: table.InvitationSeatAssignment.flatMap((seat) => {
          if (
            seat.rsvpId == null ||
            seat.personIndex == null ||
            seat.seatNumber == null ||
            !seat.InvitationRSVP ||
            seat.seatNumber < 1 ||
            seat.seatNumber > table.capacity ||
            seat.personIndex < 0 ||
            seat.personIndex >= personCount(seat.InvitationRSVP)
          ) {
            return [];
          }
          return [
            {
              seatNumber: seat.seatNumber,
              rsvpId: seat.rsvpId,
              personIndex: seat.personIndex,
            },
          ];
        }).sort((a, b) => a.seatNumber - b.seatNumber),
      })),
    };
  }

  async assign(
    uniqueId: string,
    userId: number,
    tableId: number,
    body: AssignSeatDto,
  ): Promise<{ assigned: true }> {
    const wedding = await this.writable(uniqueId, userId);
    const { rsvpId, personIndex, seatNumber } = body;
    try {
      await this.prismaService.$transaction(async (tx) => {
        const table = await tx.invitationSeatingTable.findFirst({
          where: { id: tableId, invitationId: wedding.id },
          select: { id: true, capacity: true },
        });
        if (!table) throw new NotFoundException('Table not found.');
        if (seatNumber > table.capacity) {
          throw new BadRequestException('That seat does not exist.');
        }

        const rsvp = await tx.invitationRSVP.findFirst({
          where: { id: rsvpId, invitationId: wedding.id },
          select: RSVP_SELECT,
        });
        if (!rsvp) throw new NotFoundException('Guest not found.');
        if (personIndex >= personCount(rsvp)) {
          throw new BadRequestException(
            'Only guests who are attending can be seated.',
          );
        }

        const mine = await tx.invitationSeatAssignment.findFirst({
          where: { rsvpId, personIndex },
        });
        const occupant = await tx.invitationSeatAssignment.findFirst({
          where: { seatingTableId: tableId, seatNumber },
          include: { InvitationRSVP: { select: RSVP_SELECT } },
        });
        if (occupant && mine && occupant.id === mine.id) return;

        // A concurrent request may have removed the row since it was read.
        const remove = async (id: number) => {
          const { count } = await tx.invitationSeatAssignment.deleteMany({
            where: { id },
          });
          if (count === 0) {
            throw new ConflictException(
              'That seat was just changed. Please try again.',
            );
          }
        };
        if (mine) await remove(mine.id);
        if (occupant) await remove(occupant.id);
        await tx.invitationSeatAssignment.create({
          data: { seatingTableId: tableId, seatNumber, rsvpId, personIndex },
        });
        // Only a person who can still be seated swaps back; a leftover seat
        // (declined, out of range, legacy) is simply dropped.
        if (
          mine &&
          mine.seatNumber != null &&
          occupant &&
          occupant.rsvpId != null &&
          occupant.personIndex != null &&
          occupant.personIndex >= 0 &&
          occupant.InvitationRSVP &&
          occupant.personIndex < personCount(occupant.InvitationRSVP)
        ) {
          await tx.invitationSeatAssignment.create({
            data: {
              seatingTableId: mine.seatingTableId,
              seatNumber: mine.seatNumber,
              rsvpId: occupant.rsvpId,
              personIndex: occupant.personIndex,
            },
          });
        }
      });
    } catch (error) {
      if ((error as { code?: string })?.code === 'P2002') {
        throw new ConflictException(
          'That seat was just taken. Please try again.',
        );
      }
      throw error;
    }
    return { assigned: true };
  }

  async unassign(
    uniqueId: string,
    userId: number,
    rsvpId: number,
    personIndex: number,
  ): Promise<{ unassigned: true }> {
    const wedding = await this.writable(uniqueId, userId);
    const rsvp = await this.prismaService.invitationRSVP.findFirst({
      where: { id: rsvpId, invitationId: wedding.id },
      select: { id: true },
    });
    if (!rsvp) throw new NotFoundException('Guest not found.');
    await this.prismaService.invitationSeatAssignment.deleteMany({
      where: { rsvpId, personIndex },
    });
    return { unassigned: true };
  }
}
