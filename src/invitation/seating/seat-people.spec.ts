import { companionNames, personCount, SeatRsvp } from './seat-people';

const rsvp = (o: Partial<SeatRsvp> = {}): SeatRsvp => ({
  attending: true,
  pax: 1,
  companionList: null,
  guestNameList: null,
  ...o,
});
const people = (...names: string[]) =>
  names.map((n) => ({
    firstName: n.split(' ')[0],
    middleName: null,
    lastName: n.split(' ')[1],
  }));

describe('personCount', () => {
  it('is 0 when not attending', () => {
    expect(personCount(rsvp({ attending: false, pax: 4 }))).toBe(0);
  });
  it('treats a missing pax as 1', () => {
    expect(personCount(rsvp({ pax: null }))).toBe(1);
  });
  it('counts unnamed companions from pax', () => {
    expect(personCount(rsvp({ pax: 4 }))).toBe(4);
  });
  it('lets more names than pax win', () => {
    expect(
      personCount(rsvp({ pax: 2, companionList: people('A B', 'C D', 'E F') })),
    ).toBe(4);
  });
});

describe('companionNames', () => {
  it('joins structured companion names', () => {
    expect(companionNames(rsvp({ companionList: people('Ana Cruz') }))).toEqual([
      'Ana Cruz',
    ]);
  });
  it('falls back to the serialized guestNameList', () => {
    expect(
      companionNames(rsvp({ guestNameList: JSON.stringify(['X Y', ' Z ']) })),
    ).toEqual(['X Y', 'Z']);
  });
});
