import { SeatRsvp } from './seat-people';
import { syncSeatsForRsvp } from './seat-sync';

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

describe('syncSeatsForRsvp', () => {
  const fakePrisma = {
    invitationSeatAssignment: {
      findMany: jest.fn(),
      deleteMany: jest.fn(),
      updateMany: jest.fn(),
    },
  };
  const seats = fakePrisma.invitationSeatAssignment;

  beforeEach(() => jest.resetAllMocks());

  it('no seats: no writes', async () => {
    seats.findMany.mockResolvedValue([]);
    await syncSeatsForRsvp(
      fakePrisma as any,
      9,
      rsvp(),
      rsvp({ attending: false }),
    );
    expect(seats.deleteMany).not.toHaveBeenCalled();
    expect(seats.updateMany).not.toHaveBeenCalled();
  });

  it('removes and moves what reconcile says', async () => {
    seats.findMany.mockResolvedValue([
      { personIndex: 1 },
      { personIndex: 2 },
      { personIndex: 3 },
    ]);
    await syncSeatsForRsvp(
      fakePrisma as any,
      9,
      rsvp({ pax: 4, companionList: people('A A', 'B B', 'C C') }),
      rsvp({ pax: 3, companionList: people('A A', 'C C') }),
    );
    expect(seats.deleteMany).toHaveBeenCalledWith({
      where: { rsvpId: 9, personIndex: { in: [2] } },
    });
    expect(seats.updateMany).toHaveBeenCalledWith({
      where: { rsvpId: 9, personIndex: 3 },
      data: { personIndex: 2 },
    });
    // The seat is freed before someone moves into its index.
    expect(seats.deleteMany.mock.invocationCallOrder[0]).toBeLessThan(
      seats.updateMany.mock.invocationCallOrder[0],
    );
  });

  // Replays the writes on a set of indices, failing like the UNIQUE
  // (rsvpId, personIndex) key would.
  const replay = (start: number[]) => {
    const taken = new Set(start);
    for (const [arg] of seats.deleteMany.mock.calls) {
      for (const i of arg.where.personIndex.in) taken.delete(i);
    }
    for (const [arg] of seats.updateMany.mock.calls) {
      const { personIndex: from } = arg.where;
      const { personIndex: to } = arg.data;
      if (taken.has(to)) throw new Error(`index ${to} is taken`);
      taken.delete(from);
      taken.add(to);
    }
    return [...taken].sort((a, b) => a - b);
  };

  it('a name added in front moves seats down without a clash', async () => {
    seats.findMany.mockResolvedValue([{ personIndex: 1 }, { personIndex: 2 }]);
    await syncSeatsForRsvp(
      fakePrisma as any,
      9,
      rsvp({ pax: 4, companionList: people('A A', 'B B') }),
      rsvp({ pax: 4, companionList: people('X X', 'A A', 'B B') }),
    );
    expect(replay([1, 2])).toEqual([2, 3]);
  });

  it('two swapped names swap their seats without a clash', async () => {
    seats.findMany.mockResolvedValue([{ personIndex: 1 }, { personIndex: 2 }]);
    await syncSeatsForRsvp(
      fakePrisma as any,
      9,
      rsvp({ pax: 3, companionList: people('A A', 'B B') }),
      rsvp({ pax: 3, companionList: people('B B', 'A A') }),
    );
    expect(seats.deleteMany).not.toHaveBeenCalled();
    expect(replay([1, 2])).toEqual([1, 2]);
    // The seat of A A (index 1) ends at index 2.
    const moves = seats.updateMany.mock.calls.map(([a]) => [
      a.where.personIndex,
      a.data.personIndex,
    ]);
    let a = 1;
    for (const [from, to] of moves) if (from === a) a = to;
    expect(a).toBe(2);
  });

  it('three names rotated move their seats round without a clash', async () => {
    seats.findMany.mockResolvedValue([
      { personIndex: 1 },
      { personIndex: 2 },
      { personIndex: 3 },
    ]);
    await syncSeatsForRsvp(
      fakePrisma as any,
      9,
      rsvp({ pax: 4, companionList: people('A A', 'B B', 'C C') }),
      rsvp({ pax: 4, companionList: people('C C', 'A A', 'B B') }),
    );
    expect(seats.deleteMany).not.toHaveBeenCalled();
    expect(replay([1, 2, 3])).toEqual([1, 2, 3]);
    // Follow each seat through the moves: A A 1 -> 2, B B 2 -> 3, C C 3 -> 1.
    const moves = seats.updateMany.mock.calls.map(([a]) => [
      a.where.personIndex,
      a.data.personIndex,
    ]);
    const follow = (start: number) => {
      let at = start;
      for (const [from, to] of moves) if (from === at) at = to;
      return at;
    };
    expect([follow(1), follow(2), follow(3)]).toEqual([2, 3, 1]);
  });
});
