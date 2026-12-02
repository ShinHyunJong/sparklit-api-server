// Matches a wedding's registered guests to the people in its RSVP responses
// (each responder and each companion) by name. Pure: nothing is stored, so a
// match can never go stale when a response is edited, deleted or re-sent.
// Only manual links live on the guest row; they are applied first.

export type GuestRow = {
  id: number;
  firstName: string | null;
  middleName: string | null;
  lastName: string | null;
  linkedRsvpId: number | null;
  linkedAs: string | null;
  linkedCompanionIndex: number | null;
  /** `[{ rsvpId, as, companionIndex }]` the couple unmatched by hand. */
  rejectedMatches?: unknown;
};

export type RsvpRow = {
  id: number;
  name: string | null;
  firstName: string | null;
  middleName: string | null;
  lastName: string | null;
  guestNameList: string | null;
  companionList: unknown;
  attending: boolean | null;
  subTitle: string | null;
  createdAt: Date | null;
};

export type Person = {
  rsvpId: number;
  as: 'main' | 'companion';
  companionIndex: number | null;
  name: string;
};

export type Match = Person & { manual: boolean };

type NameParts = {
  firstName?: string | null;
  middleName?: string | null;
  lastName?: string | null;
};

const TITLES = new Set([
  'mr',
  'mrs',
  'ms',
  'miss',
  'dr',
  'atty',
  'engr',
  'rev',
  'fr',
  'sir',
  'hon',
  'pastor',
  'ptr',
  'arch',
]);
const SUFFIXES = new Set(['jr', 'sr', 'ii', 'iii', 'iv']);

export function normalizeName(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/['\u2018\u2019`]/g, '')
    .replace(/[.,\-\u2010-\u2015]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function fullName(parts: NameParts): string {
  return [parts.firstName, parts.middleName, parts.lastName]
    .map((part) => (part ?? '').trim().replace(/\s+/g, ' '))
    .filter(Boolean)
    .join(' ');
}

// A person as the matcher sees them: either structured (first/last given
// separately) or a single free-text name (responses from the old form).
type Candidate = Person & {
  first: string | null;
  middle: string | null;
  last: string | null;
  words: string[];
};

function words(value: string): string[] {
  return value ? value.split(' ') : [];
}

function candidate(
  base: Pick<Person, 'rsvpId' | 'as' | 'companionIndex'>,
  parts: NameParts | null,
  single: string | null,
): Candidate | null {
  const first = normalizeName(parts?.firstName ?? '');
  const last = normalizeName(parts?.lastName ?? '');
  if (first && last) {
    return {
      ...base,
      name: fullName(parts),
      first,
      middle: normalizeName(parts?.middleName ?? ''),
      last,
      words: [],
    };
  }
  const name = (single ?? '').trim().replace(/\s+/g, ' ');
  if (!name) return null;
  const list = words(normalizeName(name));
  while (list.length > 1 && TITLES.has(list[0])) list.shift();
  while (list.length > 1 && SUFFIXES.has(list[list.length - 1])) list.pop();
  return { ...base, name, first: null, middle: null, last: null, words: list };
}

function parseNameList(value: string | null): string[] {
  if (!value) return [];
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed)
      ? parsed.map((name) => String(name ?? ''))
      : [];
  } catch {
    return [];
  }
}

function people(rsvp: RsvpRow): Candidate[] {
  const result: Candidate[] = [];
  const main = candidate(
    { rsvpId: rsvp.id, as: 'main', companionIndex: null },
    rsvp,
    rsvp.name,
  );
  if (main) result.push(main);

  const structured = Array.isArray(rsvp.companionList)
    ? (rsvp.companionList as NameParts[])
    : null;
  const names = parseNameList(rsvp.guestNameList);
  const count = structured ? structured.length : names.length;
  for (let index = 0; index < count; index += 1) {
    const companion = candidate(
      { rsvpId: rsvp.id, as: 'companion', companionIndex: index },
      structured ? (structured[index] ?? null) : null,
      structured ? fullName(structured[index] ?? {}) : names[index],
    );
    if (companion) result.push(companion);
  }
  return result;
}

// The person's middle name relative to this guest, or null when the person
// is not this guest at all.
function middleIfMatch(
  first: string,
  last: string,
  person: Candidate,
): string | null {
  if (person.first !== null) {
    return person.first === first && person.last === last
      ? (person.middle ?? '')
      : null;
  }
  const firstWords = words(first);
  const lastWords = words(last);
  const all = person.words;
  if (all.length < firstWords.length + lastWords.length) return null;
  const startsWith = firstWords.every((word, i) => all[i] === word);
  const endsWith = lastWords.every(
    (word, i) => all[all.length - lastWords.length + i] === word,
  );
  if (!startsWith || !endsWith) return null;
  return all.slice(firstWords.length, all.length - lastWords.length).join(' ');
}

// How well a person's name fits a guest: 0 = not this guest, 1 = first and
// last fit but the person wrote a middle name the guest row does not have,
// 2 = nothing left unexplained. Two different middle names never fit; an
// initial counts as the same middle name.
function fitOf(
  entry: { first: string; middle: string; last: string },
  person: Candidate,
): number {
  const middle = middleIfMatch(entry.first, entry.last, person);
  if (middle === null) return 0;
  if (!middle) return 2;
  if (!entry.middle) return 1;
  return middle.startsWith(entry.middle) || entry.middle.startsWith(middle)
    ? 2
    : 0;
}

/** People the couple said are not this guest ("Not this reply"). */
function rejectedKeys(guest: GuestRow): Set<string> {
  const list = Array.isArray(guest.rejectedMatches)
    ? guest.rejectedMatches
    : [];
  return new Set(
    list
      .filter((item) => item && typeof item === 'object')
      .map((item: any) =>
        keyOf({
          rsvpId: Number(item.rsvpId),
          as: item.as === 'companion' ? 'companion' : 'main',
          companionIndex:
            item.as === 'companion' ? Number(item.companionIndex) : null,
        }),
      ),
  );
}

const keyOf = (person: Pick<Person, 'rsvpId' | 'as' | 'companionIndex'>) =>
  `${person.rsvpId}:${person.as}:${person.companionIndex ?? ''}`;

const toPerson = ({ rsvpId, as, companionIndex, name }: Candidate): Person => ({
  rsvpId,
  as,
  companionIndex,
  name,
});

export function matchGuests(
  guests: GuestRow[],
  rsvps: RsvpRow[],
): { matches: Map<number, Match>; unmatched: Person[] } {
  // Newest response first, so a guest who replied twice shows the latest.
  const ordered = [...rsvps].sort(
    (a, b) =>
      (b.createdAt?.getTime() ?? 0) - (a.createdAt?.getTime() ?? 0) ||
      b.id - a.id,
  );
  const candidates = ordered.flatMap(people);
  const byKey = new Map(candidates.map((person) => [keyOf(person), person]));
  const taken = new Set<string>();
  const matches = new Map<number, Match>();

  const named = guests
    .map((guest) => ({
      guest,
      first: normalizeName(guest.firstName ?? ''),
      middle: normalizeName(guest.middleName ?? ''),
      last: normalizeName(guest.lastName ?? ''),
    }))
    .filter((entry) => entry.first && entry.last);

  // 1. Manual links.
  for (const { guest } of named) {
    if (guest.linkedRsvpId === null) continue;
    const as = guest.linkedAs === 'companion' ? 'companion' : 'main';
    const key = keyOf({
      rsvpId: guest.linkedRsvpId,
      as,
      companionIndex: as === 'companion' ? guest.linkedCompanionIndex : null,
    });
    const person = byKey.get(key);
    if (!person || taken.has(key)) continue;
    taken.add(key);
    matches.set(guest.id, { ...toPerson(person), manual: true });
  }

  // 2. Automatic matches, one person at a time (newest response first, so
  // a guest who replied twice shows the latest). A person goes to the guest
  // their name fits best, and to nobody when two guests fit equally well.
  for (const person of candidates) {
    const key = keyOf(person);
    if (taken.has(key)) continue;
    let best = 0;
    let fits: typeof named = [];
    for (const entry of named) {
      if (matches.has(entry.guest.id)) continue;
      if (rejectedKeys(entry.guest).has(key)) continue;
      const fit = fitOf(entry, person);
      if (fit > best) {
        best = fit;
        fits = [entry];
      } else if (fit === best && fit > 0) {
        fits.push(entry);
      }
    }
    if (fits.length !== 1) continue;
    taken.add(key);
    matches.set(fits[0].guest.id, { ...toPerson(person), manual: false });
  }

  const unmatched = candidates
    .filter((person) => !taken.has(keyOf(person)))
    .map(toPerson);
  return { matches, unmatched };
}
