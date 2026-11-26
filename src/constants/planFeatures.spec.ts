import { PLAN_FEATURES, getEffectivePlanFeatures } from './planFeatures';

describe('PLAN_FEATURES.maxSubs', () => {
  it('only PREMIUM can create subs', () => {
    expect(PLAN_FEATURES.TRIAL.maxSubs).toBe(0);
    expect(PLAN_FEATURES.STANDARD.maxSubs).toBe(0);
    expect(PLAN_FEATURES.PREMIUM.maxSubs).toBe(-1);
    expect(getEffectivePlanFeatures('PAID', 'PREMIUM').maxSubs).toBe(-1);
    expect(getEffectivePlanFeatures('TRIAL', 'PREMIUM').maxSubs).toBe(0);
  });
});
