'use strict';
// Free-trial lifecycle (policy 7.1): 15 days standard, 20 only through an approved campaign, suspension at the stored expiry.
jest.mock('../src/db', () => ({pool: {query: jest.fn()}}));
const {resolveTrialLength, trialExpiry, recordTrialEvent} = require('../src/subscriptions/trial-lifecycle');
const {TRIAL_DAYS, addTrialDays, getTrialStatus} = require('../src/lib/trial-access');

const db = (rows = [], error = null) => ({query: jest.fn(async () => { if (error) throw error; return {rows}; })});

describe('trial length', () => {
  test('the standard trial is 15 days', async () => {
    expect(TRIAL_DAYS).toBe(15);
    expect(await resolveTrialLength(db(), undefined)).toEqual({days: 15, campaignCode: null});
    const start = new Date('2026-12-01T00:00:00Z');
    expect(addTrialDays(start).toISOString()).toBe('2026-12-16T00:00:00.000Z');
  });

  test('a 20-day trial needs an approved, open campaign record', async () => {
    const approved = db([{code: 'WINTER20', trial_days: 20}]);
    expect(await resolveTrialLength(approved, 'winter20')).toEqual({days: 20, campaignCode: 'WINTER20'});
    const [sql, params] = approved.query.mock.calls[0];
    expect(sql).toMatch(/approved_at IS NOT NULL AND approved_by IS NOT NULL AND active/);
    expect(params[0]).toBe('winter20');
  });

  test('an unknown, unapproved or malformed code falls back to 15 days', async () => {
    expect(await resolveTrialLength(db([]), 'NOPE20')).toEqual({days: 15, campaignCode: null});
    expect(await resolveTrialLength(db([{code: 'ODD', trial_days: 45}]), 'ODD')).toEqual({days: 15, campaignCode: null});
    const never = db();
    expect(await resolveTrialLength(never, "x'; DROP TABLE users;--")).toEqual({days: 15, campaignCode: null});
    expect(never.query).not.toHaveBeenCalled();
  });

  test('before the migration exists signup still works with 15 days', async () => {
    expect(await resolveTrialLength(db([], Object.assign(new Error('missing'), {code: '42P01'})), 'WINTER20')).toEqual({days: 15, campaignCode: null});
    await expect(recordTrialEvent(db([], Object.assign(new Error('missing'), {code: '42P01'})), {userId: 'u', type: 'TRIAL_STARTED'})).resolves.toBeUndefined();
  });

  test('trialExpiry adds whole days', () => {
    expect(trialExpiry('2026-12-01T00:00:00Z', 20).toISOString()).toBe('2026-12-21T00:00:00.000Z');
  });
});

describe('expiry and suspension', () => {
  const base = {plan_id: 'free', subscription_status: 'trialing', card_on_file: false};

  test('the trial expires at the stored timestamp and services are suspended', () => {
    const status = getTrialStatus({...base, trial_started_at: new Date(Date.now() - 16 * 86400000), trial_expires_at: new Date(Date.now() - 86400000)});
    expect(status).toMatchObject({expired: true, state: 'expired', servicesSuspended: true, trialDays: 15});
  });

  test('during the trial the countdown and expiry date are reported', () => {
    const status = getTrialStatus({...base, trial_started_at: new Date(Date.now() - 5 * 86400000), trial_expires_at: new Date(Date.now() + 10 * 86400000)});
    expect(status).toMatchObject({expired: false, state: 'trialing', servicesSuspended: false, daysRemaining: 10});
  });

  test('a 20-day promotional trial is reported as 20 days from its own stored dates', () => {
    const start = Date.now() - 86400000;
    expect(getTrialStatus({...base, trial_started_at: new Date(start), trial_expires_at: new Date(start + 20 * 86400000)}).trialDays).toBe(20);
  });

  test('a verified paid plan is not a trial and is never suspended by trial expiry', () => {
    const status = getTrialStatus({plan_id: 'pro', subscription_status: 'active', trial_expires_at: new Date(Date.now() - 86400000)});
    expect(status).toMatchObject({expired: false, state: 'paid', servicesSuspended: false});
  });
});
