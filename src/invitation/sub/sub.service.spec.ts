import {
  BadRequestException,
  ForbiddenException,
} from '@nestjs/common';

jest.mock('src/helpers/s3.helper', () => ({
  copyInS3: jest.fn().mockResolvedValue(undefined),
  deleteFromS3: jest.fn().mockResolvedValue(undefined),
  upload2S3: jest.fn(),
}));

import { copyInS3, deleteFromS3 } from 'src/helpers/s3.helper';
import { SubService } from './sub.service';

const original = () => ({
  id: 1,
  uniqueId: 'orig',
  userId: 42,
  user: { isAdmin: false },
  asSub: null,
  billingStatus: 'PAID',
  currentPlanCode: 'PREMIUM',
  date: new Date('2027-05-01T00:00:00Z'),
  groomFirstName: 'Juan',
  greetingTitle: 'Welcome',
  templateNo: 3,
  layoutOrder: null,
  isPublic: true,
  ogImageKey: 'invitations/orig/og/custom/og.jpg',
  musicKey: 'assets/music/default.mp3',
  musicFileKey: null,
  invitationCoverPhotoList: [
    { id: 11, invitationId: 1, type: 'main', originalKey: 'invitations/orig/cover/original/a.jpeg', croppedKey: 'invitations/orig/cover/cropped/a.jpeg', cropX: 0, cropY: 0, cropZoom: 1, width: 10, height: 10 },
  ],
  photoList: [
    { id: 21, invitationId: 'orig', order: 0, originalKey: 'invitations/orig/photos/main/p.jpeg', croppedKey: 'invitations/orig/photos/cropped/p.jpeg', thumbKey: 'invitations/orig/photos/thumbnail/p.jpeg', width: 1, height: 1, cropX: 0, cropY: 0, cropZoom: 1, thumbX: 0, thumbY: 0, thumbZoom: 1 },
  ],
  dressCodeGroupList: [
    { id: 31, invitationId: 1, label: 'Ninang', description: null, photoKey: null, order: 0, colors: [{ id: 41, invitationId: 1, groupId: 31, color: '#111111', order: 0, type: null }] },
  ],
  InvitationDressColor: [
    { id: 41, invitationId: 1, groupId: 31, color: '#111111', order: 0, type: null },
    { id: 42, invitationId: 1, groupId: null, color: '#222222', order: 1, type: 'lady' },
  ],
  faqList: [{ id: 51, invitationId: 1, question: 'Q', answer: 'A', order: 0 }],
  invitationEntourageList: [{ id: 61, invitationId: 1, label: 'Best Man', name: 'Pedro', order: 0 }],
  invitationSponsorList: [{ id: 71, invitationId: 1, label: '', labelRight: '', nameLeft: 'X', nameRight: '', order: 0 }],
  InvitationPaymentMethod: [{ id: 81, invitationId: 1, type: 'GCASH', customLabel: null, accountName: 'J', accountNumber: '1', qrImageKey: null, memo: null, order: 0 }],
  placeList: [{ id: 91 }],
});

describe('SubService', () => {
  const tx = {
    invitation: { create: jest.fn() },
    invitationCoverPhoto: { createMany: jest.fn() },
    invitationPhoto: { createMany: jest.fn() },
    invitationDressCodeGroup: { create: jest.fn() },
    invitationDressColor: { createMany: jest.fn() },
    invitationFaq: { createMany: jest.fn() },
    invitationEntourage: { createMany: jest.fn() },
    invitationSponsor: { createMany: jest.fn() },
    invitationPaymentMethod: { createMany: jest.fn() },
    invitationSub: { aggregate: jest.fn(), create: jest.fn() },
  };
  const prisma = {
    ...tx,
    invitation: { ...tx.invitation, findUnique: jest.fn() },
    invitationSub: { ...tx.invitationSub, findUnique: jest.fn() },
    $transaction: jest.fn((fn: (t: typeof tx) => unknown) => fn(tx)),
  };
  const invitationService = {
    assertNotLocked: jest.fn().mockResolvedValue(undefined),
    removeInvitationWithFiles: jest.fn().mockResolvedValue(undefined),
  };
  let service: SubService;

  beforeEach(() => {
    jest.clearAllMocks();
    (copyInS3 as jest.Mock).mockResolvedValue(undefined);
    prisma.invitation.findUnique.mockResolvedValue(original());
    tx.invitation.create.mockImplementation(({ data }) =>
      Promise.resolve({ id: 100, ...data }),
    );
    tx.invitationDressCodeGroup.create.mockResolvedValue({ id: 300 });
    tx.invitationSub.aggregate.mockResolvedValue({ _max: { order: 2 } });
    tx.invitationSub.create.mockImplementation(({ data }) =>
      Promise.resolve({
        id: 5,
        ...data,
        hiddenPlaceIds: null,
        hiddenPlaceTimeIds: null,
        createdAt: new Date(),
        contentInvitation: { uniqueId: 'new' },
        _count: { rsvpList: 0 },
      }),
    );
    service = new SubService(prisma as any, invitationService as any);
  });

  it('refuses when the original is not PAID', async () => {
    prisma.invitation.findUnique.mockResolvedValue({
      ...original(),
      billingStatus: 'TRIAL',
      currentPlanCode: null,
    });
    await expect(
      service.create('orig', 42, { title: 'Friends', mode: 'copy' }),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('refuses a Sub of a Sub and a blank title', async () => {
    prisma.invitation.findUnique.mockResolvedValue({
      ...original(),
      asSub: { id: 9 },
    });
    await expect(
      service.create('sub', 42, { title: 'Friends', mode: 'copy' }),
    ).rejects.toBeInstanceOf(BadRequestException);

    prisma.invitation.findUnique.mockResolvedValue(original());
    await expect(
      service.create('orig', 42, { title: '   ', mode: 'copy' }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('refuses another user', async () => {
    await expect(
      service.create('orig', 7, { title: 'Friends', mode: 'copy' }),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('copy duplicates own content with fresh S3 keys, never places or wedding facts', async () => {
    const result = await service.create('orig', 42, {
      title: ' Friends ',
      mode: 'copy',
    });

    const data = tx.invitation.create.mock.calls[0][0].data;
    const newUid = data.uniqueId;
    expect(newUid).not.toBe('orig');
    expect(data.userId).toBe(42);
    expect(data.onboardingCompletedAt).toBeInstanceOf(Date);
    expect(data.greetingTitle).toBe('Welcome');
    expect(data.templateNo).toBe(3);
    expect(data).not.toHaveProperty('date');
    expect(data).not.toHaveProperty('groomFirstName');
    expect(data).not.toHaveProperty('billingStatus');
    expect(data).not.toHaveProperty('isPublic');
    expect(data).not.toHaveProperty('layoutOrder'); // null JSON is omitted
    expect(data.musicKey).toBe('assets/music/default.mp3');
    expect(data.ogImageKey).toMatch(new RegExp(`^invitations/${newUid}/og/`));

    const photo = tx.invitationPhoto.createMany.mock.calls[0][0].data[0];
    expect(photo.invitationId).toBe(newUid);
    for (const key of [photo.originalKey, photo.croppedKey, photo.thumbKey]) {
      expect(key.startsWith(`invitations/${newUid}/`)).toBe(true);
    }
    const cover = tx.invitationCoverPhoto.createMany.mock.calls[0][0].data[0];
    expect(cover.invitationId).toBe(100);
    expect(cover.croppedKey).not.toBe(original().invitationCoverPhotoList[0].croppedKey);

    const colors = tx.invitationDressColor.createMany.mock.calls[0][0].data;
    expect(colors).toEqual([
      expect.objectContaining({ invitationId: 100, groupId: 300, color: '#111111' }),
      expect.objectContaining({ invitationId: 100, groupId: null, color: '#222222', type: 'lady' }),
    ]);
    expect(tx.invitationFaq.createMany.mock.calls[0][0].data[0]).toMatchObject({ invitationId: 100, question: 'Q' });
    expect(tx.invitationEntourage.createMany).toHaveBeenCalled();
    expect(tx.invitationSponsor.createMany).toHaveBeenCalled();
    expect(tx.invitationPaymentMethod.createMany).toHaveBeenCalled();
    expect(copyInS3).toHaveBeenCalledTimes(6); // og + cover×2 + photo×3

    expect(tx.invitationSub.create.mock.calls[0][0].data).toEqual({
      invitationId: 1,
      contentInvitationId: 100,
      title: 'Friends',
      order: 3,
    });
    expect(result).toMatchObject({ id: 5, title: 'Friends', uniqueId: 'new', rsvpCount: 0, hiddenPlaceIds: [], hiddenPlaceTimeIds: [] });
  });

  it('blank starts from defaults and copies nothing', async () => {
    await service.create('orig', 42, { title: 'Family', mode: 'blank' });

    const data = tx.invitation.create.mock.calls[0][0].data;
    expect(data.greetingTitle).toBeUndefined();
    expect(data.wishlistText).toContain('wishlist');
    expect(copyInS3).not.toHaveBeenCalled();
    expect(tx.invitationPhoto.createMany).not.toHaveBeenCalled();
    expect(tx.invitationDressColor.createMany).not.toHaveBeenCalled();
  });

  it('rsvpMaxPax given at creation overrides the copied value, in both modes', async () => {
    prisma.invitation.findUnique.mockResolvedValue({ ...original(), rsvpMaxPax: 2 });
    await service.create('orig', 42, { title: 'Friends', mode: 'copy', rsvpMaxPax: 5 });
    expect(tx.invitation.create.mock.calls[0][0].data.rsvpMaxPax).toBe(5);

    await service.create('orig', 42, { title: 'Family', mode: 'blank', rsvpMaxPax: 1 });
    expect(tx.invitation.create.mock.calls[1][0].data.rsvpMaxPax).toBe(1);
  });

  it('without rsvpMaxPax a copy keeps the original value', async () => {
    prisma.invitation.findUnique.mockResolvedValue({ ...original(), rsvpMaxPax: 2 });
    await service.create('orig', 42, { title: 'Friends', mode: 'copy' });
    expect(tx.invitation.create.mock.calls[0][0].data.rsvpMaxPax).toBe(2);
  });

  it('refuses an rsvpMaxPax that is not a whole number from 1 to 100', async () => {
    for (const rsvpMaxPax of [0, -1, 1.5, 101]) {
      await expect(
        service.create('orig', 42, { title: 'Friends', mode: 'copy', rsvpMaxPax }),
      ).rejects.toBeInstanceOf(BadRequestException);
    }
    expect(tx.invitation.create).not.toHaveBeenCalled();
  });

  it('a failed S3 copy writes nothing and removes the files already copied', async () => {
    (copyInS3 as jest.Mock)
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error('s3 down'));

    await expect(
      service.create('orig', 42, { title: 'Friends', mode: 'copy' }),
    ).rejects.toThrow('s3 down');

    expect(prisma.$transaction).not.toHaveBeenCalled();
    const firstCopied = (copyInS3 as jest.Mock).mock.calls[0][1];
    expect(deleteFromS3).toHaveBeenCalledWith(firstCopied);
  });

  it('update and remove refuse another user', async () => {
    prisma.invitationSub.findUnique.mockResolvedValue({
      id: 5,
      contentInvitationId: 100,
      invitation: { userId: 42 },
    });
    await expect(service.update(5, 7, { title: 'x' })).rejects.toBeInstanceOf(ForbiddenException);
    await expect(service.remove(5, 7)).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('remove deletes the Sub content row and its files', async () => {
    prisma.invitationSub.findUnique.mockResolvedValue({
      id: 5,
      contentInvitationId: 100,
      invitation: { userId: 42 },
    });
    await expect(service.remove(5, 42)).resolves.toEqual({ deleted: 1 });
    expect(invitationService.removeInvitationWithFiles).toHaveBeenCalledWith(100);
  });

  // Each copy is Public (link opens) or Private (password first).
  describe('access (Public / Private + password)', () => {
    it('a Private copy stores its password on its own invitation row', async () => {
      const result = await service.create('orig', 42, {
        title: 'Friends',
        mode: 'blank',
        isPrivate: true,
        password: ' rose2027 ',
      });
      const data = tx.invitation.create.mock.calls[0][0].data;
      expect(data.isPasswordProtected).toBe(true);
      expect(data.universalPassword).toBe('rose2027');
      expect(data.accessMode).toBe('common');
      expect(result.isPrivate).toBe(true);
      expect(result.password).toBe('rose2027');
    });

    it('a copy is Public by default', async () => {
      const result = await service.create('orig', 42, { title: 'Friends', mode: 'copy' });
      const data = tx.invitation.create.mock.calls[0][0].data;
      expect(data.isPasswordProtected).toBe(false);
      expect(data.universalPassword).toBeNull();
      expect(result.isPrivate).toBe(false);
    });

    it('Private without a password is refused', async () => {
      await expect(
        service.create('orig', 42, { title: 'Friends', mode: 'blank', isPrivate: true, password: '  ' }),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('update switches a copy to Private with a password, and back to Public', async () => {
      prisma.invitationSub.findUnique.mockResolvedValue({
        id: 5, invitationId: 1, contentInvitationId: 100, invitation: { userId: 42, isPublic: true },
      });
      (prisma.invitationSub as any).update = jest.fn().mockResolvedValue({
        id: 5, title: 'Friends', order: 0, hiddenPlaceIds: null, hiddenPlaceTimeIds: null, createdAt: new Date(),
        contentInvitation: { uniqueId: 'new', isPasswordProtected: true, universalPassword: 'pw1' },
        _count: { rsvpList: 0 },
      });

      await service.update(5, 42, { isPrivate: true, password: 'pw1' });
      expect((prisma.invitationSub as any).update.mock.calls[0][0].data.contentInvitation).toEqual({
        update: { isPasswordProtected: true, universalPassword: 'pw1', accessMode: 'common' },
      });

      await service.update(5, 42, { isPrivate: false });
      expect((prisma.invitationSub as any).update.mock.calls[1][0].data.contentInvitation).toEqual({
        update: { isPasswordProtected: false, universalPassword: null },
      });

      await expect(service.update(5, 42, { isPrivate: true })).rejects.toBeInstanceOf(BadRequestException);
    });
  });
});
