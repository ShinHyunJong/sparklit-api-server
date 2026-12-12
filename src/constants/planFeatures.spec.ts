import { PLAN_FEATURES, getEffectivePlanFeatures } from './planFeatures';

describe('PLAN_FEATURES.maxSubs', () => {
  it('only a PAID invitation can create subs', () => {
    expect(PLAN_FEATURES.TRIAL.maxSubs).toBe(0);
    expect(PLAN_FEATURES.PREMIUM.maxSubs).toBe(-1);
    expect(getEffectivePlanFeatures('PAID', 'PREMIUM').maxSubs).toBe(-1);
    expect(getEffectivePlanFeatures('TRIAL', 'PREMIUM').maxSubs).toBe(0);
    // Single paid plan: a legacy STANDARD row gets every feature too.
    expect(getEffectivePlanFeatures('PAID', 'STANDARD')).toBe(
      PLAN_FEATURES.PREMIUM,
    );
    expect(getEffectivePlanFeatures('PAID', null)).toBe(PLAN_FEATURES.PREMIUM);
  });
});
