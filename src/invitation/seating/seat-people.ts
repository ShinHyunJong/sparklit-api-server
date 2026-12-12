import { fullName } from '../guest/guest-match';

export type SeatRsvp = {
  attending: boolean | null;
  pax: number | null;
  companionList: unknown; // JSON: [{ firstName, middleName, lastName }] | null
  guestNameList: string | null; // serialized (same format as InvitationService.parseGuestNameList)
};

// Same parsing as InvitationService.parseGuestNameList (private there).
function parseGuestNameList(value: string | null): string[] {
  if (!value) return [];
  try {
    const parsed = JSON.parse(value);
    if (!Array.isArray(parsed)) return [];
    return parsed.map((name) => String(name).trim()).filter(Boolean);
  } catch {
    return value
      .split(/[\n,]+/)
      .map((name) => name.trim())
      .filter(Boolean);
  }
}

/** Companion names (joined). Uses companionList when present, else guestNameList. */
export function companionNames(rsvp: SeatRsvp): string[] {
  if (Array.isArray(rsvp.companionList) && rsvp.companionList.length > 0) {
    return rsvp.companionList
      .map((c) => fullName((c ?? {}) as Parameters<typeof fullName>[0]))
      .filter(Boolean);
  }
  return parseGuestNameList(rsvp.guestNameList);
}

/** Seatable people. 0 if not attending, else 1 + max(names, (pax ?? 1) - 1). */
export function personCount(rsvp: SeatRsvp): number {
  if (!rsvp.attending) return 0;
  return 1 + Math.max(companionNames(rsvp).length, (rsvp.pax ?? 1) - 1);
}
