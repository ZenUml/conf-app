import { createRequire } from 'node:module'
import fs from 'node:fs'
const repo = process.cwd()
const base = (await import(`${repo}/vite.config.mjs`)).default
export default async (env) => {
  const c = await (typeof base === 'function' ? base(env) : base)
  c.root = repo
  c.cacheDir = `${repo}/node_modules/.vite-h1830-${process.env.PORT}`
  c.resolve.alias = { ...c.resolve.alias, '@forge/bridge': '/tmp/h1830/bridge.js', '@forge/api': '/tmp/h1830/api.js' }
  c.server = { ...c.server, fs: { strict: false }, hmr: false, proxy: undefined }
  c.plugins.push({ name: 'harness', configureServer(s) { s.middlewares.use('/harness', async (_q, r) => { r.setHeader('content-type', 'text/html'); r.end(fs.readFileSync('/tmp/h1830/page.html', 'utf8')) }) } })
  return c
}
