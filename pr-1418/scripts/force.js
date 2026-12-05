(() => {
  // Test seam for the staging proof only: the Confluence host page performs
  // Forge requestConfluence calls with window.fetch. Answer the custom-content
  // write and the host-page probes with Confluence's bare 404 envelope.
  if (window.__forceBare404) return 'already';
  const real = window.fetch.bind(window);
  const body = JSON.stringify({ errors: [{ status: 404, code: 'NOT_FOUND', title: 'Not Found', detail: null }] });
  window.__forceBare404 = { pageId: null, cc: null, hits: [], failWrites: Infinity, writes: 0, passed: [] };
  window.fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : input.url;
    const method = (init && init.method) || (input && input.method) || 'GET';
    const f = window.__forceBare404;
    const isWrite = /\/wiki\/api\/v2\/custom-content(\/(\d+))?(\?|$)/.test(url) && (method === 'POST' || method === 'PUT');
    const isProbe = f.pageId && new RegExp('/wiki/api/v2/(pages|blogposts)/' + f.pageId + '\\?include-operations').test(url);
    if (isWrite) f.writes++;
    // Transient mode: after failWrites forced writes, let writes and probes through.
    if (isWrite && f.writes > f.failWrites) {
      if (isWrite) f.passed.push(method + ' ' + url.replace(/^.*\/wiki/, ''));
      return real(input, init);
    }
    if (isWrite || isProbe) {
      f.hits.push(method + ' ' + url.replace(/^.*\/wiki/, ''));
      return new Response(body, { status: 404, headers: { 'content-type': 'application/json' } });
    }
    return real(input, init);
  };
  return 'installed';
})()
