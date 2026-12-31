import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { loadTargetedSurvey, requestSurveyClaim } from './survey';
import { surveyTerminalKey } from './ownership';
import { welcomeSkipTelemetry } from '../liteWelcome/skipTelemetry';

const boundary = vi.hoisted(() => ({
  remote: vi.fn(), context: vi.fn(), page: vi.fn(), property: vi.fn(),
}));
vi.mock('@/utils/requestUtil', () => ({ callRemote: boundary.remote }));
vi.mock('@/model/globals/forgeGlobal', () => ({ getContext: boundary.context }));
vi.mock('@/utils/byline/unplacedMarker', () => ({ deriveUnplacedIdentity: boundary.page }));
vi.mock('@/utils/byline/unplacedProperty', () => ({ readUnplacedProperty: boundary.property }));

const survey = {
  uuid: '71861d63-dc0b-4a75-8a04-724711577d70', revision: 1,
  expiresAt: '2099-01-01T00:00:00.000Z', title: 'Help us improve ZenUML',
  question: 'What could we improve?', options: [{ id: 'editing', label: 'Editing diagrams' }],
};

describe('targeted survey page-banner eligibility', () => {
  beforeEach(() => {
    vi.stubEnv('PRODUCT_TYPE', 'full');
    localStorage.clear();
    boundary.remote.mockReset().mockResolvedValue({ survey });
    boundary.context.mockReset().mockResolvedValue({ cloudId: 'example-cloud', accountId: 'example-account' });
    boundary.page.mockReset().mockReturnValue({ pageId: 'example-page' });
    boundary.property.mockReset().mockResolvedValue({ status: 'absent' });
  });
  afterEach(() => { vi.unstubAllEnvs(); vi.useRealTimers(); });

  it('shares one GET with welcome even when there is no survey', async () => {
    vi.stubEnv('PRODUCT_TYPE', 'lite');
    const pilot = { arm: 'welcome', experiment: 'lite-welcome-v1', expires_at: '2099-01-01T00:00:00Z' };
    boundary.remote.mockResolvedValueOnce({ survey: null, WELCOME_PILOT: pilot });
    expect(await loadTargetedSurvey()).toBe('welcome');
    expect(boundary.remote.mock.calls).toEqual([['/api/targeted-survey', 'GET']]);
    boundary.remote.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce({ survey: null });
    expect(await loadTargetedSurvey()).toBeNull();
    expect(await loadTargetedSurvey()).toBeNull();
    expect(await loadTargetedSurvey()).toMatchObject({ survey });
  });

  it('offers a matching survey in Lite and Full, but not Diagramly', async () => {
    vi.stubEnv('PRODUCT_TYPE', 'lite');
    expect(await loadTargetedSurvey()).toMatchObject({ survey });
    vi.stubEnv('PRODUCT_TYPE', 'full');
    expect(await loadTargetedSurvey()).toMatchObject({ survey });
    boundary.remote.mockClear();
    vi.stubEnv('PRODUCT_TYPE', 'diagramly');
    expect(await loadTargetedSurvey()).toBeNull();
    expect(boundary.remote).not.toHaveBeenCalled();
  });

  it('requires a confirmed one-time display claim before showing', async () => {
    boundary.remote.mockResolvedValueOnce({ claimed: false });
    expect(await requestSurveyClaim(survey)).toEqual({ reason: 'already_claimed' });
    boundary.remote.mockResolvedValueOnce({ claimed: true, claimToken: '8cf98cab-47a4-44cf-afce-b8f969a29b10', leaseMs: 15000 });
    expect(await requestSurveyClaim(survey)).toMatchObject({ claimToken: '8cf98cab-47a4-44cf-afce-b8f969a29b10', leaseMs: 15000 });
    expect(boundary.remote).toHaveBeenCalledWith('/api/targeted-survey', 'PUT', {
      surveyUuid: survey.uuid, revision: 1,
    });
  });

  it('fails closed without a browser identity or a verifiable page', async () => {
    boundary.context.mockResolvedValueOnce({ accountId: 'example-account' });
    expect(await loadTargetedSurvey()).toBeNull();
    expect(boundary.remote).not.toHaveBeenCalled();
    boundary.page.mockReturnValueOnce(null);
    expect(await loadTargetedSurvey()).toBeNull();
  });

  it('gives the independent unplaced-diagram banner priority on present or uncertain properties', async () => {
    for (const status of ['ok', 'error', 'forbidden']) {
      boundary.property.mockResolvedValueOnce({ status });
      expect(await loadTargetedSurvey()).toBeNull();
    }
    expect(await loadTargetedSurvey()).toMatchObject({ survey });
  });

  it.each([
    ['terminal', 'targeted_survey_terminal'],
    ['missing page', 'page_identity_missing'],
    ['ok', 'targeted_survey_property_present'],
    ['forbidden', 'targeted_survey_property_failed'],
    ['error', 'targeted_survey_property_failed'],
    ['rejection', 'targeted_survey_property_failed'],
    ['deadline', 'targeted_survey_property_timeout'],
  ])('preserves no offer and diagnoses a survey gate for %s', async (gate, reason) => {
    vi.stubEnv('PRODUCT_TYPE', 'lite');
    vi.useFakeTimers();
    if (gate === 'terminal') {
      localStorage.setItem(surveyTerminalKey('example-cloud', 'example-account', survey.uuid, survey.revision), 'dismissed');
    } else if (gate === 'missing page') {
      boundary.page.mockReturnValueOnce(null);
    } else if (gate === 'deadline') {
      boundary.property.mockReturnValueOnce(new Promise(() => {}));
    } else if (gate === 'rejection') {
      boundary.property.mockRejectedValueOnce(new Error('offline'));
    } else {
      boundary.property.mockResolvedValueOnce({ status: gate });
    }
    const observe = vi.fn();
    const result = loadTargetedSurvey(observe);
    if (gate === 'deadline') {
      await vi.advanceTimersByTimeAsync(2499);
      expect(observe).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
    }
    expect(await result).toBeNull();
    expect(observe).toHaveBeenCalledExactlyOnceWith({ reason });
    expect(boundary.remote).toHaveBeenCalledExactlyOnceWith('/api/targeted-survey', 'GET');
    expect(boundary.property).toHaveBeenCalledTimes(gate === 'terminal' || gate === 'missing page' ? 0 : 1);
  });

  it('returns a real matching survey inside the client deadline despite a stalled welcome KV', async () => {
    vi.stubEnv('PRODUCT_TYPE', 'lite');
    vi.useFakeTimers();
    const { onRequestGet } = await import('../../../functions/api/targeted-survey');
    const fit = { cloudId: 'example-cloud', accountId: 'example-account', siteUrl: 'https://example.atlassian.net',
      forgeAppId: '8ad26115-211f-4216-971b-0540f606303d', invocationSource: 'frontend' };
    const statement = { first: async () => null, bind() { return this; } };
    const get = vi.fn(() => new Promise(() => {}));
    boundary.remote.mockImplementationOnce(async () => {
      await new Promise(resolve => setTimeout(resolve, 2400));
      const response = await onRequestGet({
        request: new Request('https://example.test/api/targeted-survey', { headers: { 'x-forge-oauth-user': 'fixture' } }),
        data: { forgeContext: fit },
        env: {
          SPACE_LICENSE_KV: { get: async () => JSON.stringify({
            ...survey, ...fit, enabled: true, products: ['lite'], startsAt: '2020-01-01T00:00:00Z',
          }) },
          DB: { prepare: () => statement }, KV_FEATURE_FLAGS: { get },
        },
      } as never);
      return response.json();
    });
    const result = loadTargetedSurvey();
    await vi.advanceTimersByTimeAsync(2500);
    expect(await result).toMatchObject({ survey });
    expect(get.mock.calls).toEqual([['welcome:pilot:v1:example']]);
  });

  it.each([
    ['pilot_assignment_timeout', {}],
    ['pilot_assignment_failed', {}],
    ['pilot_verification_timeout', { assignment: { arm: 'welcome', experiment: 'lite-welcome-v1', expires_at: '2099-01-01T00:00:00Z' } }],
    ['pilot_verification_failed', {}],
    ['pilot_full_installed', {}],
  ])('preserves no offer while observing %s', async (reason, detail) => {
    vi.stubEnv('PRODUCT_TYPE', 'lite');
    boundary.remote.mockResolvedValueOnce({ survey: null, WELCOME_SKIP: { reason, ...detail } });
    const observe = vi.fn();
    expect(await loadTargetedSurvey(observe)).toBeNull();
    expect(observe).toHaveBeenCalledExactlyOnceWith({ reason, ...('assignment' in detail ? { pilot: detail.assignment } : {}) });
    expect(Object.keys(localStorage).filter(key => key.includes(':attempted:'))).toEqual([]);
    expect(boundary.remote).toHaveBeenCalledExactlyOnceWith('/api/targeted-survey', 'GET');
  });

  it.each(['welcome', 'control'])('passes on the Full status duration for the %s arm', async arm => {
    vi.stubEnv('PRODUCT_TYPE', 'lite');
    const pilot = { arm, experiment: 'lite-welcome-v1', expires_at: '2099-01-01T00:00:00Z' };
    boundary.remote.mockResolvedValueOnce({ survey: null, WELCOME_PILOT: pilot, WELCOME_FULL_STATUS_MS: 1500 });
    const observe = vi.fn();
    await loadTargetedSurvey(observe);
    expect(observe).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ pilot, fullStatusMs: 1500 }));
  });

  it('passes on only well-formed second reads', async () => {
    vi.stubEnv('PRODUCT_TYPE', 'lite');
    const pilot = { arm: 'welcome', experiment: 'lite-welcome-v1', expires_at: '2099-01-01T00:00:00Z' };
    boundary.remote.mockResolvedValueOnce({ survey: null, WELCOME_PILOT: pilot,
      WELCOME_READ_RETRIES: ['full_status:second', 'full_status:third', 'other:first'] });
    const observe = vi.fn();
    await loadTargetedSurvey(observe);
    expect(observe).toHaveBeenCalledExactlyOnceWith({ pilot, readRetries: ['full_status:second'] });
  });

  it('passes on only the fixed pending read names', async () => {
    vi.stubEnv('PRODUCT_TYPE', 'lite');
    const assignment = { arm: 'welcome', experiment: 'lite-welcome-v1', expires_at: '2099-01-01T00:00:00Z' };
    boundary.remote.mockResolvedValueOnce({ survey: null, WELCOME_SKIP: {
      reason: 'pilot_verification_timeout', assignment, pending: ['full_status', 'other'],
    } });
    const observe = vi.fn();
    expect(await loadTargetedSurvey(observe)).toBeNull();
    expect(observe).toHaveBeenCalledExactlyOnceWith({
      reason: 'pilot_verification_timeout', pilot: assignment, pendingReads: ['full_status'],
    });
  });

  it('keeps distinct missing assignment, control, eligible survey, malformed and transport results', async () => {
    vi.stubEnv('PRODUCT_TYPE', 'lite');
    const control = { arm: 'control', experiment: 'lite-welcome-v1', expires_at: '2099-01-01T00:00:00Z' };
    boundary.remote.mockResolvedValueOnce({ survey: null }).mockResolvedValueOnce({ survey: null, WELCOME_PILOT: control })
      .mockResolvedValueOnce({ survey }).mockResolvedValueOnce('{').mockRejectedValueOnce(new Error('offline'));
    const observe = vi.fn();
    expect(await loadTargetedSurvey(observe)).toBeNull();
    expect(await loadTargetedSurvey(observe)).toBeNull();
    expect(await loadTargetedSurvey(observe)).toMatchObject({ survey });
    expect(await loadTargetedSurvey(observe)).toBeNull();
    expect(await loadTargetedSurvey(observe)).toBeNull();
    expect(observe.mock.calls.map(([result]) => result)).toEqual([
      { reason: 'pilot_unassigned' }, { reason: 'pilot_control', pilot: control },
      { reason: 'pilot_response_invalid' }, { reason: 'targeted_survey_failed' },
    ]);
  });

  it.each(['targeted_survey_timeout', 'targeted_survey_failed', 'pilot_assignment_timeout', 'pilot_verification_timeout'] as const)(
    'feeds %s from the real lookup to a fresh reporter', async reason => {
      vi.stubEnv('PRODUCT_TYPE', 'lite');
      vi.stubEnv('VITE_MIXPANEL_TOKEN', 'fixture-token');
      vi.useFakeTimers();
      const sendBeacon = vi.fn((_url: string, _body: string) => true);
      vi.stubGlobal('navigator', { sendBeacon });
      try {
        const identity = { cloudId: 'example-cloud', accountId: 'example-account' };
        const pilot = { arm: 'welcome', experiment: 'lite-welcome-v1', expires_at: '2099-01-01T00:00:00Z' };
        if (reason === 'targeted_survey_timeout') boundary.remote.mockReturnValueOnce(new Promise(() => {}));
        else if (reason === 'targeted_survey_failed') boundary.remote.mockRejectedValueOnce(new Error('offline'));
        else boundary.remote.mockResolvedValueOnce({
          survey: null, WELCOME_SKIP: { reason, assignment: reason === 'pilot_verification_timeout' ? pilot : undefined },
        });

        const visit = async () => {
          const telemetry = welcomeSkipTelemetry(identity, 'page_banner');
          const offer = await loadTargetedSurvey(result => {
            if (result.pilot) telemetry.remember(result.pilot);
            if (result.reason === 'pilot_unassigned') telemetry.forget();
            if (result.reason) telemetry.report(result.reason);
          });
          if (offer === 'welcome') telemetry.flush();
          return offer;
        };
        const first = visit();
        await vi.advanceTimersByTimeAsync(2500);
        expect(await first).toBeNull();
        const withProof = reason === 'pilot_verification_timeout';
        expect(sendBeacon).toHaveBeenCalledTimes(withProof ? 1 : 0);
        boundary.remote.mockResolvedValueOnce({ survey: null, WELCOME_PILOT: pilot });
        expect(await visit()).toBe('welcome');
        expect(sendBeacon).toHaveBeenCalledTimes(1);
        const [, data] = sendBeacon.mock.calls[0];
        expect(JSON.parse(new URLSearchParams(data).get('data')!)).toMatchObject([
          { properties: { reason, welcome_skip_backfilled: !withProof } },
        ]);
        expect(boundary.remote.mock.calls).toEqual([
          ['/api/targeted-survey', 'GET'], ['/api/targeted-survey', 'GET'],
        ]);
      } finally {
        vi.unstubAllGlobals();
      }
    },
  );

  it('bounds an unavailable backend and ignores late eligibility', async () => {
    vi.useFakeTimers();
    boundary.remote.mockReturnValue(new Promise(() => {}));
    vi.stubEnv('PRODUCT_TYPE', 'lite');

    const observe = vi.fn();
    const result = loadTargetedSurvey(observe);
    await vi.advanceTimersByTimeAsync(2499);
    expect(observe).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(await result).toBeNull();
    expect(observe).toHaveBeenCalledExactlyOnceWith({ reason: 'targeted_survey_timeout' });
  });
});
