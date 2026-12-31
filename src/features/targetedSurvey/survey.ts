import { getContext } from '@/model/globals/forgeGlobal';
import { callRemote } from '@/utils/requestUtil';
import { deriveUnplacedIdentity } from '@/utils/byline/unplacedMarker';
import { readUnplacedProperty } from '@/utils/byline/unplacedProperty';
import { isSurveyTerminal, surveyTerminalKey } from './ownership';
import { withDeadline } from '@/lib/withTimeout';
import type { WelcomePilot } from '@/features/liteWelcome/pilot';
import { pilotLookupSkipReasons, verificationReads, type VerificationRead, type WelcomeSkipReason, parseReadRetries, type ReadRetry } from '@/features/liteWelcome/skipReasons';

export interface PublicSurvey {
  uuid: string;
  revision: number;
  expiresAt: string;
  title: string;
  question: string;
  options: Array<{ id: string; label: string }>;
}

export interface TargetedSurveyCandidate {
  survey: PublicSurvey;
  terminalKey: string;
}
export type SurveyClaimResult = { claimToken: string; leaseMs: number; startedAt: number } | {
  reason: 'already_claimed' | 'unavailable' | 'invalid_response';
};

const OPTION_IDS = new Set(['performance', 'editing', 'display', 'export', 'missing_feature', 'other']);
const LOOKUP_TIMEOUT_MS = 2500;
const lookupTimeout = Symbol('targeted survey lookup deadline');

function withinDeadline<T>(work: Promise<T>, ms: number): Promise<T | null> {
  return withDeadline(work, ms, null);
}

function validSurvey(value: unknown): value is PublicSurvey {
  if (!value || typeof value !== 'object') return false;
  const s = value as PublicSurvey;
  return typeof s.uuid === 'string' && /^[0-9a-f-]{36}$/i.test(s.uuid)
    && Number.isSafeInteger(s.revision) && s.revision > 0
    && typeof s.expiresAt === 'string' && Date.parse(s.expiresAt) > Date.now()
    && typeof s.title === 'string' && typeof s.question === 'string'
    && Array.isArray(s.options) && s.options.length > 0
    && s.options.every((o) => !!o && typeof o.id === 'string' && OPTION_IDS.has(o.id)
      && typeof o.label === 'string' && o.label.length > 0 && o.label.length <= 80);
}

/** Called only after the existing synchronous page-banner priorities say none. */
export type ObserveWelcomeLookup = (result: {
  pilot?: WelcomePilot; reason?: WelcomeSkipReason; pendingReads?: VerificationRead[]; fullStatusMs?: number; readRetries?: ReadRetry[];
}) => void;

export async function loadTargetedSurvey(observeWelcome?: ObserveWelcomeLookup): Promise<TargetedSurveyCandidate | 'welcome' | null> {
  if (import.meta.env.PRODUCT_TYPE !== 'full' && import.meta.env.PRODUCT_TYPE !== 'lite') return null;
  try {
    const context = await getContext();
    if (typeof context?.cloudId !== 'string' || !context.cloudId
      || typeof context?.accountId !== 'string' || !context.accountId) {
      observeWelcome?.({ reason: 'context_unavailable' });
      return null;
    }

    const raw = await withDeadline(callRemote('/api/targeted-survey', 'GET'), LOOKUP_TIMEOUT_MS, lookupTimeout);
    if (raw === lookupTimeout) {
      observeWelcome?.({ reason: 'targeted_survey_timeout' });
      return null;
    }
    const body = typeof raw === 'string' ? JSON.parse(raw) : raw;
    if (!validSurvey(body?.survey)) {
      if (import.meta.env.PRODUCT_TYPE !== 'lite') return null;
      const diagnostic = pilotLookupSkipReasons.find(reason => reason === body?.WELCOME_SKIP?.reason);
      const assignmentInput = diagnostic && body?.WELCOME_SKIP?.assignment;
      if (!body?.WELCOME_PILOT && !assignmentInput) {
        observeWelcome?.({ reason: diagnostic ?? (body?.survey === null ? 'pilot_unassigned' : 'pilot_response_invalid') });
        return null;
      }
      const { parseWelcomePilot } = await import('../liteWelcome/pilot');
      const pilot = parseWelcomePilot(body.WELCOME_PILOT);
      const ms: unknown = body?.WELCOME_FULL_STATUS_MS;
      const retries = parseReadRetries(body?.WELCOME_READ_RETRIES);
      const timing = {
        ...(typeof ms === 'number' && Number.isFinite(ms) && ms >= 0 && { fullStatusMs: ms }),
        ...(retries && { readRetries: retries }),
      };
      if (pilot) {
        observeWelcome?.({ pilot, ...timing, ...(pilot.arm === 'control' ? { reason: 'pilot_control' } : {}) });
      } else {
        const assignment = parseWelcomePilot(assignmentInput);
        const pending: unknown = body?.WELCOME_SKIP?.pending;
        const pendingReads = Array.isArray(pending) ? verificationReads.filter(read => pending.includes(read)) : [];
        observeWelcome?.(assignment && diagnostic
          ? { pilot: assignment, reason: diagnostic, ...timing, ...(pendingReads.length ? { pendingReads } : {}) }
          : { reason: diagnostic ?? 'pilot_response_invalid' });
      }
      return pilot?.arm === 'welcome' ? 'welcome' : null;
    }
    const noBanner = (reason: WelcomeSkipReason) => {
      observeWelcome?.({ reason });
      return null;
    };
    const survey = body.survey;
    const terminalKey = surveyTerminalKey(context.cloudId, context.accountId, survey.uuid, survey.revision);
    if (isSurveyTerminal(terminalKey)) return noBanner('targeted_survey_terminal');

    // This second pageBanner module is gated by a Confluence property, not by
    // decidePageBanner(). It can mount independently, so an uncertain property
    // read suppresses this lower-priority survey.
    const unplacedIdentity = deriveUnplacedIdentity();
    if (!unplacedIdentity) return noBanner('page_identity_missing');
    const property = await withinDeadline(readUnplacedProperty(unplacedIdentity.pageId), LOOKUP_TIMEOUT_MS)
      .catch(() => ({ status: 'error' } as const));
    if (!property) return noBanner('targeted_survey_property_timeout');
    if (property.status === 'ok') return noBanner('targeted_survey_property_present');
    if (property.status !== 'absent') return noBanner('targeted_survey_property_failed');
    return { survey, terminalKey };
  } catch (error) {
    observeWelcome?.({ reason: error instanceof SyntaxError ? 'pilot_response_invalid' : 'targeted_survey_failed' });
    return null;
  }
}

/** The server's unique D1 constraint arbitrates across Forge app origins. */
export async function requestSurveyClaim(survey: PublicSurvey): Promise<SurveyClaimResult> {
  try {
    const startedAt = Date.now();
    const raw = await withinDeadline(callRemote('/api/targeted-survey', 'PUT', {
      surveyUuid: survey.uuid,
      revision: survey.revision,
    }), LOOKUP_TIMEOUT_MS);
    if (!raw) return { reason: 'unavailable' };
    const body = typeof raw === 'string' ? JSON.parse(raw) : raw;
    if (body?.claimed === false) return { reason: 'already_claimed' };
    if (body?.claimed === true && typeof body.claimToken === 'string'
      && /^[0-9a-f-]{36}$/i.test(body.claimToken)
      && Number.isInteger(body.leaseMs) && body.leaseMs > 0) return { claimToken: body.claimToken, leaseMs: body.leaseMs, startedAt };
    return { reason: 'invalid_response' };
  } catch {
    return { reason: 'unavailable' };
  }
}

/** Confirm visible ownership or persist the recipient's dismissal. */
export async function updateSurveyClaim(
  survey: PublicSurvey, claimToken: string, action: 'shown' | 'dismiss',
): Promise<boolean> {
  try {
    const raw = await withinDeadline(callRemote('/api/targeted-survey', 'PATCH', {
      surveyUuid: survey.uuid, revision: survey.revision, claimToken, action,
    }), LOOKUP_TIMEOUT_MS);
    if (!raw) return false;
    const body = typeof raw === 'string' ? JSON.parse(raw) : raw;
    return body?.ok === true;
  } catch { return false; }
}
