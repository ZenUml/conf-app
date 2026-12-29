export default { asApp: () => ({ requestConfluence: (p, i) => window.__asApp(p, i) }) }
export const invokeRemote = (_r, i) => window.__remote(i)
export const route = (parts, ...v) => parts.reduce((o, p, i) => o + p + (i < v.length ? encodeURIComponent(v[i]) : ''), '')
