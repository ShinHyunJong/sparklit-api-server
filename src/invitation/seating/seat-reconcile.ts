import { companionNames, personCount, SeatRsvp } from './seat-people';

export type SeatChange = {
  remove: number[];
  move: { from: number; to: number }[];
};

const occurrences = (names: string[], name: string) =>
  names.reduce((n, x) => (x === name ? n + 1 : n), 0);

/** seated: personIndex values that currently have a seat (0 = respondent). */
export function reconcileSeats(
  before: SeatRsvp,
  after: SeatRsvp,
  seated: number[],
): SeatChange {
  if (!after.attending) return { remove: [...seated], move: [] };

  const oldNames = companionNames(before);
  const newNames = companionNames(after);

  const prefixKept = oldNames.every((name, i) => newNames[i] === name);
  if (prefixKept) {
    const count = personCount(after);
    return { remove: seated.filter((i) => i !== 0 && i >= count), move: [] };
  }

  const remove: number[] = [];
  const move: { from: number; to: number }[] = [];
  for (const index of seated) {
    if (index === 0) continue;
    const name = oldNames[index - 1];
    if (
      name !== undefined &&
      occurrences(oldNames, name) === 1 &&
      occurrences(newNames, name) === 1
    ) {
      const to = newNames.indexOf(name) + 1;
      if (to !== index) move.push({ from: index, to });
    } else {
      remove.push(index);
    }
  }
  return { remove, move };
}
