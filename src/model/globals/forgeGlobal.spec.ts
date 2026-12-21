import { afterEach, describe, it, expect, vi } from 'vitest'
import { buildAppPageUrl, openModal, resolveZenumlRemoteBaseUrl } from './forgeGlobal'

const openSpy = vi.fn()
vi.mock('@forge/bridge', () => ({
  Modal: class {
    constructor(public options: unknown) {}
    open() {
      return openSpy()
    }
  },
}))

// The caller guards against a double open by awaiting this. Dropping open()'s
// promise released that guard before the bridge had opened anything, and threw
// away its rejection with it.
describe('openModal', () => {
  it('settles only when the bridge open settles', async () => {
    let release: (() => void) | undefined
    openSpy.mockReturnValueOnce(new Promise<void>((resolve) => { release = resolve }))

    let settled = false
    const pending = openModal({ resource: 'main' }).then(() => { settled = true })
    await Promise.resolve()
    expect(settled).toBe(false)

    release!()
    await pending
    expect(settled).toBe(true)
  })

  it('propagates a bridge failure to the caller', async () => {
    openSpy.mockReturnValueOnce(Promise.reject(new Error('bridge refused')))
    await expect(openModal({ resource: 'main' })).rejects.toThrow('bridge refused')
  })
})

// Guards the variant→backend-origin mapping used by callRemote/invokeRemote.
// The resolved origin MUST match the `connect` remote's baseUrl (manifest
// ${BACKEND_API_BASE_URL}) for each variant, or the Forge invocation token is
// rejected by the backend (symptom: AI Repair returns
// "Remote could not verify the Forge Invocation Token").
describe('resolveZenumlRemoteBaseUrl', () => {
  afterEach(() => vi.unstubAllEnvs())

  it('uses a local HTTPS origin only for the development Forge environment', () => {
    vi.stubEnv('VITE_JOINT_DEBUG_REMOTE_BASE_URL', 'https://example.ngrok-free.app')
    expect(resolveZenumlRemoteBaseUrl('DEVELOPMENT', { isAsyncApi: true })).toBe(
      'https://example.ngrok-free.app',
    )
    expect(resolveZenumlRemoteBaseUrl('STAGING', { isAsyncApi: true })).toBe(
      'https://conf-stg-lite.zenuml.com',
    )
    expect(resolveZenumlRemoteBaseUrl('PRODUCTION', { isAsyncApi: true })).toBe(
      'https://zenapi.zenuml.com',
    )
  })

  it('rejects a local override that is not an HTTPS origin', () => {
    vi.stubEnv('VITE_JOINT_DEBUG_REMOTE_BASE_URL', 'http://localhost:8789/path')
    expect(() => resolveZenumlRemoteBaseUrl('DEVELOPMENT', { isLite: true })).toThrow(
      'VITE_JOINT_DEBUG_REMOTE_BASE_URL must be an HTTPS origin',
    )
  })

  it('ignores the local override outside Vite dev mode', () => {
    vi.stubEnv('VITE_JOINT_DEBUG_REMOTE_BASE_URL', 'https://example.ngrok-free.app')
    vi.stubEnv('DEV', false)
    expect(resolveZenumlRemoteBaseUrl('DEVELOPMENT', { isLite: true })).toBe(
      'https://conf-stg-lite.zenuml.com',
    )
  })

  describe('asyncapi variant', () => {
    // Regression: asyncapi used to fall through to the FULL branch and hit
    // conf-stg-full, which is not its backend nor a declared remote.
    it('staging → conf-stg-lite (the shared Lite Pages project)', () => {
      expect(resolveZenumlRemoteBaseUrl('STAGING', { isAsyncApi: true })).toBe(
        'https://conf-stg-lite.zenuml.com',
      )
    })

    it('production → zenapi.zenuml.com (conf-lite custom domain, not conf-lite.zenuml.com)', () => {
      expect(resolveZenumlRemoteBaseUrl('PRODUCTION', { isAsyncApi: true })).toBe(
        'https://zenapi.zenuml.com',
      )
    })

    it('never resolves to a conf-*-full host', () => {
      for (const env of ['DEVELOPMENT', 'STAGING', 'PRODUCTION']) {
        expect(resolveZenumlRemoteBaseUrl(env, { isAsyncApi: true })).not.toContain('full')
      }
    })
  })

  describe('other variants are unchanged', () => {
    it('lite → conf-*-lite', () => {
      expect(resolveZenumlRemoteBaseUrl('STAGING', { isLite: true })).toBe(
        'https://conf-stg-lite.zenuml.com',
      )
      expect(resolveZenumlRemoteBaseUrl('PRODUCTION', { isLite: true })).toBe(
        'https://conf-lite.zenuml.com',
      )
    })

    it('diagramly is treated as lite', () => {
      expect(resolveZenumlRemoteBaseUrl('PRODUCTION', { isDiagramly: true })).toBe(
        'https://conf-lite.zenuml.com',
      )
    })

    it('full (no flags) → conf-*-full', () => {
      expect(resolveZenumlRemoteBaseUrl('STAGING', {})).toBe('https://conf-stg-full.zenuml.com')
      expect(resolveZenumlRemoteBaseUrl('PRODUCTION', {})).toBe('https://conf-full.zenuml.com')
    })
  })
})

// DEVELOPMENT used to resolve https://confluence-plugin.pages.dev, a Pages
// project no workflow deploys. It drifted out of date and stopped routing
// newer backend paths (/forge-upload-attachment answered 405 from the static
// handler), so every dev Forge environment silently lost them. These pin the
// two properties that matter: dev points somewhere CI actually deploys, and it
// agrees with the backend the whimet4 workflow declares in the manifest.
describe('resolveZenumlRemoteBaseUrl — DEVELOPMENT targets a maintained backend', () => {
  const DEPLOYED_BY_CI = [
    'https://conf-stg-lite.zenuml.com',
    'https://conf-stg-full.zenuml.com',
    'https://conf-lite.zenuml.com',
    'https://conf-full.zenuml.com',
    'https://zenapi.zenuml.com',
  ]

  it.each([
    ['lite', { isLite: true }],
    ['diagramly', { isDiagramly: true }],
    ['full', {}],
    ['asyncapi', { isAsyncApi: true }],
  ])('never sends %s dev traffic to an undeployed project', (_label, flags) => {
    const url = resolveZenumlRemoteBaseUrl('DEVELOPMENT', flags)
    expect(url).toBeDefined()
    expect(url).not.toContain('confluence-plugin.pages.dev')
    expect(DEPLOYED_BY_CI).toContain(url)
  })

  it('dev lite matches what the whimet4 workflow sets as BACKEND_API_BASE_URL', () => {
    // .github/workflows/deploy-whimet4.yml sets conf-stg-lite. A mismatch here
    // means invokeRemote cannot resolve a declared remote — the failure this
    // mapping caused in the first place.
    expect(resolveZenumlRemoteBaseUrl('DEVELOPMENT', { isLite: true }))
      .toBe('https://conf-stg-lite.zenuml.com')
  })

  it('keeps asyncapi off the full backend in dev, as in staging and prod', () => {
    expect(resolveZenumlRemoteBaseUrl('DEVELOPMENT', { isAsyncApi: true })).not.toContain('full')
  })
})

// CI builds the PR validation slot with its own backend alias. The override is
// build-time only and accepts nothing but a *.zenuml.com https origin.
describe('resolveZenumlRemoteBaseUrl — VITE_REMOTE_BASE_URL_OVERRIDE', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it('uses a valid override instead of the map entry', () => {
    vi.stubEnv('VITE_REMOTE_BASE_URL_OVERRIDE', 'https://conf-stg-lite-pr.zenuml.com')
    expect(resolveZenumlRemoteBaseUrl('DEVELOPMENT', { isLite: true }))
      .toBe('https://conf-stg-lite-pr.zenuml.com')
  })

  it.each([
    'http://conf-stg-lite-pr.zenuml.com',
    'https://evil.example.com',
    'https://conf-stg-lite-pr.zenuml.com/path',
    'https://conf-stg-lite-pr.zenuml.com:8443',
    'https://user@conf-stg-lite-pr.zenuml.com',
    'https://zenuml.com.evil.com',
    'not a url',
  ])('ignores the invalid override %s', (value) => {
    vi.stubEnv('VITE_REMOTE_BASE_URL_OVERRIDE', value)
    expect(resolveZenumlRemoteBaseUrl('DEVELOPMENT', { isLite: true }))
      .toBe('https://conf-stg-lite.zenuml.com')
  })

  it('keeps the existing map when the override is unset or empty', () => {
    vi.stubEnv('VITE_REMOTE_BASE_URL_OVERRIDE', '')
    expect(resolveZenumlRemoteBaseUrl('STAGING', { isLite: true })).toBe('https://conf-stg-lite.zenuml.com')
    expect(resolveZenumlRemoteBaseUrl('PRODUCTION', { isLite: true })).toBe('https://conf-lite.zenuml.com')
  })
})

describe('Forge Tunnel global page links', () => {
  const app = '00000000-0000-4000-8000-000000000001'
  const env = '00000000-0000-4000-8000-000000000002'
  const context = { localId: `ari-cloud-ecosystem--extension-${app}-${env}-static-zenuml-page-banner`, environmentId: env }
  afterEach(() => vi.unstubAllGlobals())

  it('uses the banner context when the tunnel iframe is served at /', () => {
    vi.stubGlobal('location', new URL('http://localhost:8000/'))
    expect(buildAppPageUrl('zenuml-diagram-gallery', context)).toBe(`/wiki/apps/${app}/${env}/zenuml-diagram-gallery`)
    expect(buildAppPageUrl('gallery', { ...context, environmentId: app })).toBeUndefined()
    expect(buildAppPageUrl('gallery')).toBeUndefined()
  })

  it('keeps the deployed iframe path authoritative', () => {
    vi.stubGlobal('location', new URL('https://example.org/installed/env/resource/'))
    expect(buildAppPageUrl('gallery', context)).toBe('/wiki/apps/installed/env/gallery')
  })
})
