import api, { getAppContext, route } from '@forge/api';
import { chooseMostActiveSpace, chooseFallbackSpace } from './candidate';
import { chooseFallbackSpace as chooseKeyOrder } from './baseline';

async function query(path) {
  const res = await api.asApp().requestConfluence(path, { headers: { accept: 'application/json' } });
  return { status: res.status, body: res.ok ? await res.json() : {} };
}
async function activityDetails(activity) {
  const ids = [...activity.keys()].slice(0, 25).join(',');
  if (!ids) return { known: 0 };
  const response = await query(route`/wiki/api/v2/spaces?ids=${ids}&limit=25`);
  const spaces = await Promise.all((response.body.results ?? []).slice(0, 5).map(async s => {
    const id = String(s.id);
    const [ops, perms] = await Promise.all([
      query(route`/wiki/api/v2/spaces/${id}/operations`),
      query(route`/wiki/api/v2/spaces/${id}/permissions?limit=250`),
    ]);
    return { type: s.type, status: s.status, editors: activity.get(id)?.authors.size,
      canCreate: (ops.body.operations ?? []).some(op => op.operation === 'create' && op.targetType === 'page'),
      groupRead: (perms.body.results ?? []).some(p => (p.principal?.type === 'group' || (p.principal?.type === 'access-class' && p.principal?.id === 'ALL_LICENSED_USERS')) && p.operation?.key === 'read' && p.operation?.targetType === 'space') };
  }));
  return { known: activity.size, lookupStatus: response.status, returned: (response.body.results ?? []).length, spaces };
}

export async function run(request, context) {
  try {
    const actual = await chooseMostActiveSpace();
    const candidate = actual.space ? actual : await chooseFallbackSpace(actual.activity);
    const alphabetical = await chooseKeyOrder();
    const quiet = await chooseMostActiveSpace(Date.now() + 31 * 86400000);
    const oldPages = await chooseFallbackSpace(quiet.activity);
    const noPagesFixture = await chooseFallbackSpace(new Map());
    const audit = await activityDetails(actual.activity);
    const list = await query(route`/wiki/api/v2/spaces?status=current&type=global&sort=key&limit=25`);
    const later = (list.body.results ?? []).find(s => alphabetical && s.key > alphabetical.key);
    const baseActivity = { authors: new Set(), latestEdit: Date.now() - 40 * 86400000 };
    const fixtureRecent = later && alphabetical && await chooseFallbackSpace(new Map([
      [alphabetical.id, baseActivity],
      [String(later.id), { authors: new Set(['fixture-editor']), latestEdit: Date.now() }],
    ]));
    const fixtureOld = later && alphabetical && await chooseFallbackSpace(new Map([
      [alphabetical.id, baseActivity],
      [String(later.id), { authors: new Set(), latestEdit: Date.now() - 31 * 86400000 }],
    ]));
    console.log(JSON.stringify({
      tag: 'sample-page-ranked-fallback-probe',
      environment: getAppContext().environmentType,
      hasUser: Boolean(request?.context?.accountId || context?.accountId),
      hasInstallContext: Boolean(context?.installContext),
      audit, fixtureRecentWins: Boolean(fixtureRecent?.space.id === String(later?.id)), fixtureOldWins: Boolean(fixtureOld?.space.id === String(later?.id)),
      actual: { pagesSeen: actual.pagesSeen, primaryFound: Boolean(actual.space), foundFallback: Boolean(candidate?.space),
        selectedEditors: candidate?.editors ?? null, differsFromKeyOrder: Boolean(candidate?.space && alphabetical && candidate.space.id !== alphabetical.id) },
      advancedClock: { pagesSeen: quiet.pagesSeen, selectedEditors: oldPages?.editors ?? null,
        selectedHasEditHistory: Boolean(oldPages?.space && quiet.activity.has(oldPages.space.id)),
        differsFromKeyOrder: Boolean(oldPages?.space && alphabetical && oldPages.space.id !== alphabetical.id) },
      noPagesFixtureMatchesKeyOrder: Boolean(noPagesFixture?.space && alphabetical && noPagesFixture.space.id === alphabetical.id),
    }));
  } catch (e) {
    console.log(JSON.stringify({ tag: 'sample-page-ranked-fallback-probe', error: e.message, step: e.step, status: e.status }));
  }
}
