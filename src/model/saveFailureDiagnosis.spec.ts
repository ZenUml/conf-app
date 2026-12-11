import { describe, it, expect, vi, beforeEach } from 'vitest';
import { trackAnalyticsEvent } from '@/utils/analytics/trackAnalyticsEvent';
import {
  classifyCreateNotFound,
  parseContentOperations,
  userMessageForSaveFailure,
  diagnoseSaveFailure,
  GENERIC_SAVE_FAILED_MESSAGE,
  isTransientAccessFailure,
  parseSpaceProbe,
  saveWithTransientRetry,
  AUTO_RETRY_DELAYS_MS,
  isTransientAccessGiveUp,
  provesNoCreatePermission,
  classifyPublishFailure,
} from './saveFailureDiagnosis';

vi.mock('@/utils/analytics/trackAnalyticsEvent', () => ({
  trackAnalyticsEvent: vi.fn(),
}));

const CC_TYPE = 'ac:com.zenuml.confluence-addon-lite:zenuml-content-sequence';

// Error objects shaped the way ApWrapper2.assertSavedCustomContent throws
// them: `status` / `code` lifted off the first Atlassian error-envelope entry,
// `responseErrors` carrying the raw array.
function envelopeError(errors: any[]): any {
  const err: any = new Error('createCustomContentV2: save returned no usable customContentId');
  err.status = errors[0]?.status;
  err.code = errors[0]?.code;
  err.responseErrors = errors;
  return err;
}

describe('classifyCreateNotFound', () => {
  it('classifies the bare "Not Found" envelope as bare_not_found', () => {
    const err = envelopeError([{ status: 404, code: 'NOT_FOUND', title: 'Not Found', detail: null }]);
    expect(classifyCreateNotFound(err)).toBe('bare_not_found');
  });

  it('classifies the "Unable to find container content" envelope as container_not_found', () => {
    const err = envelopeError([{
      status: 404, code: 'NOT_FOUND', detail: null,
      title: 'Unable to find container content. Container content type is page. Container content ID is [241828331].',
    }]);
    expect(classifyCreateNotFound(err)).toBe('container_not_found');
  });

  it('classifies any other 404 NOT_FOUND title as other', () => {
    const err = envelopeError([{ status: 404, code: 'NOT_FOUND', title: 'Something else', detail: null }]);
    expect(classifyCreateNotFound(err)).toBe('other');
  });

  it('returns undefined for a non-404 envelope', () => {
    const err = envelopeError([{ status: 400, code: 'INVALID_REQUEST_BODY', title: 'Bad', detail: null }]);
    expect(classifyCreateNotFound(err)).toBeUndefined();
  });

  it('returns undefined for a thrown network error with no envelope', () => {
    expect(classifyCreateNotFound(new TypeError('Failed to fetch'))).toBeUndefined();
    expect(classifyCreateNotFound(undefined)).toBeUndefined();
  });
});

describe('parseContentOperations', () => {
  // Verbatim shape of GET /rest/api/content/{id}?expand=operations for a user
  // holding view + "Add attachments" (lite-stg, 2026-08-30).
  const withAttachment = {
    id: '241795800', status: 'current',
    operations: [
      { operation: 'read', targetType: 'page' },
      { operation: 'view_analytics', targetType: 'page' },
      { operation: 'create', targetType: 'ac:com.zenuml.confluence-addon-lite:zenuml-content-graph' },
      { operation: 'create', targetType: 'attachment' },
      { operation: 'create', targetType: CC_TYPE },
    ],
  };
  // Same user holding view + "Add pages" only: page create present, no
  // attachment and no custom-content type — the population that gets the bare 404.
  const pageOnly = {
    id: '241861353', status: 'current',
    operations: [
      { operation: 'read', targetType: 'page' },
      { operation: 'create', targetType: 'page' },
      { operation: 'create', targetType: 'whiteboard' },
    ],
  };

  it('reports create permission for our type alongside attachment permission', () => {
    expect(parseContentOperations(withAttachment, CC_TYPE)).toEqual({
      probe_status: 'ok',
      page_reachable: true,
      page_status: 'current',
      can_create_cc_type: true,
      can_create_attachment: true,
      can_create_page: false,
      can_update_page: false,
    });
  });

  it('reports the Add-pages-only user as unable to create our type', () => {
    expect(parseContentOperations(pageOnly, CC_TYPE)).toMatchObject({
      probe_status: 'ok',
      can_create_cc_type: false,
      can_create_attachment: false,
      can_create_page: true,
    });
  });

  it('reads update permission from an update/page operation', () => {
    const body = { ...pageOnly, operations: [...pageOnly.operations, { operation: 'update', targetType: 'page' }] };
    expect(parseContentOperations(body, CC_TYPE).can_update_page).toBe(true);
  });

  it('marks the page unreachable and keeps the HTTP status when the probe returns an error envelope', () => {
    const body = { statusCode: 404, message: 'com.atlassian.confluence.api.service.exceptions.NotFoundException' };
    expect(parseContentOperations(body, CC_TYPE)).toEqual({
      probe_status: 'page_unreachable',
      page_reachable: false,
      probe_http_status: 404,
    });
  });

  it('reads the v2 shape: operations nested under results, error status under errors[0]', () => {
    const v2 = { id: '275349583', status: 'current', operations: { results: pageOnly.operations } };
    expect(parseContentOperations(v2, CC_TYPE)).toMatchObject({
      probe_status: 'ok',
      page_status: 'current',
      can_create_cc_type: false,
      can_create_page: true,
    });
    const v2NotFound = { errors: [{ status: 404, code: 'NOT_FOUND', title: 'Cannot find a page with id [1]', detail: null }] };
    expect(parseContentOperations(v2NotFound, CC_TYPE)).toEqual({
      probe_status: 'page_unreachable',
      page_reachable: false,
      probe_http_status: 404,
    });
  });

  it('keeps an empty operations list inconclusive instead of naming a permission it never saw', () => {
    expect(parseContentOperations({ id: '1', status: 'current', operations: { results: [] } }, CC_TYPE)).toEqual({
      probe_status: 'failed',
      page_reachable: true,
      page_status: 'current',
    });
  });

  it('marks the probe failed when the body has no operations array', () => {
    expect(parseContentOperations({ id: '1', status: 'current' }, CC_TYPE)).toEqual({
      probe_status: 'failed',
      page_reachable: true,
      page_status: 'current',
    });
    expect(parseContentOperations(undefined, CC_TYPE)).toEqual({ probe_status: 'failed' });
  });
});

describe('userMessageForSaveFailure', () => {
  it('names the missing space permission when Confluence reports the caller cannot create our type', () => {
    const msg = userMessageForSaveFailure({ probe_status: 'ok', page_reachable: true, can_create_cc_type: false, can_create_page: true });
    expect(msg).toMatch(/Add attachments/);
    expect(msg).toMatch(/space admin/i);
    expect(msg).not.toMatch(/try again/i);
  });

  it('keeps the generic retry message when the probe did not prove a permission gap', () => {
    expect(userMessageForSaveFailure(undefined)).toBe('Failed to save. Please try again.');
    expect(userMessageForSaveFailure({ probe_status: 'failed' })).toBe('Failed to save. Please try again.');
    expect(userMessageForSaveFailure({ probe_status: 'ok', page_reachable: true, can_create_cc_type: true }))
      .toBe('Failed to save. Please try again.');
  });

  // Drafts are supported (lite-stg 2026-12-05): an unreachable page never
  // tells the user to publish it first; it keeps the generic copy.
  it('never tells the user to publish the page first when the page is unreachable', () => {
    const msg = userMessageForSaveFailure({ probe_status: 'page_unreachable', page_reachable: false });
    expect(msg).toBe(GENERIC_SAVE_FAILED_MESSAGE);
    expect(msg).not.toMatch(/publish/i);
  });
});

// The orchestration every editor's catch block calls: probe once, record the
// verdict on save_failed_diagnosed, hand back the copy to show.
describe('diagnoseSaveFailure', () => {
  const ctx = { surface: 'editor' as const, macro_type: 'mermaid' as const };
  const permissionGap = {
    probe_status: 'ok' as const, page_reachable: true, page_status: 'current',
    can_create_cc_type: false, can_create_attachment: false, can_create_page: true, can_update_page: true,
  };
  function bare404(): any {
    const err: any = new Error('createCustomContentV2: save returned no usable customContentId: […]');
    err.status = 404; err.code = 'NOT_FOUND'; err.errorShape = 'bare_not_found';
    return err;
  }

  beforeEach(() => vi.clearAllMocks());

  it('probes, records the verdict on save_failed_diagnosed, and returns the permission message', async () => {
    const probe = vi.fn().mockResolvedValue(permissionGap);

    const message = await diagnoseSaveFailure(bare404(), ctx, { diagnoseCreateNotFound: probe });

    expect(probe).toHaveBeenCalledTimes(1);
    expect(trackAnalyticsEvent).toHaveBeenCalledWith('save_failed_diagnosed', expect.objectContaining({
      feature_area: 'macro',
      surface: 'editor',
      macro_type: 'mermaid',
      error_shape: 'bare_not_found',
      error_code: 'NOT_FOUND',
      ...permissionGap,
    }));
    expect(message).toMatch(/Add attachments/);
  });

  it('does not probe and keeps the generic message when the error is not a create 404', async () => {
    const probe = vi.fn();
    const message = await diagnoseSaveFailure(new TypeError('Failed to fetch'), ctx, { diagnoseCreateNotFound: probe });
    expect(probe).not.toHaveBeenCalled();
    expect(trackAnalyticsEvent).not.toHaveBeenCalled();
    expect(message).toBe(GENERIC_SAVE_FAILED_MESSAGE);
  });

  it('still records the shape when the probe cannot answer, and keeps the generic message', async () => {
    const probe = vi.fn().mockResolvedValue({ probe_status: 'failed' });
    const message = await diagnoseSaveFailure(bare404(), ctx, { diagnoseCreateNotFound: probe });
    expect(trackAnalyticsEvent).toHaveBeenCalledWith('save_failed_diagnosed', expect.objectContaining({
      error_shape: 'bare_not_found', probe_status: 'failed',
    }));
    expect(message).toBe(GENERIC_SAVE_FAILED_MESSAGE);
  });

  it('gives up on a hanging probe after the time cap instead of blocking the toast', async () => {
    vi.useFakeTimers();
    try {
      const probe = vi.fn().mockReturnValue(new Promise(() => { /* never resolves */ }));
      const pending = diagnoseSaveFailure(bare404(), ctx, { diagnoseCreateNotFound: probe }, { timeoutMs: 50 });
      await vi.advanceTimersByTimeAsync(60);
      await expect(pending).resolves.toBe(GENERIC_SAVE_FAILED_MESSAGE);
      expect(trackAnalyticsEvent).toHaveBeenCalledWith('save_failed_diagnosed', expect.objectContaining({
        error_shape: 'bare_not_found', probe_status: 'failed',
      }));
    } finally {
      vi.useRealTimers();
    }
  });

  it('never rejects when the probe itself throws', async () => {
    const probe = vi.fn().mockRejectedValue(new Error('boom'));
    await expect(diagnoseSaveFailure(bare404(), ctx, { diagnoseCreateNotFound: probe })).resolves.toBe(GENERIC_SAVE_FAILED_MESSAGE);
  });
});

// The bare "Not Found" create 404 whose host-page probe ALSO 404s is the
// signature Confluence gives while it cannot settle the caller's permissions
// (a page the caller cannot see answers "Unable to find container content"
// instead — lite-stg, 2026-12-05). Production data: a tenant-wide hour on
// 2026-10-29 and the fleet-wide 2026-11-23 auth incident, both recovering on
// their own within minutes. Only that shape is retried automatically.
describe('isTransientAccessFailure', () => {
  const unreachable = { probe_status: 'page_unreachable' as const, page_reachable: false, probe_http_status: 404 };

  it('is true for a bare Not Found whose host page probe is unreachable', () => {
    expect(isTransientAccessFailure('bare_not_found', unreachable)).toBe(true);
  });

  it('is false for the container_not_found shape even when the page is unreachable', () => {
    expect(isTransientAccessFailure('container_not_found', unreachable)).toBe(false);
  });

  it('is false for a bare Not Found on a readable page (missing Add attachments permission)', () => {
    expect(isTransientAccessFailure('bare_not_found', {
      probe_status: 'ok', page_reachable: true, can_create_cc_type: false,
    })).toBe(false);
  });

  it('is false when the probe could not answer', () => {
    expect(isTransientAccessFailure('bare_not_found', { probe_status: 'failed' })).toBe(false);
    expect(isTransientAccessFailure(undefined, unreachable)).toBe(false);
  });
});

describe('parseSpaceProbe', () => {
  it('reads a v2 space body as ok', () => {
    expect(parseSpaceProbe({ id: '65802', key: 'SD', type: 'global' })).toEqual({ space_probe_status: 'ok' });
  });

  it('reads an empty ?keys= listing as not_visible', () => {
    expect(parseSpaceProbe({ results: [] })).toEqual({ space_probe_status: 'not_visible' });
  });

  it('reads a non-empty ?keys= listing as ok', () => {
    expect(parseSpaceProbe({ results: [{ id: '65802', key: 'SD' }] })).toEqual({ space_probe_status: 'ok' });
  });

  it('reads a v2 error envelope as not_visible with its HTTP status', () => {
    expect(parseSpaceProbe({ errors: [{ status: 404, code: 'NOT_FOUND', title: 'Not Found' }] }))
      .toEqual({ space_probe_status: 'not_visible', space_probe_http_status: 404 });
    expect(parseSpaceProbe({ statusCode: 403, message: 'Forbidden' }))
      .toEqual({ space_probe_status: 'not_visible', space_probe_http_status: 403 });
  });

  it('reads anything else as failed', () => {
    expect(parseSpaceProbe(undefined)).toEqual({ space_probe_status: 'failed' });
    expect(parseSpaceProbe('nope')).toEqual({ space_probe_status: 'failed' });
  });
});

describe('parseContentOperations page_created_at', () => {
  it('records the host page createdAt when the page is reachable', () => {
    const d = parseContentOperations({
      id: '1', status: 'draft', createdAt: '2026-12-04T09:29:00.000Z',
      operations: { results: [{ operation: 'read', targetType: 'page' }] },
    }, CC_TYPE);
    expect(d.page_created_at).toBe('2026-12-04T09:29:00.000Z');
  });
});

describe('saveWithTransientRetry', () => {
  const ctx = { surface: 'editor' as const, macro_type: 'mermaid' as const };
  const unreachable = { probe_status: 'page_unreachable' as const, page_reachable: false, probe_http_status: 404 };
  const permissionGap = {
    probe_status: 'ok' as const, page_reachable: true, page_status: 'current',
    can_create_cc_type: false, can_create_attachment: false,
  };
  function bare404(): any {
    const err: any = new Error('createCustomContentV2: save returned no usable customContentId: […]');
    err.status = 404; err.code = 'NOT_FOUND'; err.errorShape = 'bare_not_found';
    return err;
  }
  function container404(): any {
    const err: any = new Error('createCustomContentV2: container');
    err.status = 404; err.code = 'NOT_FOUND'; err.errorShape = 'container_not_found';
    return err;
  }
  const noSleep = () => Promise.resolve();

  beforeEach(() => vi.clearAllMocks());

  it('returns the first result without probing when the save succeeds', async () => {
    const save = vi.fn().mockResolvedValue('cc-1');
    const probe = vi.fn();
    await expect(saveWithTransientRetry(save, ctx, { diagnoseCreateNotFound: probe }, { sleep: noSleep })).resolves.toBe('cc-1');
    expect(save).toHaveBeenCalledTimes(1);
    expect(probe).not.toHaveBeenCalled();
    expect(trackAnalyticsEvent).not.toHaveBeenCalled();
  });

  it('retries a bare Not Found + page_unreachable after a pause and returns the retry result', async () => {
    const save = vi.fn().mockRejectedValueOnce(bare404()).mockResolvedValueOnce('cc-2');
    const probe = vi.fn().mockResolvedValue(unreachable);
    const sleep = vi.fn().mockResolvedValue(undefined);
    const onRetry = vi.fn();

    await expect(saveWithTransientRetry(save, ctx, { diagnoseCreateNotFound: probe }, { sleep, onRetry })).resolves.toBe('cc-2');

    expect(save).toHaveBeenCalledTimes(2);
    expect(sleep).toHaveBeenCalledWith(AUTO_RETRY_DELAYS_MS[0]);
    expect(onRetry).toHaveBeenCalledWith({ attempt: 1, maxAttempts: AUTO_RETRY_DELAYS_MS.length, delayMs: AUTO_RETRY_DELAYS_MS[0] });
    expect(trackAnalyticsEvent).toHaveBeenCalledTimes(1);
    expect(trackAnalyticsEvent).toHaveBeenCalledWith('save_failed_diagnosed', expect.objectContaining({
      error_shape: 'bare_not_found', probe_status: 'page_unreachable', auto_retry_attempt: 0, auto_retry_scheduled: true,
    }));
  });

  it('spends at most about 15 s over three retries, then throws with the diagnosed message', async () => {
    const save = vi.fn().mockRejectedValue(bare404());
    const probe = vi.fn().mockResolvedValue(unreachable);
    const sleep = vi.fn().mockResolvedValue(undefined);

    let thrown: any;
    try { await saveWithTransientRetry(save, ctx, { diagnoseCreateNotFound: probe }, { sleep }); } catch (e) { thrown = e; }

    expect(AUTO_RETRY_DELAYS_MS).toHaveLength(3);
    const total = AUTO_RETRY_DELAYS_MS.reduce((a, b) => a + b, 0);
    // Owner 2026-12-05: a user watching "Publishing…" should not wait a minute;
    // longer outages go to the background sync (release 3).
    expect(total).toBeLessThanOrEqual(15_000);
    expect(AUTO_RETRY_DELAYS_MS).toEqual([2_000, 4_000, 8_000]);
    expect(save).toHaveBeenCalledTimes(4);
    expect(sleep).toHaveBeenCalledTimes(3);
    expect(trackAnalyticsEvent).toHaveBeenCalledTimes(4);
    expect(trackAnalyticsEvent).toHaveBeenLastCalledWith('save_failed_diagnosed', expect.objectContaining({
      auto_retry_attempt: 3, auto_retry_scheduled: false,
    }));
    expect(thrown).toBeInstanceOf(Error);
    expect(thrown.diagnosedSaveFailureMessage).toBe(userMessageForSaveFailure(unreachable));
  });

  it('does not retry the container_not_found shape', async () => {
    const save = vi.fn().mockRejectedValue(container404());
    const probe = vi.fn().mockResolvedValue(unreachable);
    const sleep = vi.fn();
    await expect(saveWithTransientRetry(save, ctx, { diagnoseCreateNotFound: probe }, { sleep })).rejects.toBeInstanceOf(Error);
    expect(save).toHaveBeenCalledTimes(1);
    expect(sleep).not.toHaveBeenCalled();
    expect(trackAnalyticsEvent).toHaveBeenCalledWith('save_failed_diagnosed', expect.objectContaining({
      error_shape: 'container_not_found', auto_retry_attempt: 0, auto_retry_scheduled: false,
    }));
  });

  it('does not retry a bare Not Found on a readable page (permission gap)', async () => {
    const save = vi.fn().mockRejectedValue(bare404());
    const probe = vi.fn().mockResolvedValue(permissionGap);
    const sleep = vi.fn();
    let thrown: any;
    try { await saveWithTransientRetry(save, ctx, { diagnoseCreateNotFound: probe }, { sleep }); } catch (e) { thrown = e; }
    expect(save).toHaveBeenCalledTimes(1);
    expect(sleep).not.toHaveBeenCalled();
    expect(thrown.diagnosedSaveFailureMessage).toBe(userMessageForSaveFailure(permissionGap));
  });

  // Release 3: network failures are retried now (see "other transient
  // classes" below); a 4xx validation answer is still neither probed nor retried.
  it('does not probe or retry an error that is not a create 404 or a transient class', async () => {
    const err = Object.assign(new Error('Bad Request'), { status: 400 });
    const save = vi.fn().mockRejectedValue(err);
    const probe = vi.fn();
    const sleep = vi.fn();
    await expect(saveWithTransientRetry(save, ctx, { diagnoseCreateNotFound: probe }, { sleep })).rejects.toBe(err);
    expect(save).toHaveBeenCalledTimes(1);
    expect(probe).not.toHaveBeenCalled();
    expect(trackAnalyticsEvent).not.toHaveBeenCalled();
  });

  it('stops retrying when a later attempt fails with a different shape', async () => {
    const badRequest = Object.assign(new Error('Bad Request'), { status: 400 });
    const save = vi.fn().mockRejectedValueOnce(bare404()).mockRejectedValueOnce(badRequest);
    const probe = vi.fn().mockResolvedValue(unreachable);
    const sleep = vi.fn().mockResolvedValue(undefined);
    await expect(saveWithTransientRetry(save, ctx, { diagnoseCreateNotFound: probe }, { sleep })).rejects.toBe(badRequest);
    expect(save).toHaveBeenCalledTimes(2);
  });

  it('diagnoseSaveFailure reuses an already diagnosed message without probing or tracking again', async () => {
    const save = vi.fn().mockRejectedValue(bare404());
    const probe = vi.fn().mockResolvedValue(permissionGap);
    let thrown: any;
    try { await saveWithTransientRetry(save, ctx, { diagnoseCreateNotFound: probe }, { sleep: noSleep }); } catch (e) { thrown = e; }
    vi.clearAllMocks();
    const message = await diagnoseSaveFailure(thrown, ctx, { diagnoseCreateNotFound: probe });
    expect(message).toBe(userMessageForSaveFailure(permissionGap));
    expect(probe).not.toHaveBeenCalled();
    expect(trackAnalyticsEvent).not.toHaveBeenCalled();
  });
});

describe('isTransientAccessGiveUp', () => {
  const ctx = { surface: 'editor' as const, macro_type: 'mermaid' as const };
  function bare404(): any {
    const err: any = new Error('bare');
    err.status = 404; err.code = 'NOT_FOUND'; err.errorShape = 'bare_not_found';
    return err;
  }
  const noSleep = () => Promise.resolve();

  it('marks the error when the retries gave up on the transient-access shape', async () => {
    const probe = vi.fn().mockResolvedValue({ probe_status: 'page_unreachable', page_reachable: false, probe_http_status: 404 });
    let thrown: any;
    try { await saveWithTransientRetry(vi.fn().mockRejectedValue(bare404()), ctx, { diagnoseCreateNotFound: probe }, { sleep: noSleep }); } catch (e) { thrown = e; }
    expect(isTransientAccessGiveUp(thrown)).toBe(true);
  });

  it('does not mark a permission gap, a container_not_found, or an unrelated error', async () => {
    const gap = vi.fn().mockResolvedValue({ probe_status: 'ok', page_reachable: true, can_create_cc_type: false });
    let thrown: any;
    try { await saveWithTransientRetry(vi.fn().mockRejectedValue(bare404()), ctx, { diagnoseCreateNotFound: gap }, { sleep: noSleep }); } catch (e) { thrown = e; }
    expect(isTransientAccessGiveUp(thrown)).toBe(false);
    expect(isTransientAccessGiveUp(new TypeError('x'))).toBe(false);
    expect(isTransientAccessGiveUp(undefined)).toBe(false);
  });
});

describe('save_failed_diagnosed carries the failed request identity', () => {
  it('records the real HTTP status and trace id of the failed save', async () => {
    const err: any = new Error('bare');
    err.status = 404; err.code = 'NOT_FOUND'; err.errorShape = 'bare_not_found';
    err.responseHttpStatus = 200; err.traceId = 'c-9'; err.traceHeader = 'x-trace-id';
    vi.mocked(trackAnalyticsEvent).mockClear();
    await diagnoseSaveFailure(err, { surface: 'editor', macro_type: 'mermaid' }, { diagnoseCreateNotFound: vi.fn().mockResolvedValue({ probe_status: 'failed' }) });
    expect(trackAnalyticsEvent).toHaveBeenCalledWith('save_failed_diagnosed', expect.objectContaining({
      response_http_status: 200, trace_id: 'c-9', trace_header: 'x-trace-id',
    }));
  });
});

// ADR-0013 release 3 (owner 2026-12-05): the same ~15 s silent window also
// covers the other transient classes — 429, 5xx, a network failure and a Forge
// bridge timeout — for creates and updates alike. A 4xx validation answer is
// not retried.
describe('saveWithTransientRetry: release 2 default (local-first-sync-enabled OFF)', () => {
  const ctx = { surface: 'editor' as const, macro_type: 'graph' as const };
  it('does not retry a network failure unless retryServerAndNetwork is true', async () => {
    const err = new TypeError('Failed to fetch');
    const save = vi.fn().mockRejectedValue(err);
    const sleep = vi.fn();
    await expect(saveWithTransientRetry(save, ctx, { diagnoseCreateNotFound: vi.fn() }, { sleep })).rejects.toBe(err);
    expect(save).toHaveBeenCalledTimes(1);
    expect(sleep).not.toHaveBeenCalled();
  });
});

describe('saveWithTransientRetry: other transient classes', () => {
  const ctx = { surface: 'editor' as const, macro_type: 'graph' as const };
  const noSleep = () => Promise.resolve();
  const withStatus = (status: number) => Object.assign(new Error(`HTTP ${status}`), { status });
  beforeEach(() => vi.clearAllMocks());

  it.each([
    ['429', () => withStatus(429)],
    ['500', () => withStatus(500)],
    ['503', () => withStatus(503)],
    ['502 non-JSON (ForgeRequestError)', () => Object.assign(new Error('Non-JSON response'), { name: 'ForgeRequestError', status: 502 })],
    ['network', () => new TypeError('Failed to fetch')],
    ['bridge timeout', () => new Error('The request timed out')],
  ])('retries %s silently and returns the retry result, without a probe', async (_label, make) => {
    const save = vi.fn().mockRejectedValueOnce(make()).mockResolvedValueOnce('cc-ok');
    const probe = vi.fn();
    const onRetry = vi.fn();
    await expect(saveWithTransientRetry(save, ctx, { diagnoseCreateNotFound: probe }, { sleep: noSleep, onRetry, retryServerAndNetwork: true })).resolves.toBe('cc-ok');
    expect(save).toHaveBeenCalledTimes(2);
    expect(onRetry).toHaveBeenCalledTimes(1);
    expect(probe).not.toHaveBeenCalled();
  });

  it('gives up after the same three retries and rethrows the last error', async () => {
    const save = vi.fn().mockRejectedValue(withStatus(503));
    await expect(saveWithTransientRetry(save, ctx, { diagnoseCreateNotFound: vi.fn() }, { sleep: noSleep, retryServerAndNetwork: true })).rejects.toMatchObject({ status: 503 });
    expect(save).toHaveBeenCalledTimes(AUTO_RETRY_DELAYS_MS.length + 1);
  });

  it.each([400, 403, 409, 413])('does not retry a %s', async (status) => {
    const save = vi.fn().mockRejectedValue(withStatus(status));
    await expect(saveWithTransientRetry(save, ctx, { diagnoseCreateNotFound: vi.fn() }, { sleep: noSleep, retryServerAndNetwork: true })).rejects.toMatchObject({ status });
    expect(save).toHaveBeenCalledTimes(1);
  });

  it('carries the structured probe result so E1 can be proven, not guessed', async () => {
    const err: any = Object.assign(new Error('x'), { status: 404, code: 'NOT_FOUND', errorShape: 'bare_not_found' });
    const probe = vi.fn().mockResolvedValue({ probe_status: 'ok', page_reachable: true, can_create_cc_type: false, can_create_attachment: false });
    const thrown = await saveWithTransientRetry(vi.fn().mockRejectedValue(err), ctx, { diagnoseCreateNotFound: probe }, { sleep: noSleep, retryServerAndNetwork: true }).catch((e) => e);
    expect(provesNoCreatePermission(thrown)).toBe(true);
    expect(provesNoCreatePermission(withStatus(500))).toBe(false);
  });
});

// Review items 5 and 9: which failed Publish commits the macro.
describe('classifyPublishFailure', () => {
  const s = (status: number, extra: any = {}) => Object.assign(new Error(`HTTP ${status}`), { status, ...extra });
  it.each([
    ['bare 404 + page unreachable (transient access)', s(404, { errorShape: 'bare_not_found', saveFailureDiagnosis: { probe_status: 'page_unreachable' } }), 'commit'],
    ['bare 404, probe failed (unproven)', s(404, { errorShape: 'bare_not_found', saveFailureDiagnosis: { probe_status: 'failed' } }), 'commit'],
    ['bare 404 + proven missing permission (E1)', s(404, { errorShape: 'bare_not_found', saveFailureDiagnosis: { probe_status: 'ok', can_create_cc_type: false } }), 'commit-failed-permission'],
    ['409', s(409), 'commit'],
    ['429', s(429), 'commit'],
    ['500', s(500), 'commit'],
    ['network', new TypeError('Failed to fetch'), 'commit'],
    ['no status (unknown)', new Error('weird'), 'commit'],
    ['400', s(400), 'refused'],
    ['403', s(403), 'refused'],
    ['413', s(413), 'refused'],
    ['422', s(422), 'refused'],
    ['404 container not found', s(404, { errorShape: 'container_not_found' }), 'refused'],
  ])('%s -> %s', (_l, err, expected) => {
    expect(classifyPublishFailure(err)).toBe(expected);
  });
});

describe('diagnoseSaveFailure: no page edit permission (#1604)', () => {
  it('returns the plain message without probing', async () => {
    const { NoPageEditPermissionError, NO_PAGE_EDIT_PERMISSION_MESSAGE } = await import('@/features/titleDraft/canEdit');
    const prober = { diagnoseCreateNotFound: vi.fn() };
    expect(await diagnoseSaveFailure(new NoPageEditPermissionError(), { surface: 'byline', macro_type: 'sequence' } as any, prober as any))
      .toBe(NO_PAGE_EDIT_PERMISSION_MESSAGE);
    expect(prober.diagnoseCreateNotFound).not.toHaveBeenCalled();
  });
});
