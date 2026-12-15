import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { CreateInvitationDto } from './dto/create-invitation.dto';
import cryptoRandomString from 'crypto-random-string';
import { PrismaService } from 'src/prisma/prisma.service';
import { Prisma } from '../../generated/prisma/client';
import {
  UpdateInvitationDto,
  UpdateMainPhotoDto,
} from './dto/update-invitation.dto';
import dayjs from 'dayjs';
import { deleteFromS3, upload2S3 } from 'src/helpers/s3.helper';
import { AddRsvpDto, RsvpDto, UpdateRsvpDto } from './dto/rsvp.dto';
import { postRSVPmail } from 'src/utils/mailjet.util';
import { fullName } from './guest/guest-match';
import { syncSeatsForRsvp } from './seating/seat-sync';
import { MemoryStoredFile } from 'nestjs-form-data';
import { getTimezoneByCountry } from 'src/helpers/timezone.helper';
import { formatTimeValue } from 'src/helpers/time.helper';
import { assertAudioMime, assertImageMime } from 'src/helpers/mime.helper';
import { compressOriginal } from 'src/helpers/image.helper';
import { getEffectivePlanFeatures, PLAN_FEATURES } from 'src/constants/planFeatures';
import {
  assertNotSub,
  BILLING_SELECT,
  filterPlaces,
  NOT_SUB,
  overlayShared,
  weddingBilling,
} from './sub/sub.helper';

export const DEFAULT_WISHLIST_TEXT =
  'We’ve put together a small wishlist at [Name] for those who would like to help us fill our new home.';

@Injectable()
export class InvitationService {
  constructor(private readonly prismaService: PrismaService) {}
  // InvitationCoverPhoto.type으로 허용되는 값. 'main'은 템플릿이 쓰는 커버
  // 사진이고 'customMain'은 커스텀 메인 사진 전용이라 서로 독립적이다.
  private static readonly coverPhotoTypes = new Set([
    'main',
    'customMain',
    'end',
    'dressCodeGentleman',
    'dressCodeLady',
    'opening1',
    'opening2',
    'opening3',
  ]);
  private readonly reservedUniqueIds = [
    'studio',
    'auth',
    'my',
    'api',
    'rsvp',
    'invitation',
    'admin',
    '_next',
    'assets',
  ];
  private normalizeUniqueId(value: string) {
    return value.trim().toLowerCase();
  }
  private isReservedUniqueId(value: string) {
    return this.reservedUniqueIds.includes(this.normalizeUniqueId(value));
  }

  /**
   * Verify that the given user owns the invitation. Throws NotFoundException
   * if invitation does not exist, ForbiddenException if owned by another user.
   * Returns the invitation id for convenience.
   */
  private async assertInvitationOwnership(
    uniqueId: string,
    userId: number,
  ): Promise<number> {
    const invitation = await this.prismaService.invitation.findUnique({
      where: { uniqueId },
      select: { id: true, userId: true },
    });
    if (!invitation) {
      throw new NotFoundException('Invitation not found');
    }
    if (invitation.userId !== userId) {
      throw new ForbiddenException('You do not own this invitation');
    }
    return invitation.id;
  }

  /** Trimmed First / Middle / Last, or null unless both First and Last are given. */
  private nameParts(value?: {
    firstName?: string | null;
    middleName?: string | null;
    lastName?: string | null;
  }) {
    const clean = (part?: string | null) =>
      (part ?? '').trim().replace(/\s+/g, ' ');
    const firstName = clean(value?.firstName);
    const lastName = clean(value?.lastName);
    if (!firstName || !lastName) return null;
    return { firstName, middleName: clean(value?.middleName) || null, lastName };
  }

  private serializeGuestNameList(list?: string[] | null) {
    if (!list) return null;
    const normalized = list.map((name) => name.trim()).filter(Boolean);
    if (normalized.length === 0) return null;
    return JSON.stringify(normalized);
  }

  private parseGuestNameList(value?: string | null) {
    if (!value) return [];
    try {
      const parsed = JSON.parse(value);
      if (!Array.isArray(parsed)) return [];
      return parsed.map((name) => String(name).trim()).filter(Boolean);
    } catch {
      return value
        .split(/[\n,]+/)
        .map((name) => name.trim())
        .filter(Boolean);
    }
  }

  private withGuestNameList<T extends { guestNameList?: string | null }>(
    rsvp: T | null,
  ) {
    if (!rsvp) return rsvp;
    return {
      ...rsvp,
      guestNameList: this.parseGuestNameList(rsvp.guestNameList),
    };
  }

  private isInvitationEditLocked(invitation: {
    billingStatus: string | null;
    date: Date | null;
    hasRsvpDeadline?: boolean | null;
    groomFirstName?: string | null;
    brideFirstName?: string | null;
    groomDadName?: string | null;
    groomMomName?: string | null;
    brideDadName?: string | null;
    brideMomName?: string | null;
    placeList?: Array<{ timeList?: Array<{ time?: unknown }> }>;
    photoList?: Array<unknown>;
    _count?: { invitationRSVP?: number };
  }) {
    if (invitation.billingStatus !== 'PAID' || !invitation.date) return false;

    // 1. 결혼일 +1일 경과
    const today = dayjs().startOf('day');
    const lockDate = dayjs(invitation.date).startOf('day').add(1, 'day');
    if (today.isBefore(lockDate)) return false;

    // 2. 사진 1개 이상
    if ((invitation.photoList?.length ?? 0) < 1) return false;

    // 3. 장소 1개 이상
    if ((invitation.placeList?.length ?? 0) < 1) return false;

    // 4. 시간 1개 이상
    const hasTime =
      invitation.placeList?.some((p) =>
        p.timeList?.some((t) => t.time != null),
      ) ?? false;
    if (!hasTime) return false;

    // 5. 신랑/신부 이름
    if (!invitation.groomFirstName?.trim() || !invitation.brideFirstName?.trim())
      return false;

    // 6. 부모님 이름 1명 이상
    const hasParentName = [
      invitation.groomDadName,
      invitation.groomMomName,
      invitation.brideDadName,
      invitation.brideMomName,
    ].some((n) => n?.trim());
    if (!hasParentName) return false;

    return true;
  }

  async assertNotLocked(uniqueId: string) {
    const lockInclude = {
      placeList: { include: { timeList: true } },
      photoList: true,
      _count: { select: { invitationRSVP: true } },
    } as const;
    const row = await this.prismaService.invitation.findUnique({
      where: { uniqueId },
      include: {
        ...lockInclude,
        user: { select: { isAdmin: true } },
        asSub: { include: { invitation: { include: lockInclude } } },
      },
    });
    if (!row || row.user?.isAdmin) return;
    // A Sub follows its original: locked when the original is, and editable
    // only while the original is still PAID.
    const parent = row.asSub?.invitation;
    if (parent && parent.billingStatus !== 'PAID') {
      throw new BadRequestException(
        'Purchase a plan to edit this invitation.',
      );
    }
    const inv = parent ?? row;
    if (this.isInvitationEditLocked(inv)) {
      throw new BadRequestException(
        'This invitation is locked and can no longer be edited.',
      );
    }
  }

  async checkUniqueIdAvailability(value: string, currentUniqueId?: string) {
    const normalized = this.normalizeUniqueId(value);
    const normalizedCurrent = currentUniqueId
      ? this.normalizeUniqueId(currentUniqueId)
      : undefined;
    if (normalizedCurrent && normalized === normalizedCurrent) {
      return { available: true, uniqueId: normalized };
    }
    if (this.isReservedUniqueId(normalized)) {
      return { available: false, uniqueId: normalized };
    }

    const existing = await this.prismaService.invitation.findUnique({
      where: { uniqueId: normalized },
      select: { id: true },
    });
    return { available: !existing, uniqueId: normalized };
  }

  async updateUniqueId(uniqueId: string, newUniqueId: string, userId: number) {
    await this.assertNotLocked(uniqueId);
    const normalized = this.normalizeUniqueId(newUniqueId);
    if (normalized === this.normalizeUniqueId(uniqueId)) {
      return { uniqueId: normalized };
    }
    if (this.isReservedUniqueId(normalized)) {
      throw new BadRequestException('UniqueId reserved');
    }

    const invitation = await this.prismaService.invitation.findFirst({
      where: { uniqueId, userId },
      select: { id: true },
    });
    if (!invitation) {
      throw new NotFoundException('Invitation not found');
    }

    const existing = await this.prismaService.invitation.findUnique({
      where: { uniqueId: normalized },
      select: { id: true },
    });
    if (existing) {
      throw new BadRequestException('UniqueId already exists');
    }

    await this.prismaService.invitation.update({
      where: { id: invitation.id },
      data: { uniqueId: normalized },
    });

    return { uniqueId: normalized };
  }
  async create(userId: number) {
    const uniqueId = cryptoRandomString({ length: 16 });
    const user = await this.prismaService.user.findUnique({
      where: { id: userId },
      select: { country: true },
    });
    const timezone = getTimezoneByCountry(user?.country);
    const weddingDate = dayjs().add(3, 'month').toDate();
    const rsvpDeadline = dayjs(weddingDate).startOf('day').toDate();
    const created = await this.prismaService.invitation.create({
      data: {
        userId,
        uniqueId,
        timezone,
        date: weddingDate,
        rsvpDeadline,
        hasRsvpDeadline: true,
        wishlistText: DEFAULT_WISHLIST_TEXT,
      },
    });
    return created;
  }

  async findAll(userId: number) {
    const invitationList = await this.prismaService.invitation.findMany({
      where: { userId, ...NOT_SUB },
      include: {
        placeList: {
          select: {
            id: true,
            place: { select: { name: true } },
            timeList: { select: { id: true, time: true, name: true } },
          },
        },
        photoList: { select: { id: true } },
        _count: { select: { invitationRSVP: true, subList: true } },
        user: { select: { isAdmin: true } },
      },
    });
    // Each original is a wedding card in the studio: it lists its group
    // invitations (Subs), so it carries the plan, response count and venues.
    return invitationList.map((inv) => {
      const { placeList, photoList, _count, user, ...rest } = inv;
      return {
        ...rest,
        placeList,
        planFeatures: getEffectivePlanFeatures(
          inv.billingStatus,
          inv.currentPlanCode,
        ),
        rsvpResponseCount: _count?.invitationRSVP ?? 0,
        subCount: _count?.subList ?? 0,
        isEditLocked: user?.isAdmin ? false : this.isInvitationEditLocked(inv),
      };
    });
  }

  async getSamplePreviews(uniqueIds: string[]) {
    if (uniqueIds.length === 0) return [];
    const invitations = await this.prismaService.invitation.findMany({
      where: { uniqueId: { in: uniqueIds } },
      select: {
        uniqueId: true,
        groomFirstName: true,
        brideFirstName: true,
        invitationCoverPhotoList: {
          where: { type: 'main' },
          take: 1,
          select: { croppedKey: true },
        },
      },
    });
    return invitations.map((inv) => ({
      uniqueId: inv.uniqueId,
      coupleName: [inv.groomFirstName, inv.brideFirstName].filter(Boolean).join(' & '),
      mainImageKey: inv.invitationCoverPhotoList[0]?.croppedKey ?? null,
    }));
  }

  async findOne(uniqueId: string) {
    const invitation = await this.prismaService.invitation.findUnique({
      where: { uniqueId },
      include: {
        user: {
          select: {
            country: true,
            isAdmin: true,
          },
        },
        placeList: {
          include: {
            place: true,
            timeList: true,
          },
        },
        invitationCoverPhotoList: true,
        InvitationDressColor: {
          orderBy: [{ type: 'asc' }, { order: 'asc' }, { id: 'asc' }],
        },
        dressCodeGroupList: {
          orderBy: [{ order: 'asc' }, { id: 'asc' }],
          include: {
            colors: {
              orderBy: [{ order: 'asc' }, { id: 'asc' }],
              select: { id: true, color: true, order: true },
            },
          },
        },
        faqList: {
          orderBy: [{ order: 'asc' }, { id: 'asc' }],
        },
        invitationEntourageList: {
          orderBy: [{ order: 'asc' }, { id: 'asc' }],
        },
        invitationSponsorList: {
          orderBy: [{ order: 'asc' }, { id: 'asc' }],
        },
        photoList: {
          orderBy: {
            order: 'asc',
          },
        },
        _count: {
          select: {
            invitationRSVP: true,
            subList: true,
          },
        },
        asSub: {
          include: {
            invitation: {
              include: {
                placeList: { include: { place: true, timeList: true } },
                photoList: { select: { id: true } },
                _count: { select: { invitationRSVP: true } },
              },
            },
          },
        },
      },
    });
    if (!invitation) return null;
    const { user, InvitationDressColor, asSub, ...own } = invitation;
    // A Sub shows the wedding facts of its original (see sub.helper).
    const parent = asSub?.invitation;
    const source = parent ?? invitation;
    const timezone =
      source.timezone ?? getTimezoneByCountry(user?.country);

    if (!parent && !invitation.timezone && timezone !== 'UTC') {
      await this.prismaService.invitation.update({
        where: { uniqueId },
        data: { timezone },
      });
    }

    // A Sub's password is owner-only (subs list); keep it out of this
    // unauthenticated read. Guests check it through verify-password.
    if (parent) delete (own as { universalPassword?: unknown }).universalPassword;
    const rest = parent ? overlayShared(own, parent) : own;
    const formattedPlaces = source.placeList?.map((place) => ({
      ...place,
      timeList: place.timeList?.map((timeItem) => ({
        ...timeItem,
        time: formatTimeValue(timeItem.time),
      })),
    }));
    const placeList = asSub
      ? filterPlaces(
          formattedPlaces ?? [],
          asSub.hiddenPlaceIds,
          asSub.hiddenPlaceTimeIds,
        )
      : formattedPlaces;
    const planFeatures = getEffectivePlanFeatures(
      source.billingStatus,
      source.currentPlanCode,
    );
    const { _count, ...body } = rest;
    return {
      ...body,
      _count,
      placeList,
      dressCodeColorList: InvitationDressColor ?? [],
      rsvpResponseCount: source._count?.invitationRSVP ?? 0,
      timezone,
      planFeatures,
      isEditLocked: user?.isAdmin ? false : this.isInvitationEditLocked(source),
      sub: asSub
        ? {
            id: asSub.id,
            title: asSub.title,
            parentUniqueId: parent.uniqueId,
            parentInvitationId: parent.id,
          }
        : null,
      subCount: asSub ? 0 : (invitation._count?.subList ?? 0),
    };
  }

  async updateDressCodeColor(
    uniqueId: string,
    userId: number,
    mainColor: string,
    subColor: string,
    thirdColor: string,
  ) {
    await this.assertInvitationOwnership(uniqueId, userId);
    await this.assertNotLocked(uniqueId);
    const updated = await this.prismaService.invitation.update({
      where: { uniqueId },
      data: {
        dressCodeMainColor: mainColor,
        dressCodeSubColor: subColor,
        dressCodeThirdColor: thirdColor,
      },
    });
    return updated;
  }

  async updateDressCode(
    uniqueId: string,
    userId: number,
    dressCodeGentleman: string,
    dressCodeLady: string,
  ) {
    await this.assertInvitationOwnership(uniqueId, userId);
    await this.assertNotLocked(uniqueId);
    const updated = await this.prismaService.invitation.update({
      where: { uniqueId },
      data: {
        dressCodeGentleman,
        dressCodeLady,
      },
    });
    return updated;
  }

  async updateInvitation(
    uniqueId: string,
    userId: number,
    updateInvitationDto: UpdateInvitationDto,
  ) {
    await this.assertInvitationOwnership(uniqueId, userId);
    await assertNotSub(this.prismaService, uniqueId);
    await this.assertNotLocked(uniqueId);
    const invitation = await this.prismaService.invitation.findUnique({
      where: { uniqueId },
      select: {
        billingStatus: true,
        currentPlanCode: true,
        date: true,
        placeList: {
          select: {
            id: true,
          },
        },
        photoList: {
          select: {
            id: true,
          },
        },
        _count: {
          select: {
            invitationRSVP: true,
          },
        },
      },
    });

    if (!invitation) {
      throw new NotFoundException('Invitation not found');
    }

    const targetDate = dayjs(updateInvitationDto.date);

    const updated = await this.prismaService.invitation.update({
      where: { uniqueId },
      data: {
        ...updateInvitationDto,
        date: targetDate.toDate(),
      },
    });
    return updated;
  }

  async updatePhoto(
    uniqueId: string,
    userId: number,
    body: UpdateMainPhotoDto,
    type: string, // 인자로 구분
  ) {
    await this.assertInvitationOwnership(uniqueId, userId);
    await this.assertNotLocked(uniqueId);
    if (!InvitationService.coverPhotoTypes.has(type)) {
      throw new BadRequestException('Invalid cover photo type');
    }
    const invitation = await this.prismaService.invitation.findUnique({
      where: { uniqueId },
      select: { id: true, ogImageKey: true },
    });
    if (!invitation) {
      throw new NotFoundException('Invitation not found');
    }

    const originalFile = body.originalFile;
    const croppedFile = body.croppedFile;
    assertImageMime(originalFile.mimeType);
    assertImageMime(croppedFile.mimeType);
    const photoJSON = JSON.parse(body.photoJSON);
    const { crop, zoom } = photoJSON;

    // 원본은 최대 1024px로 축소/압축해 보관한다. 커스텀 메인 사진은 이 원본을
    // 그대로 표시하므로, 저장하는 width/height는 클라이언트가 보낸 원본 크기가
    // 아니라 압축 후 실제 크기여야 한다.
    const compressed = await compressOriginal(originalFile.buffer);

    // 파일 이름 랜덤 생성
    const originalName = cryptoRandomString({ length: 16 });
    const croppedName = cryptoRandomString({ length: 16 });
    const croppedExtension = croppedFile.mimeType.split('/')[1];

    // S3 경로 구성 (type에 따라 상위 폴더가 cover / custom-main / opening / end로 분기)
    const folder =
      type === 'main'
        ? 'cover'
        : type === 'customMain'
          ? 'custom-main'
          : type?.startsWith('opening')
            ? 'opening'
            : 'end';

    // compressOriginal은 항상 jpeg로 인코딩하므로 확장자를 고정한다
    const originalKey = `invitations/${uniqueId}/${folder}/original/${originalName}.jpeg`;
    const croppedKey = `invitations/${uniqueId}/${folder}/cropped/${croppedName}.${croppedExtension}`;

    // S3 업로드
    await upload2S3(originalKey, compressed.buffer);
    await upload2S3(croppedKey, croppedFile.buffer);

    // 해당 타입의 기존 데이터가 있는지 확인
    const invitationCover =
      await this.prismaService.invitationCoverPhoto.findFirst({
        where: { type, invitation: { uniqueId } },
      });
    const shouldSyncOgWithMain =
      type === 'main' &&
      (!invitation.ogImageKey ||
        invitationCover?.croppedKey === invitation.ogImageKey);

    const photoData = {
      originalKey,
      croppedKey,
      cropX: crop.x,
      cropY: crop.y,
      cropZoom: zoom,
      width: compressed.width,
      height: compressed.height,
    };

    if (!invitationCover) {
      // 신규 생성
      const created = await this.prismaService.invitationCoverPhoto.create({
        data: {
          invitation: { connect: { uniqueId } },
          type,
          ...photoData,
        },
      });
      if (shouldSyncOgWithMain) {
        await this.prismaService.invitation.update({
          where: { id: invitation.id },
          data: { ogImageKey: created.croppedKey },
        });
      }
      return created;
    } else {
      // 기존 데이터 업데이트
      const updated = await this.prismaService.invitationCoverPhoto.update({
        where: { id: invitationCover.id },
        data: photoData,
      });

      // 기존 크롭 이미지는 S3에서 삭제하여 용량 관리
      await deleteFromS3(invitationCover.croppedKey);
      if (shouldSyncOgWithMain) {
        await this.prismaService.invitation.update({
          where: { id: invitation.id },
          data: { ogImageKey: updated.croppedKey },
        });
      }
      return updated;
    }
  }

  async deleteCoverPhoto(uniqueId: string, type: string, userId: number) {
    await this.assertNotLocked(uniqueId);
    if (!InvitationService.coverPhotoTypes.has(type)) {
      throw new BadRequestException('Invalid cover photo type');
    }

    const invitation = await this.prismaService.invitation.findFirst({
      where: { uniqueId, userId },
    });
    if (!invitation) {
      throw new NotFoundException('Invitation not found');
    }

    const coverPhoto = await this.prismaService.invitationCoverPhoto.findFirst({
      where: { type, invitationId: invitation.id },
    });

    if (!coverPhoto) {
      return { deleted: 0 };
    }

    if (coverPhoto.originalKey) {
      await deleteFromS3(coverPhoto.originalKey);
    }
    if (coverPhoto.croppedKey) {
      await deleteFromS3(coverPhoto.croppedKey);
    }
    if (type === 'main' && invitation.ogImageKey === coverPhoto.croppedKey) {
      await this.prismaService.invitation.update({
        where: { id: invitation.id },
        data: { ogImageKey: null },
      });
    }

    await this.prismaService.invitationCoverPhoto.delete({
      where: { id: coverPhoto.id },
    });

    return { deleted: 1 };
  }

  async updateGreeting(
    uniqueId: string,
    userId: number,
    title: string,
    content: string,
  ) {
    await this.assertInvitationOwnership(uniqueId, userId);
    await this.assertNotLocked(uniqueId);
    const updated = await this.prismaService.invitation.update({
      where: { uniqueId },
      data: {
        greetingTitle: title,
        greetingContent: content,
      },
    });
    return updated;
  }

  remove(id: number) {
    return `This action removes a #${id} invitation`;
  }

  async updateTemplateNo(uniqueId: string, userId: number, templateNo: number) {
    await this.assertInvitationOwnership(uniqueId, userId);
    await this.assertNotLocked(uniqueId);
    await this.prismaService.invitation.update({
      where: {
        uniqueId,
      },
      data: {
        templateNo,
      },
    });
  }

  /**
   * 메인 영역을 업로드한 커버 사진 한 장으로만 렌더링할지 토글한다.
   * templateNo는 건드리지 않으므로 토글을 끄면 이전 템플릿이 그대로 복원된다.
   */
  async updateCustomMainPhoto(
    uniqueId: string,
    userId: number,
    useCustomMainPhoto: boolean,
  ) {
    await this.assertInvitationOwnership(uniqueId, userId);
    await this.assertNotLocked(uniqueId);
    await this.prismaService.invitation.update({
      where: {
        uniqueId,
      },
      data: {
        useCustomMainPhoto,
      },
    });
  }

  async updateColor(
    uniqueId: string,
    userId: number,
    type: string,
    color: string,
  ) {
    await this.assertInvitationOwnership(uniqueId, userId);
    await this.assertNotLocked(uniqueId);
    const colorUpdate = { [type]: color };

    await this.prismaService.invitation.update({
      where: {
        uniqueId,
      },
      data: colorUpdate,
    });
  }

  async updateMusic(uniqueId: string, userId: number, s3Key: string) {
    await this.assertInvitationOwnership(uniqueId, userId);
    await this.assertNotLocked(uniqueId);
    // Preset tracks live under `assets/`. Selecting a preset must clear any
    // previously-uploaded custom track fields so they don't linger as a ghost.
    const isPreset = s3Key.startsWith('assets');
    await this.prismaService.invitation.update({
      where: {
        uniqueId,
      },
      data: isPreset
        ? {
            musicKey: s3Key,
            musicFileKey: null,
            musicFilename: null,
          }
        : {
            musicKey: s3Key,
          },
    });
  }

  async uploadOgImage(
    uniqueId: string,
    userId: number,
    file: MemoryStoredFile,
  ) {
    await this.assertInvitationOwnership(uniqueId, userId);
    await this.assertNotLocked(uniqueId);
    assertImageMime(file.mimeType);
    const invitation = await this.prismaService.invitation.findUnique({
      where: { uniqueId },
      select: { id: true, ogImageKey: true },
    });
    if (!invitation) {
      throw new NotFoundException('Invitation not found');
    }

    const ogImageName = cryptoRandomString({ length: 16 });
    const ogImageKey = `invitations/${uniqueId}/og/custom/${ogImageName}.jpg`;
    await upload2S3(ogImageKey, file.buffer);

    if (invitation.ogImageKey && invitation.ogImageKey !== ogImageKey) {
      await deleteFromS3(invitation.ogImageKey);
    }

    await this.prismaService.invitation.update({
      where: { id: invitation.id },
      data: { ogImageKey },
    });

    return { ogImageKey };
  }

  async deleteOgImage(uniqueId: string, userId: number) {
    await this.assertNotLocked(uniqueId);
    const invitation = await this.prismaService.invitation.findFirst({
      where: { uniqueId, userId },
      select: { id: true, ogImageKey: true },
    });
    if (!invitation) {
      throw new NotFoundException('Invitation not found');
    }
    if (!invitation.ogImageKey) {
      return { deleted: 0 };
    }

    await deleteFromS3(invitation.ogImageKey);
    await this.prismaService.invitation.update({
      where: { id: invitation.id },
      data: { ogImageKey: null },
    });
    return { deleted: 1 };
  }

  async uploadMusic(
    uniqueId: string,
    userId: number,
    file: MemoryStoredFile,
  ) {
    await this.assertInvitationOwnership(uniqueId, userId);
    await this.assertNotLocked(uniqueId);
    assertAudioMime(file.mimeType);
    const prevInvitationMusic = await this.prismaService.invitation.findUnique({
      where: { uniqueId },
      include: {
        asSub: { select: { invitation: { select: BILLING_SELECT } } },
      },
    });
    // A group invitation (Sub) uses its wedding's plan.
    const billing = prevInvitationMusic
      ? weddingBilling(prevInvitationMusic)
      : null;
    const planFeatures = getEffectivePlanFeatures(
      billing?.billingStatus,
      billing?.currentPlanCode,
    );
    if (!planFeatures.allowCustomMusic) {
      throw new BadRequestException(
        'Custom music upload is a Premium feature. Upgrade to access custom music.',
      );
    }
    if (
      prevInvitationMusic.musicKey &&
      !prevInvitationMusic.musicKey.startsWith('assets')
    ) {
      await deleteFromS3(prevInvitationMusic.musicKey);
    }
    const musicName = cryptoRandomString({ length: 16 });
    const musicExtension = file.mimeType.split('/')[1];
    const musicKey = `invitations/${uniqueId}/music/${musicName}.${musicExtension}`;
    await upload2S3(musicKey, file.buffer);
    const updated = await this.prismaService.invitation.update({
      where: { uniqueId },
      data: {
        musicKey,
        musicFileKey: musicKey,
        musicFilename: file.originalName,
      },
    });
    return musicKey;
  }

  async updateSponsor(
    uniqueId: string,
    userId: number,
    primarySponsor: string,
    // Secondary now lives in InvitationSponsor rows. Omitting it leaves the
    // legacy text untouched instead of clearing it.
    secondarySponsor: string | undefined,
    sponsorColumns?: number,
    secondarySponsorColumns?: number,
    primarySponsorRight?: string | null,
    secondarySponsorRight?: string | null,
  ) {
    await this.assertInvitationOwnership(uniqueId, userId);
    await this.assertNotLocked(uniqueId);
    const normalize = (v?: number) =>
      v === 2 ? 2 : v === 1 ? 1 : undefined;
    const primaryColumns = normalize(sponsorColumns);
    const secondaryColumns = normalize(secondarySponsorColumns);
    const updated = await this.prismaService.invitation.update({
      where: { uniqueId },
      data: {
        primarySponsor,
        ...(secondarySponsor !== undefined && { secondarySponsor }),
        ...(primaryColumns !== undefined && {
          sponsorColumns: primaryColumns,
        }),
        ...(secondaryColumns !== undefined && {
          secondarySponsorColumns: secondaryColumns,
        }),
        ...(primarySponsorRight !== undefined && {
          primarySponsorRight: primarySponsorRight,
        }),
        ...(secondarySponsorRight !== undefined && {
          secondarySponsorRight: secondarySponsorRight,
        }),
      },
    });
    return updated;
  }

  async updateEntourage(
    uniqueId: string,
    userId: number,
    body: {
      bestMan: string;
      maidOfHonor: string;
      groomsMen: string;
      bridesMaids: string;
      bestManLabel?: string | null;
      maidOfHonorLabel?: string | null;
      groomsMenLabel?: string | null;
      bridesMaidsLabel?: string | null;
      invitationEntourageList?: Array<{
        label: string;
        name: string;
        order?: number;
      }>;
    },
  ) {
    await this.assertInvitationOwnership(uniqueId, userId);
    await this.assertNotLocked(uniqueId);
    const invitation = await this.prismaService.invitation.findUnique({
      where: { uniqueId },
      select: { id: true },
    });
    if (!invitation) {
      throw new NotFoundException('Invitation not found');
    }

    const sanitizedInvitationEntourageList = (body.invitationEntourageList ?? [])
      .map((item, index) => ({
        label: item.label.trim(),
        name: item.name.trim(),
        order: item.order ?? index,
      }))
      .filter((item) => item.label || item.name)
      .map((item, index) => ({
        ...item,
        order: index,
      }));

    // NOTE: distinguish null (never set, use default) from empty string
    // (explicitly cleared by user, render as blank).
    const normalizeLabel = (value: string | null | undefined) => {
      if (value === undefined) return undefined;
      if (value === null) return null;
      return value.trim();
    };

    await this.prismaService.$transaction([
      this.prismaService.invitation.update({
        where: { uniqueId },
        data: {
          bestMan: body.bestMan,
          maidOfHonor: body.maidOfHonor,
          groomsMen: body.groomsMen,
          bridesMaids: body.bridesMaids,
          bestManLabel: normalizeLabel(body.bestManLabel),
          maidOfHonorLabel: normalizeLabel(body.maidOfHonorLabel),
          groomsMenLabel: normalizeLabel(body.groomsMenLabel),
          bridesMaidsLabel: normalizeLabel(body.bridesMaidsLabel),
        },
      }),
      this.prismaService.invitationEntourage.deleteMany({
        where: { invitationId: invitation.id },
      }),
      ...(sanitizedInvitationEntourageList.length
        ? [
            this.prismaService.invitationEntourage.createMany({
              data: sanitizedInvitationEntourageList.map((item) => ({
                invitationId: invitation.id,
                label: item.label,
                name: item.name,
                order: item.order,
              })),
            }),
          ]
        : []),
    ]);

    return this.findOne(uniqueId);
  }

  async updateSponsorList(
    uniqueId: string,
    userId: number,
    body: {
      invitationSponsorList?: Array<{
        label: string;
        labelRight?: string;
        nameLeft: string;
        nameRight: string;
        order?: number;
      }>;
      secondarySponsorColumns?: number;
    },
  ) {
    await this.assertInvitationOwnership(uniqueId, userId);
    await this.assertNotLocked(uniqueId);
    const invitation = await this.prismaService.invitation.findUnique({
      where: { uniqueId },
      select: { id: true },
    });
    if (!invitation) {
      throw new NotFoundException('Invitation not found');
    }

    // A row survives if it carries a label or a name on either side. Names keep
    // their newlines — several people can share one role.
    const sanitizedSponsorList = (body.invitationSponsorList ?? [])
      .map((item) => ({
        label: (item.label ?? '').trim(),
        labelRight: (item.labelRight ?? '').trim(),
        nameLeft: (item.nameLeft ?? '').trim(),
        nameRight: (item.nameRight ?? '').trim(),
      }))
      .filter(
        (item) =>
          item.label || item.labelRight || item.nameLeft || item.nameRight,
      )
      .map((item, index) => ({ ...item, order: index }));

    await this.prismaService.$transaction([
      ...(body.secondarySponsorColumns !== undefined
        ? [
            this.prismaService.invitation.update({
              where: { uniqueId },
              data: { secondarySponsorColumns: body.secondarySponsorColumns },
            }),
          ]
        : []),
      this.prismaService.invitationSponsor.deleteMany({
        where: { invitationId: invitation.id },
      }),
      ...(sanitizedSponsorList.length
        ? [
            this.prismaService.invitationSponsor.createMany({
              data: sanitizedSponsorList.map((item) => ({
                invitationId: invitation.id,
                label: item.label,
                labelRight: item.labelRight,
                nameLeft: item.nameLeft,
                nameRight: item.nameRight,
                order: item.order,
              })),
            }),
          ]
        : []),
    ]);

    return this.findOne(uniqueId);
  }

  async postRSVP(uniqueId: string, body: RsvpDto) {
    const invitation = await this.prismaService.invitation.findUnique({
      where: {
        uniqueId,
      },
      include: {
        user: {
          select: {
            email: true,
          },
        },
        _count: {
          select: { invitationRSVP: true },
        },
        asSub: {
          select: {
            id: true,
            title: true,
            invitation: {
              select: {
                id: true,
                uniqueId: true,
                billingStatus: true,
                groomFirstName: true,
                brideFirstName: true,
                _count: { select: { invitationRSVP: true } },
              },
            },
          },
        },
      },
    });

    // RSVPs through a Sub link belong to the wedding (the original).
    const sub = invitation.asSub;
    const wedding = sub?.invitation ?? invitation;

    // The form sends First / Middle / Last; older clients send one `name`.
    // Either way `name` (and `guestNameList`) is stored joined, so the RSVP
    // list, exports and mails read the same columns as before.
    const person = this.nameParts(body);
    const guestName = person ? fullName(person) : (body.name ?? '').trim();
    if (!guestName) {
      throw new BadRequestException('Please enter your name.');
    }
    const companions = (body.companionList ?? [])
      .map((companion) => this.nameParts(companion))
      .filter(Boolean);
    // `name` is VARCHAR(100); three 50-character parts could overflow it.
    const tooLong = [guestName, ...companions.map((c) => fullName(c))].some(
      (name) => name.length > 100,
    );
    if (tooLong) {
      throw new BadRequestException('That name is too long.');
    }

    if (wedding.billingStatus !== 'PAID') {
      const currentCount = wedding._count?.invitationRSVP ?? 0;
      if (currentCount >= 5) {
        throw new BadRequestException(
          'RSVP limit reached. Upgrade your plan to receive more responses.',
        );
      }
    }

    await this.prismaService.invitationRSVP.create({
      data: {
        invitationId: wedding.id,
        subId: sub?.id ?? null,
        subTitle: sub?.title ?? null,
        guestGroupId: body.guestGroupId ?? null,
        name: guestName,
        firstName: person?.firstName ?? null,
        middleName: person?.middleName ?? null,
        lastName: person?.lastName ?? null,
        ...(companions.length > 0 && { companionList: companions }),
        email: body.email,
        side: body.side,
        phone: body.phone,
        attending: body.attending,
        pax: body.pax ?? null,
        remark: body.remark ?? null,
        food: body.food ?? null,
        guestNameList: this.serializeGuestNameList(
          companions.length > 0
            ? companions.map((companion) => fullName(companion))
            : body.guestNameList,
        ),
      },
    });

    // Update guest group RSVP status if linked
    if (body.guestGroupId) {
      await this.prismaService.invitationGuestGroup.update({
        where: { id: body.guestGroupId },
        data: {
          rsvpStatus: body.attending ? 'ACCEPTED' : 'DECLINED',
          rsvpAt: new Date(),
        },
      }).catch(() => {}); // best effort
    }

    const name = `${wedding.groomFirstName} & ${wedding.brideFirstName}`;
    const result = await postRSVPmail(invitation.user.email, name, {
      attendanceStatus: body.attending ? 'Attending' : 'Not Attending',
      guestName,
      guestEmail: body.email,
      guestPhone: body.phone,
      submittedAt: dayjs().format('YYYY-MM-DD HH:mm (Z)'),
      rsvpDashboardUrl: `https://sparklit.co/rsvp?uid=${wedding.uniqueId}`,
    });
    return result;
  }

  /**
   * The couple adds a guest themselves. Stored as a response of the wedding
   * (no group invitation), so it shows in the same list as guests' replies;
   * no notification mail is sent.
   */
  async addRSVP(uniqueId: string, userId: number, body: AddRsvpDto) {
    const wedding = await this.findOwnedWedding(uniqueId, userId);

    const person = this.nameParts(body);
    if (!person) {
      throw new BadRequestException('Please enter a first and last name.');
    }
    const guestName = fullName(person);
    if (guestName.length > 100) {
      throw new BadRequestException('That name is too long.');
    }

    const billing = await this.prismaService.invitation.findUnique({
      where: { id: wedding.id },
      select: {
        billingStatus: true,
        _count: { select: { invitationRSVP: true } },
      },
    });
    if (
      billing?.billingStatus !== 'PAID' &&
      (billing?._count?.invitationRSVP ?? 0) >= 5
    ) {
      throw new BadRequestException(
        'RSVP limit reached. Upgrade your plan to add more guests.',
      );
    }

    const row = await this.prismaService.invitationRSVP.create({
      data: {
        invitationId: wedding.id,
        subId: null,
        name: guestName,
        firstName: person.firstName,
        middleName: person.middleName,
        lastName: person.lastName,
        attending: body.attending,
        pax: body.pax ?? 1,
        phone: body.phone?.trim() || null,
        email: body.email?.trim() || null,
      },
    });
    return this.withGuestNameList(row);
  }

  async getRSVPlist(uniqueId: string, userId: number) {
    const invitation = await this.findOwnedWedding(uniqueId, userId);

    const result = await this.prismaService.invitationRSVP.findMany({
      where: {
        invitationId: invitation.id,
      },
      include: { sub: { select: { title: true } } },
    });
    // Current Sub title first; the stored snapshot once the Sub is deleted.
    return result.map(({ sub, ...item }) =>
      this.withGuestNameList({ ...item, subTitle: sub?.title ?? item.subTitle }),
    );
  }

  /** The wedding (original) a uid belongs to, owned by userId. */
  private async findOwnedWedding(uniqueId: string, userId: number) {
    const row = await this.prismaService.invitation.findFirst({
      where: { uniqueId, userId },
      select: { id: true, asSub: { select: { invitationId: true } } },
    });
    if (!row) {
      throw new NotFoundException('Invitation not found.');
    }
    return { id: row.asSub?.invitationId ?? row.id };
  }

  async deleteRSVP(uniqueId: string, rsvpId: number, userId: number) {
    const invitation = await this.findOwnedWedding(uniqueId, userId);

    const result = await this.prismaService.invitationRSVP.deleteMany({
      where: {
        id: rsvpId,
        invitationId: invitation.id,
      },
    });

    if (result.count === 0) {
      throw new NotFoundException('RSVP not found.');
    }

    return { deleted: result.count };
  }

  async updateRSVP(
    uniqueId: string,
    rsvpId: number,
    userId: number,
    body: UpdateRsvpDto,
  ) {
    const invitation = await this.findOwnedWedding(uniqueId, userId);

    const clean = (part?: string | null) =>
      (part ?? '').trim().replace(/\s+/g, ' ');

    // The RSVP page edits First / Middle / Last. A half-typed name (one part
    // still empty) is kept as typed; the joined `name` is always stored too.
    let partsData:
      | { firstName: string | null; middleName: string | null; lastName: string | null; name: string }
      | undefined;
    if (
      body.firstName !== undefined ||
      body.middleName !== undefined ||
      body.lastName !== undefined
    ) {
      const parts = {
        firstName: clean(body.firstName) || null,
        middleName: clean(body.middleName) || null,
        lastName: clean(body.lastName) || null,
      };
      const joined = fullName(parts);
      if (!joined) throw new BadRequestException('Please enter a name.');
      if (joined.length > 100) {
        throw new BadRequestException('That name is too long.');
      }
      partsData = { ...parts, name: joined };
    }

    let companionsData:
      | { companionList: Prisma.InputJsonValue | typeof Prisma.DbNull; guestNameList: string | null }
      | undefined;
    let companionCount: number | undefined;
    if (body.companionList !== undefined) {
      const companions = (body.companionList ?? [])
        .map((companion) => ({
          firstName: clean(companion?.firstName) || null,
          middleName: clean(companion?.middleName) || null,
          lastName: clean(companion?.lastName) || null,
        }))
        .filter((companion) => fullName(companion));
      if (companions.some((companion) => fullName(companion).length > 100)) {
        throw new BadRequestException('That name is too long.');
      }
      companionCount = companions.length;
      companionsData = {
        companionList: companions.length > 0 ? companions : Prisma.DbNull,
        guestNameList: this.serializeGuestNameList(
          companions.map((companion) => fullName(companion)),
        ),
      };
    }

    // Older clients still send the name and companions as plain text. When
    // either really changes, the structured copies no longer describe the
    // response, so they are dropped and matching falls back to the text.
    const nextGuestNameList =
      companionsData || body.guestNameList === undefined
        ? undefined
        : this.serializeGuestNameList(body.guestNameList);
    const plainName = partsData ? undefined : body.name;
    let nameChanged = false;
    let companionsChanged = false;
    // Manual companion links point at a position in the list.
    let companionLinksStale = false;
    if (
      plainName !== undefined ||
      nextGuestNameList !== undefined ||
      companionsData
    ) {
      const current = await this.prismaService.invitationRSVP.findFirst({
        where: { id: rsvpId, invitationId: invitation.id },
        select: { name: true, guestNameList: true },
      });
      if (!current) throw new NotFoundException('RSVP not found.');
      nameChanged =
        plainName !== undefined &&
        plainName.trim() !== (current.name ?? '').trim();
      companionsChanged =
        nextGuestNameList !== undefined &&
        nextGuestNameList !== (current.guestNameList ?? null);
      companionLinksStale =
        companionsChanged ||
        (companionCount !== undefined &&
          companionCount !==
            this.parseGuestNameList(current.guestNameList).length);
    }

    const updateData = {
      ...(nameChanged && { firstName: null, middleName: null, lastName: null }),
      ...(companionsChanged && { companionList: Prisma.DbNull }),
      name: plainName,
      ...partsData,
      phone: body.phone,
      email: body.email,
      attending:
        typeof body.attending === 'boolean' ? body.attending : undefined,
      pax:
        body.pax === null || typeof body.pax === 'number'
          ? body.pax
          : undefined,
      remark: body.remark,
      food: body.food,
      guestNameList:
        companionsData || body.guestNameList === undefined
          ? undefined
          : body.guestNameList === null
            ? null
            : this.serializeGuestNameList(body.guestNameList),
      ...companionsData,
    };

    const hasUpdates = Object.values(updateData).some(
      (value) => value !== undefined,
    );

    if (!hasUpdates) {
      const existing = await this.prismaService.invitationRSVP.findUnique({
        where: {
          id: rsvpId,
        },
      });
      return this.withGuestNameList(existing);
    }

    // Seats belong to the people of the response. They are freed or moved in
    // the same transaction as the row update, so the seats and the RSVP row
    // commit or roll back together.
    await this.prismaService.$transaction(async (tx) => {
      if (
        updateData.attending !== undefined ||
        updateData.pax !== undefined ||
        updateData.companionList !== undefined ||
        updateData.guestNameList !== undefined
      ) {
        const before = await tx.invitationRSVP.findFirst({
          where: { id: rsvpId, invitationId: invitation.id },
          select: {
            attending: true,
            pax: true,
            companionList: true,
            guestNameList: true,
          },
        });
        if (!before) throw new NotFoundException('RSVP not found.');
        const pick = <T>(next: T | undefined, current: T) =>
          next === undefined ? current : next;
        await syncSeatsForRsvp(tx, rsvpId, before, {
          attending: pick(updateData.attending, before.attending),
          pax: pick(updateData.pax, before.pax),
          companionList:
            updateData.companionList === Prisma.DbNull
              ? null
              : pick(updateData.companionList, before.companionList),
          guestNameList: pick(updateData.guestNameList, before.guestNameList),
        });
      }

      const updatedRows = await tx.invitationRSVP.updateMany({
        where: {
          id: rsvpId,
          invitationId: invitation.id,
        },
        data: updateData,
      });

      if (updatedRows.count === 0) {
        throw new NotFoundException('RSVP not found.');
      }
      return updatedRows;
    });

    if (companionLinksStale) {
      // Manual companion links point at a position in the old list.
      await this.prismaService.invitationGuestGroup.updateMany({
        where: { linkedRsvpId: rsvpId, linkedAs: 'companion' },
        data: { linkedRsvpId: null, linkedAs: null, linkedCompanionIndex: null },
      });
    }

    const updated = await this.prismaService.invitationRSVP.findUnique({
      where: {
        id: rsvpId,
      },
    });
    return this.withGuestNameList(updated);
  }

  async updateNotice(uniqueId: string, userId: number, notice: string) {
    await this.assertInvitationOwnership(uniqueId, userId);
    await this.assertNotLocked(uniqueId);
    const updated = await this.prismaService.invitation.update({
      where: { uniqueId },
      data: {
        notice,
      },
    });
    return updated;
  }

  async updateOpening(
    uniqueId: string,
    userId: number,
    body: {
      openingEnabled?: boolean;
      openingText1?: string | null;
      openingText2?: string | null;
      openingText3?: string | null;
      openingStyle?: {
        type?: string;
        envelopeColor?: string;
        sealColor?: string;
        sealText?: string;
        textColor?: string;
        fontScale?: string;
        textAlign?: string;
      } | null;
    },
  ) {
    await this.assertInvitationOwnership(uniqueId, userId);
    await this.assertNotLocked(uniqueId);
    const normalizeText = (value?: string | null) => {
      if (!value) return null; // nothing typed → the default phrase
      // Spaces only: the author blanked this phrase on purpose. Stored as a
      // single space so it renders empty instead of falling back to default.
      if (!value.trim()) return ' ';
      // Authors may break a phrase into two lines, so newlines survive: each
      // line is trimmed and trailing blank lines dropped, but one leading
      // blank line is kept — it means "show this on the second line".
      const lines = value
        .replace(/\r/g, '')
        .split('\n')
        .map((line) => line.trim());
      while (lines.length > 0 && !lines[lines.length - 1]) lines.pop();
      while (lines.length > 1 && !lines[0] && !lines[1]) lines.shift();
      const text = lines.join('\n');
      return text.trim() ? text.slice(0, 100) : null;
    };
    const updated = await this.prismaService.invitation.update({
      where: { uniqueId },
      data: {
        openingEnabled: body.openingEnabled === true,
        openingText1: normalizeText(body.openingText1),
        openingText2: normalizeText(body.openingText2),
        openingText3: normalizeText(body.openingText3),
        openingStyle: this.normalizeOpeningStyle(body.openingStyle),
      },
    });
    return updated;
  }

  /**
   * Keeps only the recognised presentation options, so a malformed or
   * hand-crafted payload can't put arbitrary JSON on the row. Returns
   * Prisma.JsonNull when nothing valid is left, which clears the column.
   */
  private normalizeOpeningStyle(
    style?: {
      type?: string;
      envelopeColor?: string;
      sealColor?: string;
      sealText?: string;
      textColor?: string;
      fontScale?: string;
      textAlign?: string;
    } | null,
  ) {
    if (!style || typeof style !== 'object') return Prisma.JsonNull;

    const normalized: {
      type?: string;
      envelopeColor?: string;
      sealColor?: string;
      sealText?: string;
      textColor?: string;
      fontScale?: string;
      textAlign?: string;
    } = {};
    // Which opening plays. Omitted = the original photo slideshow.
    if (typeof style.type === 'string' && ['photos', 'envelope'].includes(style.type)) {
      normalized.type = style.type;
    }
    // Envelope opening: paper color, wax seal color and the seal's letters.
    for (const key of ['envelopeColor', 'sealColor'] as const) {
      const value = style[key];
      if (typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value.trim())) {
        normalized[key] = value.trim().toLowerCase();
      }
    }
    if (typeof style.sealText === 'string' && style.sealText.trim()) {
      normalized.sealText = style.sealText.trim().slice(0, 4);
    }
    if (
      typeof style.textColor === 'string' &&
      /^#[0-9a-f]{6}$/i.test(style.textColor.trim())
    ) {
      normalized.textColor = style.textColor.trim().toLowerCase();
    }
    if (
      typeof style.fontScale === 'string' &&
      ['small', 'medium', 'large'].includes(style.fontScale)
    ) {
      normalized.fontScale = style.fontScale;
    }
    if (
      typeof style.textAlign === 'string' &&
      ['left', 'center', 'right'].includes(style.textAlign)
    ) {
      normalized.textAlign = style.textAlign;
    }

    return Object.keys(normalized).length > 0 ? normalized : Prisma.JsonNull;
  }

  async updateMeta(
    uniqueId: string,
    userId: number,
    title?: string,
    description?: string,
  ) {
    await this.assertInvitationOwnership(uniqueId, userId);
    await this.assertNotLocked(uniqueId);
    const updated = await this.prismaService.invitation.update({
      where: { uniqueId },
      data: {
        ...(title !== undefined ? { title } : {}),
        ...(description !== undefined ? { description } : {}),
      },
    });
    return updated;
  }

  async updateRsvpTitle(uniqueId: string, userId: number, rsvpTitle: string) {
    await this.assertInvitationOwnership(uniqueId, userId);
    await this.assertNotLocked(uniqueId);
    const updated = await this.prismaService.invitation.update({
      where: { uniqueId },
      data: {
        rsvpTitle,
      },
    });
    return updated;
  }

  async updateRsvpMaxPax(uniqueId: string, userId: number, rsvpMaxPax: number) {
    await this.assertInvitationOwnership(uniqueId, userId);
    await this.assertNotLocked(uniqueId);
    const updated = await this.prismaService.invitation.update({
      where: { uniqueId },
      data: {
        rsvpMaxPax,
      },
    });
    return updated;
  }

  async updateRsvpDeadline(
    uniqueId: string,
    userId: number,
    rsvpDeadline: string | null,
  ) {
    await this.assertInvitationOwnership(uniqueId, userId);
    await this.assertNotLocked(uniqueId);
    if (rsvpDeadline) {
      const nextDate = new Date(rsvpDeadline);
      if (Number.isNaN(nextDate.getTime())) {
        throw new BadRequestException('Invalid rsvpDeadline value.');
      }
    }
    const updated = await this.prismaService.invitation.update({
      where: { uniqueId },
      data: {
        rsvpDeadline: rsvpDeadline ? new Date(rsvpDeadline) : null,
        hasRsvpDeadline: rsvpDeadline ? true : false,
      },
    });
    return updated;
  }

  async updateHasRsvpDeadline(
    uniqueId: string,
    userId: number,
    hasRsvpDeadline: boolean,
  ) {
    await this.assertInvitationOwnership(uniqueId, userId);
    await this.assertNotLocked(uniqueId);
    const updated = await this.prismaService.invitation.update({
      where: { uniqueId },
      data: {
        hasRsvpDeadline,
      },
    });
    return updated;
  }

  async deleteInvitation(uniqueId: string, userId: number) {
    const invitation = await this.prismaService.invitation.findFirst({
      where: { uniqueId, userId },
      select: {
        id: true,
        subList: { select: { contentInvitationId: true } },
      },
    });

    if (!invitation) {
      throw new NotFoundException('Invitation not found.');
    }

    // Sub content rows are not cascaded by the database (InvitationSub only
    // points at them), so remove them — and their files — first.
    for (const sub of invitation.subList) {
      await this.removeInvitationWithFiles(sub.contentInvitationId);
    }
    await this.removeInvitationWithFiles(invitation.id);
    return { deleted: 1 };
  }

  /** Deletes one Invitation row and the S3 files only it uses. */
  async removeInvitationWithFiles(invitationId: number) {
    const invitation = await this.prismaService.invitation.findUnique({
      where: { id: invitationId },
      include: {
        photoList: true,
        invitationCoverPhotoList: true,
        dressCodeGroupList: { select: { photoKey: true } },
        InvitationPaymentMethod: { select: { qrImageKey: true } },
      },
    });
    if (!invitation) return;

    const rawKeys = [
      invitation.ogImageKey,
      invitation.musicKey,
      invitation.musicFileKey,
      ...invitation.photoList.flatMap((photo) => [
        photo.originalKey,
        photo.croppedKey,
        photo.thumbKey,
      ]),
      ...invitation.invitationCoverPhotoList.flatMap((photo) => [
        photo.originalKey,
        photo.croppedKey,
      ]),
      ...invitation.dressCodeGroupList.map((group) => group.photoKey),
      ...invitation.InvitationPaymentMethod.map((method) => method.qrImageKey),
    ];

    const keysToDelete = [
      ...new Set(
        rawKeys.filter((key): key is string =>
          Boolean(key && !key.startsWith('assets/')),
        ),
      ),
    ];

    await Promise.all(keysToDelete.map((key) => deleteFromS3(key)));
    await this.prismaService.invitation.delete({
      where: { id: invitation.id },
    });
  }

  async updateRsvpDeadlineDesc(
    uniqueId: string,
    userId: number,
    rsvpDeadlineDesc: string,
  ) {
    await this.assertInvitationOwnership(uniqueId, userId);
    await this.assertNotLocked(uniqueId);
    const updated = await this.prismaService.invitation.update({
      where: { uniqueId },
      data: {
        rsvpDeadlineDesc,
      },
    });
    return updated;
  }

  async updateRsvpHasFood(
    uniqueId: string,
    userId: number,
    rsvpHasFood: boolean,
  ) {
    await this.assertInvitationOwnership(uniqueId, userId);
    await this.assertNotLocked(uniqueId);
    const updated = await this.prismaService.invitation.update({
      where: { uniqueId },
      data: {
        rsvpHasFood,
      },
    });
    return updated;
  }

  async updateRsvpPopup(
    uniqueId: string,
    userId: number,
    isRsvpPopup: boolean,
  ) {
    await this.assertInvitationOwnership(uniqueId, userId);
    await this.assertNotLocked(uniqueId);
    const updated = await this.prismaService.invitation.update({
      where: { uniqueId },
      data: {
        isRsvpPopup,
      },
    });
    return updated;
  }

  async layoutOrderUpdate(
    uniqueId: string,
    userId: number,
    layoutOrder: string,
  ) {
    await this.assertInvitationOwnership(uniqueId, userId);
    await this.assertNotLocked(uniqueId);
    const updated = await this.prismaService.invitation.update({
      where: { uniqueId },
      data: {
        layoutOrder: layoutOrder,
      },
    });
    return updated;
  }

  async updateMonetaryGift(
    uniqueId: string,
    userId: number,
    bankAccount: string,
    wishlistText: string,
    wishlistUrl: string,
  ) {
    await this.assertInvitationOwnership(uniqueId, userId);
    await this.assertNotLocked(uniqueId);
    const updated = await this.prismaService.invitation.update({
      where: { uniqueId },
      data: {
        bankAccount,
        wishlistText,
        wishlistUrl,
      },
    });
    return updated;
  }

  async updateFont(uniqueId: string, userId: number, font: string) {
    await this.assertInvitationOwnership(uniqueId, userId);
    await this.assertNotLocked(uniqueId);
    const updated = await this.prismaService.invitation.update({
      where: { uniqueId },
      data: {
        baseFont: font,
      },
    });
    return updated;
  }

  async completeOnboarding(uniqueId: string, userId: number) {
    await this.assertInvitationOwnership(uniqueId, userId);
    const updated = await this.prismaService.invitation.update({
      where: { uniqueId },
      data: {
        onboardingCompletedAt: new Date(),
      },
    });
    return updated;
  }

  async getOnboardingStatus(uniqueId: string, userId: number) {
    await this.assertInvitationOwnership(uniqueId, userId);
    const inv = await this.prismaService.invitation.findUnique({
      where: { uniqueId },
      select: { onboardingCompletedAt: true },
    });
    return {
      completed: !!inv?.onboardingCompletedAt,
      onboardingCompletedAt: inv?.onboardingCompletedAt ?? null,
    };
  }

  async getOnboardingData(uniqueId: string, userId: number) {
    await this.assertInvitationOwnership(uniqueId, userId);
    const inv = await this.prismaService.invitation.findUnique({
      where: { uniqueId },
      select: {
        groomFirstName: true,
        groomLastName: true,
        brideFirstName: true,
        brideLastName: true,
        date: true,
        templateNo: true,
        invitationCoverPhotoList: {
          where: { type: 'main' },
          select: { croppedKey: true },
          take: 1,
        },
        placeList: {
          select: {
            place: {
              select: { name: true, address: true },
            },
            timeList: {
              select: { time: true, name: true },
              orderBy: { id: 'asc' },
              take: 1,
            },
          },
          take: 1,
        },
      },
    });

    if (!inv) {
      throw new NotFoundException('Invitation not found');
    }

    const mainPhoto = inv.invitationCoverPhotoList[0] ?? null;
    const firstPlaceEntry = inv.placeList[0] ?? null;
    const firstPlace = firstPlaceEntry?.place ?? null;
    const firstTime = firstPlaceEntry?.timeList?.[0] ?? null;

    return {
      groomFirstName: inv.groomFirstName ?? '',
      groomLastName: inv.groomLastName ?? '',
      brideFirstName: inv.brideFirstName ?? '',
      brideLastName: inv.brideLastName ?? '',
      date: inv.date ? inv.date.toISOString() : null,
      templateNo: inv.templateNo ?? null,
      mainPhotoCroppedKey: mainPhoto?.croppedKey ?? null,
      placeName: firstPlace?.name ?? null,
      placeAddress: firstPlace?.address ?? null,
      eventName: firstTime?.name ?? null,
      // "HH:MM:SS" string so the client time formatter parses it directly
      // (matches the format the onboarding time input sends).
      eventTime: firstTime?.time ? formatTimeValue(firstTime.time) : null,
    };
  }

  async updateOnboardingStep(
    uniqueId: string,
    userId: number,
    body: {
      groomFirstName?: string;
      groomLastName?: string;
      brideFirstName?: string;
      brideLastName?: string;
      date?: string | null;
      templateNo?: number;
    },
  ) {
    await this.assertInvitationOwnership(uniqueId, userId);
    await this.assertNotLocked(uniqueId);

    const data: Record<string, unknown> = {};
    if (body.groomFirstName !== undefined)
      data.groomFirstName = body.groomFirstName;
    if (body.groomLastName !== undefined)
      data.groomLastName = body.groomLastName;
    if (body.brideFirstName !== undefined)
      data.brideFirstName = body.brideFirstName;
    if (body.brideLastName !== undefined)
      data.brideLastName = body.brideLastName;
    if (body.date !== undefined) {
      data.date = body.date ? new Date(body.date) : null;
    }
    if (body.templateNo !== undefined) data.templateNo = body.templateNo;

    if (Object.keys(data).length === 0) {
      return this.prismaService.invitation.findUnique({ where: { uniqueId } });
    }

    const updated = await this.prismaService.invitation.update({
      where: { uniqueId },
      data,
    });
    return updated;
  }

  async updateEndingText(
    uniqueId: string,
    userId: number,
    endingText: string,
  ) {
    await this.assertInvitationOwnership(uniqueId, userId);
    await this.assertNotLocked(uniqueId);
    const updated = await this.prismaService.invitation.update({
      where: { uniqueId },
      data: {
        endingText,
      },
    });
    return updated;
  }
}
