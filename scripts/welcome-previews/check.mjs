import { resolve } from 'node:path'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'

export const dir = 'src/features/liteWelcome/previews'
export const font = 'node_modules/@zenuml/core/dist/fonts/IBMPlexSans-Regular-Latin1.woff2'
export const names = ['mermaid', 'drawio', 'openapi']
const files = [
  'scripts/welcome-previews/render.js', 'scripts/welcome-previews/generate.mjs',
  'src/features/liteWelcome/examples/shipping.mmd', 'src/features/liteWelcome/store.drawio',
  'src/features/liteWelcome/GalleryApi.vue', 'src/features/liteWelcome/orders.openapi.json',
  'src/utils/mermaid/renderMermaid.ts', 'src/utils/mermaid/loadMermaid.ts', 'src/utils/mermaid/mermaidConfig.ts',
  'src/utils/drawio/loadDrawioViewer.ts', 'public/drawio/js/viewer-static.min.js',
  'public/drawio/mxgraph/css/common.css', font,
]
export function manifest() {
  const inputs = createHash('sha256')
  for (const file of files) inputs.update(file).update(readFileSync(file))
  const versions = Object.fromEntries(['@playwright/test', 'sharp', 'mermaid', 'swagger-ui'].map(pkg =>
    [pkg, JSON.parse(readFileSync('node_modules/' + pkg + '/package.json')).version]))
  const images = Object.fromEntries(names.map(name => [
    name, createHash('sha256').update(readFileSync(dir + '/' + name + '.png')).digest('hex'),
  ]))
  return JSON.stringify({ versions, inputs: inputs.digest('hex'), images }, null, 2) + '\n'
}

export function check() {
  if (manifest() !== readFileSync(dir + '/manifest.json', 'utf8')) {
    throw new Error('Stale welcome previews. Run pnpm build:welcome-previews and commit the images and manifest.')
  }
}

if (resolve(process.argv[1]) === import.meta.filename) check()
