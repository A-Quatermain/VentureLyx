/**
 * Venturelyx :: which organizations.status values mean "a real, live
 * customer" — for SQL `status IN ${LIVE_ORG_STATUSES}`.
 *
 * Every signup and every conversion lands on 'onboarding' and nothing in
 * the app ever moves one on to 'active' (only orgs seeded by hand have
 * it), so checking for 'active' alone silently excludes every actual
 * customer. Excluded: 'prospect' (pre-payment), 'paused' (locked), 'churned'.
 */
export const LIVE_ORG_STATUSES = `('onboarding', 'active')`;
