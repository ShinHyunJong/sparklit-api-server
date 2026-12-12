import { SeatRsvp } from './seat-people';
import { reconcileSeats } from './seat-reconcile';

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

const three = rsvp({ pax: 4, companionList: people('A A', 'B B', 'C C') });

describe('reconcileSeats', () => {
  it('declined: every seat goes', () =>
    expect(
      reconcileSeats(three, { ...three, attending: false }, [0, 2]),
    ).toEqual({ remove: [0, 2], move: [] }));
  it('nothing changed: nothing happens', () =>
    expect(reconcileSeats(three, three, [0, 1, 3])).toEqual({
      remove: [],
      move: [],
    }));
  it('pax shrinks: seats past the end go', () =>
    expect(
      reconcileSeats(rsvp({ pax: 4 }), rsvp({ pax: 2 }), [0, 1, 3]),
    ).toEqual({ remove: [3], move: [] }));
  it('a name typed into an empty line keeps the seats', () =>
    expect(
      reconcileSeats(
        rsvp({ pax: 3 }),
        rsvp({ pax: 3, companionList: people('A A') }),
        [1, 2],
      ),
    ).toEqual({ remove: [], move: [] }));
  it('middle companion removed: later ones move up, the removed one goes', () =>
    expect(
      reconcileSeats(
        three,
        rsvp({ pax: 3, companionList: people('A A', 'C C') }),
        [1, 2, 3],
      ),
    ).toEqual({ remove: [2], move: [{ from: 3, to: 2 }] }));
  it('duplicate names: nobody inherits a seat', () => {
    const twins = rsvp({ pax: 4, companionList: people('J C', 'J C', 'K K') });
    expect(
      reconcileSeats(
        twins,
        rsvp({ pax: 3, companionList: people('J C', 'K K') }),
        [1, 2, 3],
      ),
    ).toEqual({ remove: [1, 2], move: [{ from: 3, to: 2 }] });
  });
});
