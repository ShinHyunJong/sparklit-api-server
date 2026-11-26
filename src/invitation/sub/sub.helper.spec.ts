import {
  SHARED_INVITATION_FIELDS,
  copiedS3Key,
  filterPlaces,
  overlayShared,
} from './sub.helper';

describe('overlayShared', () => {
  it('replaces only shared fields with the original values', () => {
    const result = overlayShared(
      { date: 'sub', greetingTitle: 'S', billingStatus: 'TRIAL' },
      { date: 'p', greetingTitle: 'P', billingStatus: 'PAID' },
    );
    expect(result).toEqual({
      date: 'p',
      greetingTitle: 'S',
      billingStatus: 'PAID',
    });
  });

  it('covers the wedding facts named in the spec', () => {
    for (const field of [
      'date',
      'timezone',
      'brideFirstName',
      'groomDadName',
      'isBrideMomHidden',
      'groomPhone',
      'currentPlanCode',
      'accessEndsAt',
      'watermarkEnabled',
    ]) {
      expect(SHARED_INVITATION_FIELDS).toContain(field);
    }
    expect(SHARED_INVITATION_FIELDS).not.toContain('rsvpMaxPax');
    expect(SHARED_INVITATION_FIELDS).not.toContain('uniqueId');
  });
});

describe('filterPlaces', () => {
  const places = [
    { id: 1, timeList: [{ id: 10 }, { id: 11 }] },
    { id: 2, timeList: [] },
  ];

  it('hides places and times, ignoring ids that no longer exist', () => {
    expect(filterPlaces(places, [2, 999], [11, 777])).toEqual([
      { id: 1, timeList: [{ id: 10 }] },
    ]);
  });

  it('shows everything when the stored JSON is missing or not an array', () => {
    expect(filterPlaces(places, null, 'oops')).toEqual(places);
  });
});

describe('copiedS3Key', () => {
  it('leaves shared assets and empty keys alone', () => {
    expect(copiedS3Key('assets/music/a.mp3', 'a', 'b')).toBeNull();
    expect(copiedS3Key(null, 'a', 'b')).toBeNull();
    expect(copiedS3Key('', 'a', 'b')).toBeNull();
  });

  it('moves an invitation key under the new uid with a fresh suffix', () => {
    const key = copiedS3Key('invitations/a/photos/main/x.jpeg', 'a', 'b');
    expect(key).toMatch(/^invitations\/b\/photos\/main\/x-[a-z0-9]{8}\.jpeg$/);
  });

  it('puts any other key under invitations/<new uid>/copied', () => {
    expect(copiedS3Key('weird/x.png', 'a', 'b')).toMatch(
      /^invitations\/b\/copied\/x-[a-z0-9]{8}\.png$/,
    );
  });
});
