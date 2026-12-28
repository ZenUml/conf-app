const fs = require('fs'), path = require('path'), http = require('http');
const pnpm = process.argv[2] + '/node_modules/.pnpm/';
(async () => {
  const srv = http.createServer((q, s) => { s.setHeader('content-type', 'text/html'); s.end('<h1>loaded</h1>'); }).listen(0);
  await new Promise((r) => srv.once('listening', r));
  for (const d of fs.readdirSync(pnpm).filter((n) => /^cheerio@/.test(n))) {
    const c = require(pnpm + d + '/node_modules/cheerio');
    const $ = await c.fromURL('http://127.0.0.1:' + srv.address().port);
    console.log(d, 'fromURL (uses undici):', $('h1').text());
  }
  srv.close();
})().catch((e) => { console.error(e); process.exit(1); });
