import { copyFile, mkdir, readdir } from 'node:fs/promises'
import path from 'node:path'
import { createRequire } from 'node:module'

export const VENDOR_MERMAID_PLUGIN = 'storybook-vendor-mermaid'

// The subset of a Vite plugin used here. The root tsconfig (moduleResolution "node")
// cannot resolve vite's type exports, so the type is spelled out instead of imported.
type BuildCopyPlugin = {
  name: string
  apply: 'build'
  writeBundle: (options: { dir?: string }) => Promise<void>
}

/**
 * Build-only: copy Mermaid's runtime into `<storybook output>/vendor/mermaid/`.
 *
 * The app loads Mermaid at runtime from `vendor/mermaid/` (src/utils/mermaid/loadMermaid.ts).
 * The app build copies it with rollup-plugin-copy to the hard-coded project `dist/`, which is
 * not Storybook's output directory, so the static Storybook had no `/vendor` and every Mermaid
 * story failed with "Failed to fetch … /vendor/mermaid/…". Same file set as the app copy:
 * the production entry and its minified chunk family. `storybook dev` is served by the app's
 * `vendor-mermaid-dev` middleware instead.
 */
export function storybookVendorMermaid(): BuildCopyPlugin {
  return {
    name: VENDOR_MERMAID_PLUGIN,
    apply: 'build',
    async writeBundle(options) {
      if (!options.dir) return
      const require = createRequire(import.meta.url)
      const source = path.join(path.dirname(require.resolve('mermaid/package.json')), 'dist')
      const dest = path.join(options.dir, 'vendor', 'mermaid')
      const chunkDir = path.join('chunks', 'mermaid.esm.min')
      await mkdir(path.join(dest, chunkDir), { recursive: true })
      await copyFile(path.join(source, 'mermaid.esm.min.mjs'), path.join(dest, 'mermaid.esm.min.mjs'))
      const chunks = (await readdir(path.join(source, chunkDir))).filter((f) => f.endsWith('.mjs'))
      await Promise.all(
        chunks.map((f) => copyFile(path.join(source, chunkDir, f), path.join(dest, chunkDir, f)))
      )
    },
  }
}
