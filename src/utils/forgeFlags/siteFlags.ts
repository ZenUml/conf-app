import { mapEnvironment, type FeatureFlagEnvironment } from '@/utils/forgeFlagEnvironment'

/** The part of the @forge/bridge FeatureFlags client these readers use. */
export interface FlagClient {
  initialize(
    user: {
      attributes?: Record<string, string | number>
      identifiers?: { installContext?: string; accountId?: string }
    },
    config?: { environment: FeatureFlagEnvironment },
  ): Promise<void>
  checkFlag(flagName: string, defaultValue?: boolean): boolean
  shutdown(): void
}

export interface SiteFlagContext {
  cloudId?: string
  accountId?: string
  environmentType?: string
}

export async function createForgeFlagClient(): Promise<FlagClient> {
  const { FeatureFlags } = await import('@forge/bridge')
  return new FeatureFlags() as unknown as FlagClient
}

/**
 * Reads Forge flags with a short-lived client for this site and returns
 * `read(client)`. The Custom UI context has no `installContext` field: the
 * install ARI is built from cloudId and sent as an attribute, with accountId as
 * the bucketing identifier. Fail-closed: no cloudId or any error returns
 * `fallback`. The client is always shut down.
 */
export async function readSiteFlags<T>(
  context: SiteFlagContext | undefined,
  read: (client: FlagClient) => T,
  fallback: T,
  {
    createClient = createForgeFlagClient,
    onError,
  }: { createClient?: () => Promise<FlagClient>; onError?: (error: unknown) => void } = {},
): Promise<T> {
  const cloudId = context?.cloudId
  if (!cloudId) return fallback
  let client: FlagClient | undefined
  try {
    client = await createClient()
    await client.initialize(
      {
        attributes: { installContext: `ari:cloud:confluence::site/${cloudId}` },
        identifiers: { accountId: context?.accountId },
      },
      { environment: mapEnvironment(context?.environmentType) },
    )
    return read(client)
  } catch (error) {
    onError?.(error)
    return fallback
  } finally {
    try {
      client?.shutdown()
    } catch {
      // best-effort cleanup
    }
  }
}
