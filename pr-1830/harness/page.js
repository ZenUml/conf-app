import { FakeConfluence } from '/@fs/tmp/h1830/fakeConfluence.ts'
import { LITE_APP_ID, runConversionTick } from '/src/lite-full-conversion.ts'
const ENV = '11111111-2222-3333-4444-555555555555', FULL = 'd9e4002b-120b-426b-834b-402a4a5adce7'
const site = window.__site = new FakeConfluence()
const names = { maker: 'Original Maker', editor: 'Lite Editor', 'full-editor': 'Full Editor', app: 'ZenUML for Confluence (app)' }
const xml = (label) => `<mxGraphModel dx="800" dy="400" grid="0"><root><mxCell id="0"/><mxCell id="1" parent="0"/><mxCell id="2" value="Order" style="rounded=1;whiteSpace=wrap;html=1;fillColor=#dae8fc;strokeColor=#6c8ebf;" vertex="1" parent="1"><mxGeometry x="40" y="30" width="120" height="50" as="geometry"/></mxCell><mxCell id="3" value="${label}" style="rounded=1;whiteSpace=wrap;html=1;fillColor=#d5e8d4;strokeColor=#82b366;" vertex="1" parent="1"><mxGeometry x="260" y="30" width="120" height="50" as="geometry"/></mxCell><mxCell id="4" style="endArrow=classic;html=1;" edge="1" parent="1" source="2" target="3"><mxGeometry relative="1" as="geometry"/></mxCell></root></mxGraphModel>`
const kinds = window.__kinds = {
  sequence: ['zenuml-sequence-macro', { diagramType: 'sequence', title: 'Login flow', code: 'Client->Server.login() {\n  return token\n}' }],
  mermaid: ['zenuml-sequence-macro', { diagramType: 'mermaid', title: 'Order flow', mermaidCode: 'graph LR; Order-->Pay-->Ship' }],
  graph: ['zenuml-graph-macro', { diagramType: 'graph', title: 'Order graph', graphXml: xml('Payment') }],
  openapi: ['zenuml-openapi-macro', { diagramType: 'OpenAPI', title: 'Orders API', code: 'openapi: 3.0.0\ninfo:\n  title: Orders API\n  version: 1.0.0\npaths:\n  /orders:\n    get:\n      summary: List orders\n      responses:\n        "200":\n          description: OK\n' }],
}
const macro = (id, key) => ({ type: 'extension', attrs: { extensionType: 'com.atlassian.ecosystem', extensionKey: `${LITE_APP_ID}/${ENV}/static/${key}-lite`, parameters: { guestParams: { customContentId: id } }, localId: `local-${id}` } })
const page = (id, title, extra) => {
  const content = Object.entries(kinds).map(([kind, [key, body]], i) => {
    const cc = `${id}0${i + 1}`
    site.contents[cc] = { id: cc, type: 'ac:com.zenuml.confluence-addon-lite:zenuml-content-sequence', status: 'current', title: body.title, pageId: id, version: 3, body: JSON.stringify(body), authorId: 'maker', createdAt: '2026-01-02T12:00:00.000Z', versionAuthorId: 'editor', versionCreatedAt: '2026-03-04T12:00:00.000Z' }
    return macro(cc, key)
  })
  const doc = { type: 'doc', version: 1, content }
  site.pages[id] = { status: 'current', spaceId: '9', title, version: 1, adf: JSON.stringify(doc), draft: { title, adf: JSON.stringify(location.search.includes('cleanDraft') && id === '1' ? doc : { ...doc, content: [...content, extra] }) } }
}
page('1', 'Only an empty last line in the draft', { type: 'paragraph', attrs: { localId: 'x' } })
page('2', 'A sentence not published yet', { type: 'paragraph', content: [{ type: 'text', text: 'not published yet' }] })
window.__page2 = JSON.stringify(site.pages['2'])
window.__asApp = async (path, i) => site.answer(i?.method ?? 'GET', path, i?.body && JSON.parse(i.body))
window.__remote = async (i) => {
  if (i.path !== '/conversion/claim') window.__report = JSON.parse(i.body)
  return { ok: true, status: 200, json: async () => i.path === '/conversion/claim' ? { job: { id: 'job', spaceKey: null, pageIds: ['1', '2'], dryRun: false, requestSource: 'harness' }, app: { appId: FULL, environmentId: ENV, environmentType: 'STAGING' } } : {} }
}
window.__log = []
window.__asUser = async (url, o) => {
  const method = o.method ?? 'GET', body = typeof o.body === 'string' ? JSON.parse(o.body) : undefined
  if (o.body && !body) return { status: 404, body: {} } // attachments are out of scope
  window.__log.push(`${method} ${url}`)
  if (url.endsWith('/permission/check')) return { status: 200, body: { hasPermission: true } }
  if (url.includes('/users-bulk')) return { status: 200, body: { results: body.accountIds.map((accountId) => ({ accountId, displayName: names[accountId] })) } }
  if (/\/custom-content\/\d+\/versions/.test(url)) {
    const id = /custom-content\/(\d+)/.exec(url)[1], now = site.contents[id]
    const all = [now, ...Object.values(site.history[id] ?? {})]
    return { status: 200, body: { results: all.map((c) => ({ number: c.version, authorId: c.versionAuthorId, createdAt: c.versionCreatedAt })).sort((a, b) => b.number - a.number) } }
  }
  try { const r = site.answer(method, url, body, 'full-editor', '2026-07-08T12:00:00.000Z'); return { status: r.status, body: await r.json() } }
  catch { return { status: 404, body: { errors: [{ status: 404, code: 'NOT_FOUND' }] } } }
}
window.__contexts = {}; window.__onClose = {}
const context = (moduleKey, id, pageId, more = {}) => ({ moduleKey, cloudId: 'cloud', accountId: 'full-editor', localId: `local-${id}`, environmentType: 'STAGING', extension: { type: 'macro', location: 'https://example.atlassian.net/wiki/spaces/DEMO/pages/1', content: { id: pageId, type: 'page' }, space: { id: '9', key: 'DEMO' }, config: { customContentId: id }, ...more } })
const main = document.querySelector('main')
window.__frame = (name, ctx, title, height) => {
  window.__contexts[name] = ctx
  const box = document.createElement('section'); box.id = name
  box.innerHTML = `<h3></h3><iframe name="${name}" src="/index.html?frame=${name}" style="height:${height}px"></iframe>`
  box.querySelector('h3').textContent = title
  main.append(box)
}
let n = 0
window.__modal = (ctx, o) => {
  if (document.querySelector('dialog')) return // one modal at a time, as in Confluence
  const name = `modal${++n}`
  window.__contexts[name] = { ...ctx, extension: { ...ctx.extension, modal: o.context } }
  const box = document.createElement('dialog'); box.id = name
  box.innerHTML = `<iframe name="${name}" src="/index.html?frame=${name}"></iframe>`
  document.body.append(box); box.showModal(); box.onfinish = o.onClose
}
window.__close = async (name, payload) => { const box = document.getElementById(name); box.remove(); await box.onfinish?.(payload) }
window.__clear = () => main.replaceChildren()
window.__shown = () => Object.fromEntries(JSON.parse(site.pages['1'].adf).content.map((c, i) => [Object.keys(kinds)[i], c.attrs.parameters.guestParams.customContentId]))
window.__show = (kind, height = 330) => window.__frame(kind, context(kinds[kind][0], window.__shown()[kind], '1'), `${kind}`, height)
window.__embed = (kind, height = 330) => window.__frame(`embed-${kind}`, context('zenuml-embed-macro', window.__shown()[kind], '3'), `Embed macro on another page: ${kind}`, height)
await runConversionTick()
window.__ready = true
