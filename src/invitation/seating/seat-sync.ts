import { PrismaService } from 'src/prisma/prisma.service';
import { SeatRsvp } from './seat-people';
import { reconcileSeats } from './seat-reconcile';

/** RSVP를 고치기 직전에 부른다. 좌석이 없으면 아무 쓰기도 하지 않는다. */
export async function syncSeatsForRsvp(
  prisma: Pick<PrismaService, 'invitationSeatAssignment'>,
  rsvpId: number,
  before: SeatRsvp,
  after: SeatRsvp,
): Promise<void> {
  const seats = await prisma.invitationSeatAssignment.findMany({
    where: { rsvpId },
    select: { personIndex: true },
  });
  const seated = seats
    .map((seat) => seat.personIndex)
    .filter((index): index is number => index !== null);
  if (seated.length === 0) return;

  const { remove, move } = reconcileSeats(before, after, seated);

  // Free the seats first: a move may take over a removed person's index.
  if (remove.length > 0) {
    await prisma.invitationSeatAssignment.deleteMany({
      where: { rsvpId, personIndex: { in: remove } },
    });
  }

  // (rsvpId, personIndex) is UNIQUE, so a seat only moves into a free index,
  // lowest target first. Reordered names can also move a seat to a higher
  // index or swap two seats; a swap has no such order, so one seat of it
  // steps aside to a temporary negative index first.
  const taken = new Set(seated.filter((index) => !remove.includes(index)));
  const pending = move.map((m) => ({ ...m })).sort((a, b) => a.to - b.to);
  const setIndex = async (from: number, to: number) => {
    await prisma.invitationSeatAssignment.updateMany({
      where: { rsvpId, personIndex: from },
      data: { personIndex: to },
    });
    taken.delete(from);
    taken.add(to);
  };
  let parked = 0;
  while (pending.length > 0) {
    const next = pending.findIndex(({ to }) => !taken.has(to));
    if (next !== -1) {
      const [{ from, to }] = pending.splice(next, 1);
      await setIndex(from, to);
      continue;
    }
    const inCycle = pending.find(({ from }) =>
      pending.some(({ to }) => to === from),
    );
    if (!inCycle) throw new Error('Seat moves cannot be ordered.');
    parked -= 1;
    await setIndex(inCycle.from, parked);
    inCycle.from = parked;
  }
}
