import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import cryptoRandomString from 'crypto-random-string';
import dayjs from 'dayjs';
import { Prisma } from '../../../generated/prisma/client';
import { copyInS3, deleteFromS3 } from 'src/helpers/s3.helper';
import { PrismaService } from 'src/prisma/prisma.service';
import {
  DEFAULT_WISHLIST_TEXT,
  InvitationService,
} from '../invitation.service';
import {
  CreateSubDto,
  SUB_MAX_PAX_MAX,
  SUB_TITLE_MAX,
  UpdateSubDto,
} from '../dto/sub.dto';
import { SHARED_INVITATION_FIELDS, copiedS3Key } from './sub.helper';

export type SubSummary = {
  id: number;
  title: string;
  order: number;
  uniqueId: string;
  hiddenPlaceIds: number[];
  hiddenPlaceTimeIds: number[];
  rsvpCount: number;
  createdAt: Date;
  /** Private = the link asks for `password` first. Owner-only data. */
  isPrivate: boolean;
  password: string | null;
};

const SUMMARY_INCLUDE = {
  contentInvitation: {
    select: { uniqueId: true, isPasswordProtected: true, universalPassword: true },
  },
  _count: { select: { rsvpList: true } },
} as const;

// Invitation columns a copied Sub does NOT take from its original: identity,
// ownership, wedding facts (read from the original at request time) and the
// legacy password-gate switches, which only apply to the original link.
const NOT_COPIED = new Set<string>([
  'id',
  'uniqueId',
  'userId',
  'createdAt',
  'updatedAt',
  'onboardingCompletedAt',
  'isPublic',
  'isPasswordProtected',
  'universalPassword',
  'guestListEnabled',
  'accessMode',
  ...SHARED_INVITATION_FIELDS,
]);

const ids = (value: unknown): number[] =>
  Array.isArray(value) ? value.map(Number).filter(Number.isInteger) : [];

@Injectable()
export class SubService {
  constructor(
    private readonly prismaService: PrismaService,
    private readonly invitationService: InvitationService,
  ) {}

  private toSummary(row: {
    id: number;
    title: string;
    order: number;
    hiddenPlaceIds: unknown;
    hiddenPlaceTimeIds: unknown;
    createdAt: Date;
    contentInvitation: {
      uniqueId: string | null;
      isPasswordProtected?: boolean | null;
      universalPassword?: string | null;
    };
    _count: { rsvpList: number };
  }): SubSummary {
    return {
      id: row.id,
      title: row.title,
      order: row.order,
      uniqueId: row.contentInvitation.uniqueId ?? '',
      hiddenPlaceIds: ids(row.hiddenPlaceIds),
      hiddenPlaceTimeIds: ids(row.hiddenPlaceTimeIds),
      rsvpCount: row._count.rsvpList,
      createdAt: row.createdAt,
      isPrivate: row.contentInvitation.isPasswordProtected === true,
      password: row.contentInvitation.universalPassword ?? null,
    };
  }

  private normalizeTitle(title: string | undefined): string {
    const trimmed = (title ?? '').trim();
    if (!trimmed || trimmed.length > SUB_TITLE_MAX) {
      throw new BadRequestException(
        `Title is required (up to ${SUB_TITLE_MAX} characters).`,
      );
    }
    return trimmed;
  }

  /**
   * Columns on the Sub's own invitation row that hold its access: Private is
   * the shared-password ("common") gate of that one link.
   */
  private accessColumns(isPrivate: boolean, password?: string) {
    if (!isPrivate) {
      return { isPasswordProtected: false, universalPassword: null };
    }
    const trimmed = (password ?? '').trim();
    if (!trimmed) {
      throw new BadRequestException(
        'Set a password for a private invitation.',
      );
    }
    return {
      isPasswordProtected: true,
      universalPassword: trimmed,
      accessMode: 'common',
    };
  }

  /** The Sub's owner check; returns the Sub row. */
  private async findOwnedSub(subId: number, userId: number) {
    const sub = await this.prismaService.invitationSub.findUnique({
      where: { id: subId },
      include: { invitation: { select: { userId: true, isPublic: true } } },
    });
    if (!sub) throw new NotFoundException('Group invitation not found');
    if (sub.invitation.userId !== userId) {
      throw new ForbiddenException('You do not own this invitation');
    }
    return sub;
  }

  /** Subs of the wedding `uniqueId` belongs to (a Sub uid resolves to its original). */
  async list(uniqueId: string, userId: number): Promise<SubSummary[]> {
    const row = await this.prismaService.invitation.findUnique({
      where: { uniqueId },
      select: {
        id: true,
        userId: true,
        asSub: { select: { invitationId: true } },
      },
    });
    if (!row) throw new NotFoundException('Invitation not found');
    if (row.userId !== userId) {
      throw new ForbiddenException('You do not own this invitation');
    }
    const subs = await this.prismaService.invitationSub.findMany({
      where: { invitationId: row.asSub?.invitationId ?? row.id },
      orderBy: [{ order: 'asc' }, { id: 'asc' }],
      include: SUMMARY_INCLUDE,
    });
    return subs.map((sub) => this.toSummary(sub));
  }

  async create(
    uniqueId: string,
    userId: number,
    dto: CreateSubDto,
  ): Promise<SubSummary> {
    const parent = await this.prismaService.invitation.findUnique({
      where: { uniqueId },
      include: {
        user: { select: { isAdmin: true } },
        asSub: { select: { id: true } },
        invitationCoverPhotoList: true,
        photoList: true,
        dressCodeGroupList: { include: { colors: true } },
        InvitationDressColor: true,
        faqList: true,
        invitationEntourageList: true,
        invitationSponsorList: true,
        InvitationPaymentMethod: true,
      },
    });
    if (!parent) throw new NotFoundException('Invitation not found');
    if (parent.userId !== userId) {
      throw new ForbiddenException('You do not own this invitation');
    }
    if (parent.asSub) {
      throw new BadRequestException(
        'Group invitations can only be created from the original invitation.',
      );
    }
    const title = this.normalizeTitle(dto.title);
    const access = this.accessColumns(dto.isPrivate === true, dto.password);
    const maxPax = dto.rsvpMaxPax;
    if (
      maxPax != null &&
      (!Number.isInteger(maxPax) || maxPax < 1 || maxPax > SUB_MAX_PAX_MAX)
    ) {
      throw new BadRequestException(
        `Max. companions must be between 0 and ${SUB_MAX_PAX_MAX - 1}.`,
      );
    }
    const isPaid = parent.billingStatus === 'PAID';
    if (!isPaid && !parent.user?.isAdmin) {
      throw new ForbiddenException(
        'Group invitations are available after purchase.',
      );
    }
    await this.invitationService.assertNotLocked(uniqueId);

    const newUid = cryptoRandomString({ length: 16 });
    const keyMap =
      dto.mode === 'copy'
        ? await this.copyFiles(parent, newUid)
        : new Map<string, string>();
    const mapKey = <K extends string | null>(key: K): K =>
      (key && keyMap.has(key) ? keyMap.get(key) : key) as K;

    try {
      const created = await this.prismaService.$transaction(async (tx) => {
        const data =
          dto.mode === 'copy'
            ? this.copyableColumns(parent)
            : {
                wishlistText: DEFAULT_WISHLIST_TEXT,
                hasRsvpDeadline: true,
                rsvpDeadline: parent.date
                  ? dayjs(parent.date).startOf('day').toDate()
                  : null,
              };
        const invitation = await tx.invitation.create({
          data: {
            ...data,
            ...(dto.mode === 'copy' && {
              ogImageKey: mapKey(parent.ogImageKey),
              musicKey: mapKey(parent.musicKey),
              musicFileKey: mapKey(parent.musicFileKey),
            }),
            ...access,
            ...(maxPax != null && { rsvpMaxPax: maxPax }),
            uniqueId: newUid,
            userId: parent.userId,
            onboardingCompletedAt: new Date(),
          },
        });
        if (dto.mode === 'copy') {
          await this.copyChildren(tx, parent, invitation.id, newUid, mapKey);
        }
        const { _max } = await tx.invitationSub.aggregate({
          where: { invitationId: parent.id },
          _max: { order: true },
        });
        return tx.invitationSub.create({
          data: {
            invitationId: parent.id,
            contentInvitationId: invitation.id,
            title,
            order: (_max.order ?? -1) + 1,
          },
          include: SUMMARY_INCLUDE,
        });
      });
      return {
        ...this.toSummary(created),
        isPrivate: access.isPasswordProtected,
        password: access.universalPassword,
      };
    } catch (error) {
      await this.deleteKeys([...keyMap.values()]);
      throw error;
    }
  }

  async update(
    subId: number,
    userId: number,
    dto: UpdateSubDto,
  ): Promise<SubSummary> {
    await this.findOwnedSub(subId, userId);
    // Access: switching to Private needs a password; a password alone just
    // replaces the current one.
    const access =
      dto.isPrivate !== undefined
        ? this.accessColumns(dto.isPrivate, dto.password)
        : dto.password !== undefined
          ? { universalPassword: this.accessColumns(true, dto.password).universalPassword }
          : null;
    const updated = await this.prismaService.invitationSub.update({
      where: { id: subId },
      data: {
        ...(dto.title !== undefined && { title: this.normalizeTitle(dto.title) }),
        ...(dto.order !== undefined && { order: dto.order }),
        ...(dto.hiddenPlaceIds !== undefined && {
          hiddenPlaceIds: dto.hiddenPlaceIds,
        }),
        ...(dto.hiddenPlaceTimeIds !== undefined && {
          hiddenPlaceTimeIds: dto.hiddenPlaceTimeIds,
        }),
        ...(access && { contentInvitation: { update: access } }),
      },
      include: SUMMARY_INCLUDE,
    });
    return this.toSummary(updated);
  }

  /** Deletes the Sub and its content; its RSVPs stay (subId → null, subTitle kept). */
  async remove(subId: number, userId: number) {
    const sub = await this.findOwnedSub(subId, userId);
    // With Public off, group invitation links are the only way in; keep at
    // least one so the wedding never ends up with every link closed.
    if (sub.invitation.isPublic === false) {
      const remaining = await this.prismaService.invitationSub.count({
        where: { invitationId: sub.invitationId },
      });
      if (remaining <= 1) {
        throw new BadRequestException(
          'Turn Public on before deleting your last group invitation.',
        );
      }
    }
    await this.invitationService.removeInvitationWithFiles(
      sub.contentInvitationId,
    );
    return { deleted: 1 as const };
  }

  // ─── copy helpers ───

  private copyableColumns(parent: Record<string, unknown>) {
    const data: Record<string, unknown> = {};
    for (const column of Object.values(Prisma.InvitationScalarFieldEnum)) {
      // Null JSON columns cannot be written as plain null; skipping any null
      // leaves the column at its default, which is null for all of them.
      if (NOT_COPIED.has(column) || parent[column] == null) continue;
      data[column] = parent[column];
    }
    return data as Prisma.InvitationUncheckedCreateInput;
  }

  /** Copies every file the Sub will own; returns old key → new key. */
  private async copyFiles(
    parent: {
      uniqueId: string | null;
      ogImageKey: string | null;
      musicKey: string | null;
      musicFileKey: string | null;
      invitationCoverPhotoList: { originalKey: string | null; croppedKey: string | null }[];
      photoList: { originalKey: string | null; croppedKey: string | null; thumbKey: string | null }[];
      dressCodeGroupList: { photoKey: string | null }[];
      InvitationPaymentMethod: { qrImageKey: string | null }[];
    },
    newUid: string,
  ) {
    const sources = [
      parent.ogImageKey,
      parent.musicKey,
      parent.musicFileKey,
      ...parent.invitationCoverPhotoList.flatMap((p) => [p.originalKey, p.croppedKey]),
      ...parent.photoList.flatMap((p) => [p.originalKey, p.croppedKey, p.thumbKey]),
      ...parent.dressCodeGroupList.map((g) => g.photoKey),
      ...parent.InvitationPaymentMethod.map((m) => m.qrImageKey),
    ];
    const keyMap = new Map<string, string>();
    try {
      for (const src of sources) {
        if (!src || keyMap.has(src)) continue;
        const dst = copiedS3Key(src, parent.uniqueId ?? '', newUid);
        if (!dst) continue;
        await copyInS3(src, dst);
        keyMap.set(src, dst);
      }
    } catch (error) {
      await this.deleteKeys([...keyMap.values()]);
      throw error;
    }
    return keyMap;
  }

  private async deleteKeys(keys: string[]) {
    await Promise.all(keys.map((key) => deleteFromS3(key).catch(() => undefined)));
  }

  private async copyChildren(
    tx: Prisma.TransactionClient,
    parent: any,
    invitationId: number,
    newUid: string,
    mapKey: <K extends string | null>(key: K) => K,
  ) {
    const strip = <T extends Record<string, unknown>>(row: T, ...drop: string[]) => {
      const copy: Record<string, unknown> = { ...row };
      for (const key of ['id', 'invitationId', 'createdAt', 'updatedAt', ...drop]) {
        delete copy[key];
      }
      return copy;
    };

    if (parent.invitationCoverPhotoList.length) {
      await tx.invitationCoverPhoto.createMany({
        data: parent.invitationCoverPhotoList.map((p) => ({
          ...strip(p),
          invitationId,
          originalKey: mapKey(p.originalKey),
          croppedKey: mapKey(p.croppedKey),
        })),
      });
    }
    if (parent.photoList.length) {
      await tx.invitationPhoto.createMany({
        data: parent.photoList.map((p) => ({
          ...strip(p),
          invitationId: newUid, // InvitationPhoto references Invitation.uniqueId
          originalKey: mapKey(p.originalKey),
          croppedKey: mapKey(p.croppedKey),
          thumbKey: mapKey(p.thumbKey),
        })),
      });
    }

    const groupIdMap = new Map<number, number>();
    for (const group of parent.dressCodeGroupList) {
      const created = await tx.invitationDressCodeGroup.create({
        data: {
          ...strip(group, 'colors'),
          invitationId,
          photoKey: mapKey(group.photoKey),
        } as Prisma.InvitationDressCodeGroupUncheckedCreateInput,
      });
      groupIdMap.set(group.id, created.id);
    }
    // Group colors and legacy (groupless) colors, each once.
    const colors = new Map<number, any>();
    for (const color of parent.InvitationDressColor) colors.set(color.id, color);
    for (const group of parent.dressCodeGroupList) {
      for (const color of group.colors) colors.set(color.id, color);
    }
    if (colors.size) {
      await tx.invitationDressColor.createMany({
        data: [...colors.values()].map((c) => ({
          ...strip(c, 'groupId'),
          invitationId,
          groupId: c.groupId == null ? null : (groupIdMap.get(c.groupId) ?? null),
        })),
      });
    }

    const simple: [keyof Prisma.TransactionClient, any[]][] = [
      ['invitationFaq', parent.faqList],
      ['invitationEntourage', parent.invitationEntourageList],
      ['invitationSponsor', parent.invitationSponsorList],
    ];
    for (const [model, rows] of simple) {
      if (!rows.length) continue;
      await (tx[model] as any).createMany({
        data: rows.map((row) => ({ ...strip(row), invitationId })),
      });
    }
    if (parent.InvitationPaymentMethod.length) {
      await tx.invitationPaymentMethod.createMany({
        data: parent.InvitationPaymentMethod.map((m) => ({
          ...strip(m),
          invitationId,
          qrImageKey: mapKey(m.qrImageKey),
        })),
      });
    }
  }
}
