export const PLAN_FEATURES = {
  TRIAL: {
    maxPhotos: 20,
    allowCustomMusic: false,
    allowPasswordProtection: false,
    maxGuests: 0,
    allowLayoutOverride: false,
    allowSeatingTable: false,
    maxSubs: 0,
  },
  PREMIUM: {
    maxPhotos: 30,
    allowCustomMusic: true,
    allowPasswordProtection: true,
    maxGuests: -1, // unlimited
    allowLayoutOverride: true,
    allowSeatingTable: true,
    maxSubs: -1, // unlimited group invitations (InvitationSub)
  },
} as const;

export type PlanFeatures = (typeof PLAN_FEATURES)[keyof typeof PLAN_FEATURES];

export function getEffectivePlanFeatures(
  billingStatus: string | null,
  currentPlanCode: string | null,
): PlanFeatures {
  // Single paid plan: any PAID invitation gets every feature, whatever
  // plan code the row carries.
  void currentPlanCode;
  if (billingStatus === 'PAID') {
    return PLAN_FEATURES.PREMIUM;
  }
  return PLAN_FEATURES.TRIAL;
}
