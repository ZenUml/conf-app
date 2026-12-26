import { readFileSync, writeFileSync } from 'node:fs'
import { chromium } from '@playwright/test'
import sharp from 'sharp'
import { createServer } from 'vite'
import { check, dir, font, manifest, names } from './check.mjs'

const compare = process.argv.includes('--check')
if (compare) check()
process.env.PRODUCT_TYPE = 'lite'
const server = await createServer({
  cacheDir: 'node_modules/.vite-welcome',
  server: { host: '127.0.0.1', port: 6134, open: false, hmr: false },
  logLevel: 'error',
})
let browser
try {
  await server.listen()
  const origin = server.resolvedUrls.local[0]
  browser = await chromium.launch({ args: ['--font-render-hinting=none'] })
  const page = await browser.newPage({ viewport: { width: 960, height: 1000 }, deviceScaleFactor: 2 })
  page.on('pageerror', error => console.error(error.message))
  await page.route('**/*', route => {
    const url = route.request().url()
    if (!url.startsWith(origin)) return route.abort()
    if (url !== origin) return route.continue()
    return route.fulfill({ contentType: 'text/html', body: `<!doctype html>
      <style>
        @font-face { font-family: Plex; src: url(data:font/woff2;base64,${readFileSync(font).toString('base64')}); }
        #api { width: 360px; }
        #api .swagger-ui * { font-family: Plex !important; }
        #api .swagger-ui .opblock { margin-bottom: 3px; }
        #api .swagger-ui .opblock-summary { padding: 2px; }
        #api .swagger-ui .opblock-summary-method { min-width: 58px; padding: 4px 6px; font-size: 16px; }
        #api .swagger-ui .opblock-summary-path { font-size: 17px; }
        #api .swagger-ui .opblock-summary-description { font-size: 16px; white-space: nowrap; }
        #api .swagger-ui .opblock-summary-control > svg { display: none; }
      </style>
      <div id="flow"></div><div id="architecture"></div><div id="api"></div>
      <script type="module" src="/scripts/welcome-previews/render.js"></script>` })
  })
  await page.goto(origin)
  await page.locator('#api [aria-busy=false] .opblock-post').waitFor()
  await page.evaluate(() => document.fonts.ready)
  const flow = page.locator('#flow svg.flowchart')
  const graph = page.locator('#architecture svg')
  const operations = page.locator('#api .opblock')
  if (await operations.count() !== 2) throw new Error('Expected two Order API operations')
  const first = await operations.first().boundingBox()
  const last = await operations.last().boundingBox()
  // At the narrowest Forge width the image occupies 277 CSS pixels.
  const minFont = await page.locator('#api .opblock-summary').first().evaluate(row =>
    Math.min(...Array.from(row.querySelectorAll('.opblock-summary-method, .opblock-summary-path, .opblock-summary-description'),
      el => parseFloat(getComputedStyle(el).fontSize))))
  const scale = Math.min(277 / first.width, (277 * 118 / 420) / (last.y + last.height - first.y))
  console.log('OpenAPI thumbnail font at 648 px', minFont * scale)
  if (minFont * scale < 12) throw new Error('OpenAPI preview text too small at 648 px: ' + minFont * scale)
  const captures = [
    await flow.screenshot(), await graph.first().screenshot(),
    await page.screenshot({ clip: { ...first, height: last.y + last.height - first.y } }),
  ]
  for (const [i, name] of names.entries()) {
    const output = dir + '/' + name + '.png'
    const image = await sharp(captures[i]).resize(840, 236, { fit: 'contain', background: '#fff' })
      .png({ palette: true, colours: 32, dither: 0, compressionLevel: 9 }).toBuffer()
    if (!compare) writeFileSync(output, image)
    else {
      // Allow subpixel rasterization differences between the macOS and Linux Chromium builds.
      const rgb = input => sharp(input).removeAlpha().raw().toBuffer()
      const actual = await rgb(image)
      const expected = await rgb(output)
      const error = actual.reduce((sum, value, index) => sum + Math.abs(value - expected[index]), 0) / actual.length
      if (actual.length !== expected.length || !(error < 2)) throw new Error(name + ' preview differs: ' + error)
    }
    console.log(name, image.length, 'bytes')
  }
  if (!compare) writeFileSync(dir + '/manifest.json', manifest())
} finally {
  await browser?.close()
  await server.close()
}
