const orig = globalThis.fetch; let n = 0; const log = [];
globalThis.fetch = async (url, opts = {}) => { n++; const m = opts.method || 'GET'; log.push(m + ' ' + String(url).replace(/^https:\/\/api.github.com\/repos\/[^/]+\/[^/]+/, '')); if (m !== 'GET') return new Response(null, { status: 202 }); return orig(url, opts); };
process.on('exit', () => console.error('FETCH_CALLS=' + n + '\n' + log.map(l => '  ' + l.slice(0, 120)).join('\n')));
