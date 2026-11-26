import { BadRequestException } from '@nestjs/common';

jest.mock('src/helpers/s3.helper', () => ({
  copyInS3: jest.fn(),
  deleteFromS3: jest.fn().mockResolvedValue(undefined),
  upload2S3: jest.fn().mockResolvedValue(undefined),
}));

import { deleteFromS3 } from 'src/helpers/s3.helper';
import { AdminService } from 'src/admin/admin.service';
import { PhotoService } from 'src/photo/photo.service';
import { InvitationService } from '../invitation.service';
import { SubService } from './sub.service';

// A Sub row keeps default billing columns (TRIAL); plan checks must follow
// its original, which is PREMIUM whenever Subs exist.
const PREMIUM_PARENT = { billingStatus: 'PAID', currentPlanCode: 'PREMIUM' };
const subBilling = {
  billingStatus: 'TRIAL',
  currentPlanCode: null,
  asSub: { invitation: PREMIUM_PARENT },
};

describe('Plan checks on a Sub follow the original', () => {
  it('photo upload allows the PREMIUM limit (30) on a Sub', async () => {
    const prisma = {
      invitation: {
        findUnique: jest.fn().mockResolvedValue({ userId: 42, ...subBilling }),
      },
      invitationPhoto: { count: jest.fn().mockResolvedValue(25) },
    };
    const service = new PhotoService(prisma as any);
    const result = service.uploadPhotoList('sub-uid', 42, {
      photoJSON: JSON.stringify([{}]),
      originalPhotos: [],
      croppedPhotos: [],
      thumbnailPhotos: [],
    } as any);
    await expect(result).rejects.not.toThrow(/Photo limit reached/);
  });

  it('custom music upload is allowed on a Sub of a PREMIUM wedding', async () => {
    const prisma = {
      invitation: {
        findUnique: jest.fn().mockResolvedValue({ musicKey: null, ...subBilling }),
        update: jest.fn().mockResolvedValue({}),
      },
    };
    const service = new InvitationService(prisma as any);
    jest.spyOn(service as any, 'assertInvitationOwnership').mockResolvedValue(9);
    jest.spyOn(service as any, 'assertNotLocked').mockResolvedValue(undefined);

    await expect(
      service.uploadMusic('sub-uid', 42, {
        mimeType: 'audio/mpeg',
        originalName: 'song.mp3',
        buffer: Buffer.from(''),
      } as any),
    ).resolves.not.toThrow();
  });
});

describe('Deleting the last Sub while Public is off', () => {
  const prisma = {
    invitationSub: { findUnique: jest.fn(), count: jest.fn() },
  };
  const invitationService = { removeInvitationWithFiles: jest.fn() };
  const service = new SubService(prisma as any, invitationService as any);

  beforeEach(() => jest.clearAllMocks());

  it('is refused so the wedding keeps a working link', async () => {
    prisma.invitationSub.findUnique.mockResolvedValue({
      id: 5,
      invitationId: 1,
      contentInvitationId: 100,
      invitation: { userId: 42, isPublic: false },
    });
    prisma.invitationSub.count.mockResolvedValue(1);

    await expect(service.remove(5, 42)).rejects.toBeInstanceOf(BadRequestException);
    expect(invitationService.removeInvitationWithFiles).not.toHaveBeenCalled();
  });

  it('is allowed while another Sub remains or Public is on', async () => {
    prisma.invitationSub.findUnique.mockResolvedValue({
      id: 5,
      invitationId: 1,
      contentInvitationId: 100,
      invitation: { userId: 42, isPublic: false },
    });
    prisma.invitationSub.count.mockResolvedValue(2);
    await expect(service.remove(5, 42)).resolves.toEqual({ deleted: 1 });
  });
});

describe('Admin deleting an original', () => {
  it('also deletes its Sub content rows and their files', async () => {
    const rows: Record<number, any> = {
      1: { id: 1, ogImageKey: null, musicKey: null, musicFileKey: null, photoList: [], invitationCoverPhotoList: [], subList: [{ contentInvitationId: 100 }] },
      100: { id: 100, ogImageKey: 'invitations/sub/og/a.jpg', musicKey: null, musicFileKey: null, photoList: [], invitationCoverPhotoList: [], subList: [] },
    };
    const prisma = {
      invitation: {
        findUnique: jest.fn(({ where }) => Promise.resolve(rows[where.id] ?? null)),
        delete: jest.fn().mockResolvedValue({}),
      },
    };
    const service = new AdminService(prisma as any, {} as any);

    await service.deleteInvitationByAdmin(1);

    expect(prisma.invitation.delete).toHaveBeenCalledWith({ where: { id: 100 } });
    expect(prisma.invitation.delete).toHaveBeenCalledWith({ where: { id: 1 } });
    expect(deleteFromS3).toHaveBeenCalledWith('invitations/sub/og/a.jpg');
  });
});
