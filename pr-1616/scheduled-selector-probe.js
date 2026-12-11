import api, { route, getAppContext } from '@forge/api';
import { chooseFallbackSpace } from './candidate';
import { chooseMostActiveSpace } from './sample-page-space';

async function get(path) {
  const response = await api.asApp().requestConfluence(path, { headers: { accept: 'application/json' } });
  const body = response.ok ? await response.json() : {};
  return { status: response.status, results: body.results ?? body.operations ?? [] };
}
const safe = (choice) => ({ pagesSeen: choice.pagesSeen, editors: choice.editors, hasSpace: Boolean(choice.space) });
export async function run(request, context) {
  try {
    const actual = await chooseMostActiveSpace();
    const simulation = await chooseMostActiveSpace(Date.now() + 31 * 86400000);
    const fallback = await chooseFallbackSpace();
    const spaces = await get(route`/wiki/api/v2/spaces?status=current&type=global&sort=key&limit=25`);
    const spaceOps = [];
    for (const s of spaces.results.slice(0, 5)) {
      const ops = await get(route`/wiki/api/v2/spaces/${s.id}/operations`);
      const perm = await get(route`/wiki/api/v2/spaces/${s.id}/permissions?limit=250`);
      spaceOps.push({ opsStatus: ops.status, operations: ops.results, permissionsStatus: perm.status, broadReader: perm.results.some(p => (p.principal?.type === 'group' || (p.principal?.type === 'access-class' && p.principal?.id === 'ALL_LICENSED_USERS')) && p.operation?.key === 'read' && p.operation?.targetType === 'space') });
    }
    console.log(JSON.stringify({ tag: 'gannet-backfill-probe', environment: getAppContext().environmentType, hasUser: Boolean(request?.context?.accountId || context?.accountId), hasInstallContext: Boolean(context?.installContext), actual: safe(actual), simulatedQuietWindow: safe(simulation), fallbackHasSpace: Boolean(fallback), spacesStatus: spaces.status, globalSpaces: spaces.results.length, spaceOps }));
  } catch (e) {
    console.log(JSON.stringify({ tag: 'gannet-backfill-probe', error: e.message, step: e.step, status: e.status }));
  }
}
