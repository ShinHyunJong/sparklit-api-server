import { fullName, matchGuests, normalizeName } from './guest-match';

let nextId = 1;
const guest = (
  firstName: string | null,
  lastName: string | null,
  extra: any = {},
) => ({
  id: nextId++,
  firstName,
  middleName: null,
  lastName,
  linkedRsvpId: null,
  linkedAs: null,
  linkedCompanionIndex: null,
  rejectedMatches: null,
  ...extra,
});
const rsvp = (extra: any = {}) => ({
  id: nextId++,
  name: null,
  firstName: null,
  middleName: null,
  lastName: null,
  guestNameList: null,
  companionList: null,
  attending: true,
  subTitle: null,
  createdAt: new Date('2026-12-01T00:00:00Z'),
  ...extra,
});
const structured = (firstName: string, lastName: string, extra: any = {}) =>
  rsvp({ firstName, lastName, name: `${firstName} ${lastName}`, ...extra });

describe('guest-match', () => {
  beforeEach(() => {
    nextId = 1;
  });

  it('normalizes case, spaces, accents and punctuation', () => {
    expect(normalizeName('  MARÍA   c. ')).toBe('maria c');
  });

  it('joins name parts, skipping empty ones', () => {
    expect(
      fullName({ firstName: ' Maria ', middleName: '', lastName: 'Santos' }),
    ).toBe('Maria Santos');
    expect(
      fullName({ firstName: 'Maria', middleName: 'Cruz', lastName: 'Santos' }),
    ).toBe('Maria Cruz Santos');
  });

  it('matches a structured responder on first and last name', () => {
    const g = guest('Maria', 'Santos');
    const r = structured(' maría ', 'SANTOS');
    const { matches } = matchGuests([g], [r]);
    expect(matches.get(g.id)).toEqual(
      expect.objectContaining({
        rsvpId: r.id,
        as: 'main',
        companionIndex: null,
        manual: false,
      }),
    );
  });

  it('does not require the middle name', () => {
    const g = guest('Maria', 'Santos', { middleName: 'Cruz' });
    const r = structured('Maria', 'Santos');
    expect(matchGuests([g], [r]).matches.get(g.id)?.rsvpId).toBe(r.id);
  });

  it('does not match a structured responder with a different last name', () => {
    const g = guest('Maria', 'Santos');
    expect(matchGuests([g], [structured('Maria', 'Reyes')]).matches.size).toBe(
      0,
    );
  });

  it.each([
    'Maria Santos',
    'Maria Cruz Santos',
    'Dr. Maria C. Santos Jr.',
    'MARIA  SANTOS',
  ])('matches the legacy single name "%s"', (name) => {
    const g = guest('Maria', 'Santos');
    const r = rsvp({ name });
    expect(matchGuests([g], [r]).matches.get(g.id)?.rsvpId).toBe(r.id);
  });

  it.each(['Maria Santos Reyes', 'Ana Maria Santos', 'Maria', 'Santos'])(
    'does not match the legacy single name "%s"',
    (name) => {
      const g = guest('Maria', 'Santos');
      expect(matchGuests([g], [rsvp({ name })]).matches.size).toBe(0);
    },
  );

  it('matches a two-word first name against a legacy name', () => {
    const g = guest('Mary Ann', 'Santos');
    const r = rsvp({ name: 'Mary Ann Santos' });
    expect(matchGuests([g], [r]).matches.get(g.id)?.rsvpId).toBe(r.id);
  });

  it('matches a structured companion with its index', () => {
    const g = guest('Juan', 'Santos');
    const r = structured('Maria', 'Santos', {
      companionList: [
        { firstName: 'Ana', lastName: 'Lim' },
        { firstName: 'Juan', middleName: 'C', lastName: 'Santos' },
      ],
      guestNameList: JSON.stringify(['Ana Lim', 'Juan C Santos']),
    });
    expect(matchGuests([g], [r]).matches.get(g.id)).toEqual(
      expect.objectContaining({
        rsvpId: r.id,
        as: 'companion',
        companionIndex: 1,
        name: 'Juan C Santos',
      }),
    );
  });

  it('matches a legacy companion from guestNameList', () => {
    const g = guest('Juan', 'Santos');
    const r = rsvp({
      name: 'Maria Santos',
      guestNameList: JSON.stringify(['Juan Cruz Santos']),
    });
    expect(matchGuests([g], [r]).matches.get(g.id)).toEqual(
      expect.objectContaining({
        rsvpId: r.id,
        as: 'companion',
        companionIndex: 0,
      }),
    );
  });

  it('matches the responder of a not-attending RSVP', () => {
    const g = guest('Maria', 'Santos');
    const r = structured('Maria', 'Santos', { attending: false });
    expect(matchGuests([g], [r]).matches.get(g.id)?.rsvpId).toBe(r.id);
  });

  it('prefers the newest response when the same person replied twice', () => {
    const g = guest('Maria', 'Santos');
    const older = structured('Maria', 'Santos', {
      createdAt: new Date('2026-11-01'),
    });
    const newer = structured('Maria', 'Santos', {
      createdAt: new Date('2026-11-20'),
      attending: false,
    });
    const { matches, unmatched } = matchGuests([g], [older, newer]);
    expect(matches.get(g.id)?.rsvpId).toBe(newer.id);
    expect(unmatched).toEqual([
      expect.objectContaining({ rsvpId: older.id, as: 'main' }),
    ]);
  });

  it('matches nobody when two guests share first and last name without middles', () => {
    const a = guest('Maria', 'Santos');
    const b = guest('Maria', 'Santos');
    expect(
      matchGuests([a, b], [structured('Maria', 'Santos')]).matches.size,
    ).toBe(0);
  });

  it('never uses the middle name: namesakes stay unmatched even with middles', () => {
    const a = guest('Maria', 'Santos', { middleName: 'Cruz' });
    const b = guest('Maria', 'Santos', { middleName: 'Reyes' });
    const rCruz = structured('Maria', 'Santos', { middleName: 'Cruz' });
    const rReyes = rsvp({ name: 'Maria Reyes Santos' });
    expect(matchGuests([a, b], [rCruz, rReyes]).matches.size).toBe(0);
  });

  it('never assigns one person to two guests', () => {
    const a = guest('Maria', 'Santos');
    const b = guest('Maria Cruz', 'Santos');
    const r = rsvp({ name: 'Maria Cruz Santos' });
    const { matches } = matchGuests([a, b], [r]);
    expect([...matches.values()].filter((m) => m.rsvpId === r.id)).toHaveLength(
      1,
    );
  });

  it('applies a manual link first and keeps that person out of auto matching', () => {
    const r = rsvp({ name: 'Mimi S.' });
    const other = structured('Maria', 'Santos');
    const manual = guest('Paolo', 'Reyes', {
      linkedRsvpId: other.id,
      linkedAs: 'main',
    });
    const auto = guest('Maria', 'Santos');
    const { matches, unmatched } = matchGuests([manual, auto], [r, other]);
    expect(matches.get(manual.id)).toEqual(
      expect.objectContaining({ rsvpId: other.id, as: 'main', manual: true }),
    );
    expect(matches.has(auto.id)).toBe(false);
    expect(unmatched).toEqual([expect.objectContaining({ rsvpId: r.id })]);
  });

  it('applies a manual companion link by index', () => {
    const r = rsvp({
      name: 'Maria Santos',
      guestNameList: JSON.stringify(['Lola', 'Tito Boy']),
    });
    const g = guest('Roberto', 'Lim', {
      linkedRsvpId: r.id,
      linkedAs: 'companion',
      linkedCompanionIndex: 1,
    });
    expect(matchGuests([g], [r]).matches.get(g.id)).toEqual(
      expect.objectContaining({
        as: 'companion',
        companionIndex: 1,
        name: 'Tito Boy',
        manual: true,
      }),
    );
  });

  it('ignores a manual link whose response or companion no longer exists', () => {
    const r = structured('Maria', 'Santos');
    const gone = guest('Maria', 'Santos', {
      linkedRsvpId: 999,
      linkedAs: 'main',
    });
    const badIndex = guest('Ana', 'Lim', {
      linkedRsvpId: r.id,
      linkedAs: 'companion',
      linkedCompanionIndex: 3,
    });
    const { matches } = matchGuests([gone, badIndex], [r]);
    expect(matches.get(gone.id)).toEqual(
      expect.objectContaining({ rsvpId: r.id, manual: false }),
    );
    expect(matches.has(badIndex.id)).toBe(false);
  });

  it('skips legacy guest rows without a first name', () => {
    const g = guest(null, null);
    expect(
      matchGuests([g], [rsvp({ name: 'Maria Santos' })]).matches.size,
    ).toBe(0);
  });

  it('lists every unassigned person as unmatched', () => {
    const g = guest('Maria', 'Santos');
    const r = structured('Maria', 'Santos', {
      companionList: [{ firstName: 'Juan', lastName: 'Santos' }],
      guestNameList: JSON.stringify(['Juan Santos']),
    });
    const { unmatched } = matchGuests([g], [r]);
    expect(unmatched).toEqual([
      { rsvpId: r.id, as: 'companion', companionIndex: 0, name: 'Juan Santos' },
    ]);
  });

  // Review fixes

  it('gives a legacy name to the guest it fits exactly, not to a looser fit', () => {
    const loose = guest('Juan', 'Cruz');
    const exact = guest('Juan', 'Dela Cruz');
    const r = rsvp({ name: 'Juan Dela Cruz' });
    const { matches } = matchGuests([loose, exact], [r]);
    expect(matches.get(exact.id)?.rsvpId).toBe(r.id);
    expect(matches.has(loose.id)).toBe(false);
  });

  it('prefers the two-word first name over the one-word namesake', () => {
    const mary = guest('Mary', 'Santos');
    const maryAnn = guest('Mary Ann', 'Santos');
    const r = rsvp({ name: 'Mary Ann Santos' });
    const { matches } = matchGuests([mary, maryAnn], [r]);
    expect(matches.get(maryAnn.id)?.rsvpId).toBe(r.id);
    expect(matches.has(mary.id)).toBe(false);
  });

  it('matches nobody when a legacy name fits two guests equally loosely', () => {
    const a = guest('Juan', 'Cruz');
    const b = guest('Juan Miguel', 'Cruz');
    const r = rsvp({ name: 'Juan Miguel Dela Cruz' });
    expect(matchGuests([a, b], [r]).matches.size).toBe(0);
  });

  it('matches on first and last even when the middle names differ', () => {
    const g = guest('Maria', 'Santos', { middleName: 'Cruz' });
    const r = structured('Maria', 'Santos', { middleName: 'Reyes' });
    expect(matchGuests([g], [r]).matches.get(g.id)?.rsvpId).toBe(r.id);
  });

  it('matches a legacy name whose middle differs from the guest middle', () => {
    const g = guest('Maria', 'Santos', { middleName: 'Cruz' });
    const r = rsvp({ name: 'Maria Reyes Santos' });
    expect(matchGuests([g], [r]).matches.get(g.id)?.rsvpId).toBe(r.id);
  });

  it('treats a middle initial as the same middle name', () => {
    const g = guest('Maria', 'Santos', { middleName: 'Cruz' });
    const r = rsvp({ name: 'Maria C. Santos' });
    expect(matchGuests([g], [r]).matches.get(g.id)?.rsvpId).toBe(r.id);
  });

  it('never auto-matches a person the couple rejected for that guest', () => {
    const wrong = rsvp({
      name: 'Juan Dela Cruz',
      createdAt: new Date('2026-11-20'),
    });
    const right = rsvp({
      name: 'Juan Cruz',
      createdAt: new Date('2026-11-01'),
    });
    const g = guest('Juan', 'Cruz', {
      rejectedMatches: [{ rsvpId: wrong.id, as: 'main', companionIndex: null }],
    });
    const only = matchGuests([g], [wrong]);
    expect(only.matches.size).toBe(0);
    expect(only.unmatched).toHaveLength(1);
    expect(matchGuests([g], [wrong, right]).matches.get(g.id)?.rsvpId).toBe(
      right.id,
    );
  });

  it('ignores the kind of apostrophe and hyphens', () => {
    const g = guest('Anne-Marie', "O'Brien");
    const r = structured('Anne Marie', 'O\u2019Brien');
    expect(matchGuests([g], [r]).matches.get(g.id)?.rsvpId).toBe(r.id);
  });
});
