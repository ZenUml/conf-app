import { describe, it, expect, afterEach, vi } from 'vitest'
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import config from '../../.storybook/main'
import { storybookVendorMermaid, VENDOR_MERMAID_PLUGIN } from '../../.storybook/vendorMermaid'

// Storybook-only wiring. None of this ships in a Forge bundle; each rule below
// keeps a group of stories from failing in `storybook dev` or `storybook build`.

// tests/test-setup.ts mocks '@forge/bridge', which resolves to this same stub
// file in Vitest, so read the real stub module.
type BridgeStub = typeof import('@/stubs/forge-bridge')
const loadStub = () => vi.importActual<BridgeStub>('@/stubs/forge-bridge')

describe('Storybook @forge/bridge stub', () => {
  // The real bridge's router and Modal methods return Promises, and app code
  // chains on them (openUrl: `router.open(url).catch(...)`). A stub that
  // returns undefined throws "Cannot read properties of undefined (reading
  // 'catch')" in any story that clicks through to openUrl.
  it('router.open and router.navigate return Promises like the real bridge', async () => {
    const { router } = await loadStub()
    const open = router.open('https://zenuml.com')
    const navigate = router.navigate('/wiki/spaces/S/pages/1')
    expect(open).toBeInstanceOf(Promise)
    expect(navigate).toBeInstanceOf(Promise)
    await expect(open).resolves.toBeUndefined()
    await expect(navigate).resolves.toBeUndefined()
  })

  it('Modal open and close return Promises like the real bridge', async () => {
    const { Modal } = await loadStub()
    const modal = new Modal({ resource: 'x' })
    expect(modal.open()).toBeInstanceOf(Promise)
    expect(modal.close()).toBeInstanceOf(Promise)
  })
})

describe('Storybook main config', () => {
  // Vite (root = project root) already serves public/ in dev and copies it into
  // the build. Listing public/ in staticDirs as well makes Storybook's static
  // handler, which runs before Vite, answer `/image/x.png?import` with the raw
  // PNG. The browser then refuses it as a module script and every story of a
  // component with `<img src="/image/...">` (GetStarted) fails to load in dev.
  it('does not serve public/ through staticDirs', () => {
    const publicDir = resolve(__dirname, '../../public')
    const configDir = resolve(__dirname, '../../.storybook')
    const dirs = (Array.isArray(config.staticDirs) ? config.staticDirs : []).map((d: string | { from: string }) =>
      resolve(configDir, typeof d === 'string' ? d : d.from)
    )
    expect(dirs).not.toContain(publicDir)
  })

  // The app's rollup-plugin-copy writes Mermaid to the hard-coded project
  // `dist/vendor/mermaid`, not to Storybook's output directory, so the static
  // Storybook had no /vendor and every Mermaid story failed to fetch it.
  it('replaces the app copy plugin with a vendor-mermaid copy into the Storybook output', async () => {
    const base = { plugins: [{ name: 'copy' }, { name: 'vite:vue' }] }
    const merged = await config.viteFinal!(base as never, { configType: 'PRODUCTION' } as never)
    const names = (merged.plugins ?? []).flat(Infinity).map((p: any) => p?.name)
    expect(names).toContain(VENDOR_MERMAID_PLUGIN)
    expect(names).toContain('vite:vue')
    expect(names).not.toContain('copy')
  })
})

describe('storybookVendorMermaid', () => {
  let out: string | undefined
  afterEach(() => {
    if (out) rmSync(out, { recursive: true, force: true })
    out = undefined
  })

  it('copies the Mermaid entry and its chunk family into <outDir>/vendor/mermaid', async () => {
    out = mkdtempSync(join(tmpdir(), 'sb-vendor-mermaid-'))
    const plugin = storybookVendorMermaid()
    expect(plugin.apply).toBe('build')
    await (plugin.writeBundle as any).call({}, { dir: out }, {})
    expect(existsSync(join(out, 'vendor/mermaid/mermaid.esm.min.mjs'))).toBe(true)
    const chunks = readdirSync(join(out, 'vendor/mermaid/chunks/mermaid.esm.min'))
    expect(chunks.length).toBeGreaterThan(0)
    expect(chunks.every((f) => f.endsWith('.mjs'))).toBe(true)
  })
})
