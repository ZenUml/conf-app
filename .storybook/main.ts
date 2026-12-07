import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { mergeConfig, type UserConfig } from 'vite'
import type { StorybookConfig } from '@storybook/vue3-vite'
import { ZENUML_CORE_CLOSURE_GUARD } from '../scripts/build/zenumlCoreClosureGuard.mjs'
import { storybookVendorMermaid } from './vendorMermaid'

const __dirname = path.dirname(fileURLToPath(import.meta.url))

const config: StorybookConfig = {
  stories: ['../src/**/*.stories.@(js|jsx|mjs|ts|tsx)'],
  // No staticDirs for public/: Vite (root = project root) serves public/ in dev and
  // copies it into the build. Storybook's static handler runs before Vite, so listing
  // public/ here answered `/image/x.png?import` with the raw PNG and every story of a
  // component with `<img src="/image/...">` (GetStarted) failed to load in dev.
  addons: ['@storybook/addon-docs', '@storybook/addon-a11y'],
  framework: {
    name: '@storybook/vue3-vite',
    options: {},
  },
  viteFinal: async (baseConfig) => {
    // The app's vite.config.mjs is loaded here as well. Its @zenuml/core closure
    // guard checks app load roots; in a Storybook build each story is a load root
    // and may import the renderer statically, so the guard is dropped here.
    // The app's rollup-plugin-copy ('copy') writes to the hard-coded project dist/, not to
    // Storybook's output; storybookVendorMermaid copies Mermaid where the static Storybook
    // serves it.
    const dropped = new Set([ZENUML_CORE_CLOSURE_GUARD, 'copy'])
    const plugins = (baseConfig.plugins ?? [])
      .flat(Infinity)
      .filter((p) => !(p && typeof p === 'object' && 'name' in p && dropped.has(p.name as string)))
    plugins.push(storybookVendorMermaid())
    return mergeConfig({ ...baseConfig, plugins }, {
      define: {
        'import.meta.env.PRODUCT_TYPE': JSON.stringify(process.env.PRODUCT_TYPE || 'lite'),
        'import.meta.env.VITE_APP_VERSION': JSON.stringify('storybook'),
        'import.meta.env.VITE_APP_COMMIT': JSON.stringify('storybook'),
        'import.meta.env.VITE_MIXPANEL_TOKEN': JSON.stringify(''),
      },
      resolve: {
        alias: [
          {
            find: /^@\/utils\/analytics\/trackAnalyticsEvent$/,
            replacement: path.resolve(__dirname, './stubs/trackAnalyticsEvent.ts'),
          },
          {
            find: '@forge/bridge',
            replacement: path.resolve(__dirname, '../src/stubs/forge-bridge.ts'),
          },
          {
            find: '@',
            replacement: path.resolve(__dirname, '../src'),
          },
        ],
        dedupe: ['vue'],
      },
    } satisfies UserConfig)
  },
}

export default config
