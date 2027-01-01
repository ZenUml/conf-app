const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}'
const LOCAL_ID_RE = new RegExp(`^ari-cloud-ecosystem--extension-(${UUID})-(${UUID})-static-`)

/**
 * The app and environment this iframe is running as.
 *
 * `localId` is the ARI with every `/` and `:` flattened to `-`, so the two
 * UUIDs can only be pulled out by their fixed shape — which is unambiguous,
 * because a UUID's segment lengths are fixed. The environment is then checked
 * against the context's own `environmentId`: if a future Forge change alters
 * either shape they stop agreeing, and we write nothing rather than write a key
 * that renders as an unknown extension on a customer's page.
 */
export function resolveIdentity(
  context: { localId?: string; environmentId?: string } | undefined,
): { appId: string; environmentId: string } | null {
  const match = LOCAL_ID_RE.exec(context?.localId ?? '')
  if (!match) return null
  const [, appId, environmentId] = match
  if (context?.environmentId && context.environmentId !== environmentId) return null
  return { appId, environmentId }
}
