import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from 'src/prisma/prisma.service';
import { BILLING_SELECT } from '../sub/sub.helper';
import { CreateSeatingTableDto, UpdateSeatingTableDto } from './seating.dto';

const LOCKED = 'Purchase a plan to use seating tables.';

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
        capacity: body.capacity,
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
}
