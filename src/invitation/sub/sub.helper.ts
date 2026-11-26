import { BadRequestException } from '@nestjs/common';
import cryptoRandomString from 'crypto-random-string';
import { PrismaService } from 'src/prisma/prisma.service';

/**
 * Wedding facts a Sub (group invitation) always reads from its original
 * invitation. A Sub row may hold stale copies of these columns; they are
 * ignored. Places are shared too but filtered per Sub — see filterPlaces.
 */
export const SHARED_INVITATION_FIELDS = [
  'date',
  'timezone',
  'brideFirstName',
  'brideMiddleName',
  'brideLastName',
  'brideMomName',
  'brideDadName',
  'isBrideMomHidden',
  'isBrideDadHidden',
  'bridePhone',
  'groomFirstName',
  'groomMiddleName',
  'groomLastName',
  'groomMomName',
  'groomDadName',
  'isGroomMomHidden',
  'isGroomDadHidden',
  'groomPhone',
  'billingStatus',
  'trialEndsAt',
  'currentPlanCode',
  'accessStartedAt',
  'accessEndsAt',
  'watermarkEnabled',
] as const;

/** Prisma `where` fragment that keeps Sub content rows out of a query. */
export const NOT_SUB = { asSub: { is: null } } as const;

const toIdSet = (value: unknown): Set<number> =>
  new Set(
    Array.isArray(value)
      ? value.map(Number).filter((id) => Number.isInteger(id))
      : [],
  );

/** The original's places as one Sub shows them. Unknown ids are ignored. */
export function filterPlaces<
  P extends { id: number; timeList?: { id: number }[] },
>(places: P[], hiddenPlaceIds: unknown, hiddenPlaceTimeIds: unknown): P[] {
  const hiddenPlaces = toIdSet(hiddenPlaceIds);
  const hiddenTimes = toIdSet(hiddenPlaceTimeIds);
  return places
    .filter((place) => !hiddenPlaces.has(place.id))
    .map((place) =>
      place.timeList && hiddenTimes.size > 0
        ? {
            ...place,
            timeList: place.timeList.filter((time) => !hiddenTimes.has(time.id)),
          }
        : place,
    );
}

/** `sub` with every shared field replaced by the original's value. */
export function overlayShared<T extends object>(
  sub: T,
  parent: Record<string, unknown>,
): T {
  const result = { ...sub } as Record<string, unknown>;
  for (const field of SHARED_INVITATION_FIELDS) {
    if (field in parent) result[field] = parent[field];
  }
  return result as T;
}

/**
 * Where a copied file goes when an invitation is duplicated into a Sub.
 * Returns null when the file must not be copied: empty keys and the shared
 * `assets/` library (default music etc.), which both rows keep referencing.
 */
export function copiedS3Key(
  key: string | null | undefined,
  srcUid: string,
  dstUid: string,
): string | null {
  if (!key || key.startsWith('assets/')) return null;
  const suffix = cryptoRandomString({ length: 8, type: 'alphanumeric' }).toLowerCase();
  const withSuffix = (path: string) => {
    const slash = path.lastIndexOf('/');
    const dot = path.lastIndexOf('.');
    return dot > slash
      ? `${path.slice(0, dot)}-${suffix}${path.slice(dot)}`
      : `${path}-${suffix}`;
  };
  const srcPrefix = `invitations/${srcUid}/`;
  if (key.startsWith(srcPrefix)) {
    return withSuffix(`invitations/${dstUid}/${key.slice(srcPrefix.length)}`);
  }
  const basename = key.slice(key.lastIndexOf('/') + 1);
  return withSuffix(`invitations/${dstUid}/copied/${basename}`);
}

/**
 * Rejects writes to wedding facts (names, date, places) through a Sub's uid,
 * so they are never silently stored on the Sub row.
 */
export async function assertNotSub(
  prisma: PrismaService,
  uniqueId: string,
): Promise<void> {
  const row = await prisma.invitation.findUnique({
    where: { uniqueId },
    select: { asSub: { select: { id: true } } },
  });
  if (row?.asSub) {
    throw new BadRequestException(
      'This field is managed by the original invitation.',
    );
  }
}

type Billing = { billingStatus: string | null; currentPlanCode: string | null };

/**
 * Billing that decides plan features for a row: the original's for a Sub
 * (whose own billing columns stay at their defaults), the row's own otherwise.
 * Select `asSub: { select: { invitation: { select: BILLING_SELECT } } }`.
 */
export function weddingBilling(
  row: Billing & { asSub?: { invitation: Billing } | null },
): Billing {
  return row.asSub?.invitation ?? row;
}

export const BILLING_SELECT = {
  billingStatus: true,
  currentPlanCode: true,
} as const;
